package node

import (
	"os/exec"
	"sort"
	"strings"
	"syscall"
	"testing"
	"time"
)

func resetReaper(t *testing.T) {
	reaper.Lock()
	reaper.live = map[string]int{}
	reaper.marks = map[*exec.Cmd]string{}
	reaper.tracked = map[int]reapedProc{}
	reaper.Unlock()
}

func TestReapFromKillsOnlyOrphansOfFinishedAgents(t *testing.T) {
	resetReaper(t)
	reaper.Lock()
	reaper.live["live"] = 0
	reaper.live["hidden"] = 13
	reaper.Unlock()
	procs := []psProc{
		{pid: 10, ppid: 5, cmd: "claude -p", mark: "live"},
		{pid: 13, ppid: 5, cmd: "claude -p"}, // live agent whose env ps cannot read
		{pid: 14, ppid: 13, cmd: "npm exec @playwright/mcp"},
		{pid: 11, ppid: 10, cmd: "npm exec @salesforce/mcp"}, // child of a live chat, no mark
		{pid: 12, ppid: 11, cmd: "node sf-mcp-server"},
		{
			pid:  20,
			ppid: 999,
			cmd:  "npm exec @salesforce/mcp",
			mark: "gone",
		}, // adopted by a subreaper
		{pid: 21, ppid: 20, cmd: "node sf-mcp-server", mark: "gone"},
		{pid: 30, ppid: 1, cmd: "Slack"},                   // unrelated orphan
		{pid: 31, ppid: 1, cmd: "claude -p", mark: "live"}, // live mark, never reaped
	}
	var killed []int
	if n := reapFrom(procs, func(pid int) { killed = append(killed, pid) }); n != 2 {
		t.Fatalf("killed %v", killed)
	}
	sort.Ints(killed)
	if killed[0] != 20 || killed[1] != 21 {
		t.Fatalf("killed %v", killed)
	}
	// The live chat ends: its unmarked MCP children are reparented to init.
	reaper.Lock()
	delete(reaper.live, "live")
	delete(reaper.live, "hidden")
	reaper.Unlock()
	procs = []psProc{
		{pid: 11, ppid: 1, cmd: "npm exec @salesforce/mcp"},
		{pid: 12, ppid: 11, cmd: "node sf-mcp-server"},
		{pid: 14, ppid: 999, cmd: "npm exec @playwright/mcp"},
		{pid: 30, ppid: 1, cmd: "Slack"},
	}
	killed = nil
	reapFrom(procs, func(pid int) { killed = append(killed, pid) })
	sort.Ints(killed)
	if len(killed) != 3 || killed[0] != 11 || killed[1] != 12 || killed[2] != 14 {
		t.Fatalf("tracked children not reaped: %v", killed)
	}
	// A reused PID running something else is left alone.
	reaper.Lock()
	reaper.tracked[40] = reapedProc{mark: "old", cmd: "npm exec @salesforce/mcp"}
	reaper.Unlock()
	killed = nil
	reapFrom(
		[]psProc{{pid: 40, ppid: 1, cmd: "vim notes.md"}},
		func(pid int) { killed = append(killed, pid) },
	)
	if len(killed) != 0 {
		t.Fatalf("killed reused pid: %v", killed)
	}
}

func TestReaperKillsRealOrphan(t *testing.T) {
	resetReaper(t)
	// The agent stand-in starts a TERM-ignoring server with a scrubbed
	// environment in its own session, like Claude starting an MCP server.
	cmd := exec.Command(
		"sh",
		"-c",
		`setsid env -i /bin/sh -c 'trap "" TERM; exec sleep 300' & sleep 1`,
	)
	release := markProcess(cmd)
	if err := cmd.Start(); err != nil {
		t.Skip("cannot start:", err)
	}
	reapStarted(cmd)
	var pid int
	for i := 0; i < 40 && pid == 0; i++ {
		time.Sleep(20 * time.Millisecond)
		procs, err := listProcs()
		if err != nil {
			t.Skip("ps unavailable:", err)
		}
		reapFrom(procs, func(int) { t.Fatal("reaped while agent alive") })
		reaper.Lock()
		for p, tr := range reaper.tracked {
			if strings.HasPrefix(tr.cmd, "sleep 300") {
				pid = p
			}
		}
		reaper.Unlock()
	}
	if pid == 0 {
		cmd.Wait()
		t.Skip("server not visible in ps")
	}
	defer syscall.Kill(pid, syscall.SIGKILL)
	cmd.Wait()
	release()
	if n := reapOrphans(); n < 1 {
		t.Fatal("orphan not reaped")
	}
	for i := 0; i < 100; i++ {
		if syscall.Kill(pid, 0) != nil {
			return
		}
		time.Sleep(20 * time.Millisecond)
	}
	t.Fatal("orphan still alive")
}

func TestReaperLeavesOtherNodesAgentsAlone(t *testing.T) {
	resetReaper(t)
	procs := []psProc{
		{pid: 500, ppid: 1, cmd: "switchboard-node --config other.toml"},
		{
			pid:  501,
			ppid: 500,
			cmd:  "claude -p",
			mark: "500.chat",
		}, // another running node's chat
		{
			pid:  502,
			ppid: 1,
			cmd:  "npm exec @salesforce/mcp",
			mark: "500.chat",
		}, // and its MCP server
		{
			pid:  601,
			ppid: 1,
			cmd:  "npm exec @salesforce/mcp",
			mark: "600.chat",
		}, // node 600 has exited
		{
			pid:  701,
			ppid: 1,
			cmd:  "node sf-mcp-server",
			mark: "legacy-uuid",
		}, // older builds' marks
	}
	var killed []int
	reapFrom(procs, func(pid int) { killed = append(killed, pid) })
	sort.Ints(killed)
	if len(killed) != 2 || killed[0] != 601 || killed[1] != 701 {
		t.Fatalf("killed %v", killed)
	}
}

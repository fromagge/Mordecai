package node

import (
	"context"
	"log/slog"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
)

// Agent CLIs start their MCP servers in separate process groups, so killing a
// chat's group leaves them behind, and some (sf-mcp-server) ignore SIGTERM and
// stdin EOF. Orphans piled up to hundreds of processes and tens of GB. The
// reaper remembers the descendants of every running agent process (by PID:
// Claude hides its environment from ps and does not pass it to MCP servers)
// and SIGKILLs any still running after their agent is gone. Agents also carry
// an environment mark, which catches leftovers that do inherit it.

const reapMark = "SWITCHBOARD_PROC"

type reapedProc struct {
	mark string
	cmd  string
}

var reaper = struct {
	sync.Mutex
	live    map[string]int // mark -> agent PID (0 until started)
	marks   map[*exec.Cmd]string
	tracked map[int]reapedProc
	kick    chan struct{}
}{
	live:    map[string]int{},
	marks:   map[*exec.Cmd]string{},
	tracked: map[int]reapedProc{},
	kick:    make(chan struct{}, 1),
}

// markProcess tags cmd (whose Env must already be set) and returns a release
// to call once it has exited. Call reapStarted right after cmd starts.
func markProcess(cmd *exec.Cmd) func() {
	// The node's PID prefixes the mark so a second node process on the same
	// machine (or a parallel test binary) never reaps this one's agents.
	id := strconv.Itoa(os.Getpid()) + "." + newUUID()
	if cmd.Env == nil {
		cmd.Env = os.Environ()
	}
	cmd.Env = append(cmd.Env, reapMark+"="+id)
	reaper.Lock()
	reaper.live[id] = 0
	reaper.marks[cmd] = id
	reaper.Unlock()
	return func() {
		reaper.Lock()
		delete(reaper.live, id)
		delete(reaper.marks, cmd)
		reaper.Unlock()
		go func() { time.Sleep(2 * time.Second); kickReaper() }()
	}
}

// reapStarted records the PID of a marked command; a no-op for unmarked ones.
func reapStarted(cmd *exec.Cmd) {
	if cmd.Process == nil {
		return
	}
	reaper.Lock()
	id, ok := reaper.marks[cmd]
	if ok {
		reaper.live[id] = cmd.Process.Pid
	}
	reaper.Unlock()
	if ok {
		// MCP servers come up within seconds of the agent; record them early.
		go func() {
			for _, d := range []time.Duration{3 * time.Second, 10 * time.Second} {
				time.Sleep(d)
				kickReaper()
			}
		}()
	}
}

func kickReaper() {
	select {
	case reaper.kick <- struct{}{}:
	default:
	}
}

func reapLoop(ctx context.Context) {
	tick := time.NewTicker(30 * time.Second)
	defer tick.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
		case <-reaper.kick:
		}
		if n := reapOrphans(); n > 0 {
			slog.Info("reaped orphaned agent processes", "count", n)
		}
	}
}

type psProc struct {
	pid, ppid int
	cmd       string
	mark      string
}

func listProcs() ([]psProc, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	// BSD-style e appends each process's environment (own processes only).
	out, err := exec.CommandContext(ctx, "ps", "-axeww", "-o", "pid=,ppid=,command=").Output()
	if err != nil {
		return nil, err
	}
	var procs []psProc
	for _, line := range strings.Split(string(out), "\n") {
		f := strings.Fields(line)
		if len(f) < 3 {
			continue
		}
		pid, e1 := strconv.Atoi(f[0])
		ppid, e2 := strconv.Atoi(f[1])
		if e1 != nil || e2 != nil {
			continue
		}
		rest := strings.TrimSpace(line[strings.Index(line, f[2]):])
		p := psProc{pid: pid, ppid: ppid, cmd: rest[:min(len(rest), 80)]}
		if i := strings.Index(rest, reapMark+"="); i >= 0 {
			v := rest[i+len(reapMark)+1:]
			if j := strings.IndexByte(v, ' '); j >= 0 {
				v = v[:j]
			}
			p.mark = v
		}
		procs = append(procs, p)
	}
	return procs, nil
}

// reapOrphans returns how many processes it killed.
func reapOrphans() int {
	procs, err := listProcs()
	if err != nil {
		return 0
	}
	return reapFrom(procs, func(pid int) { syscall.Kill(pid, syscall.SIGKILL) })
}

// markOwnedByOtherNode reports whether mark belongs to another node process
// that is still running; its agents are that node's to reap. Marks without a
// PID prefix (older builds) and marks of nodes that have exited are fair game.
func markOwnedByOtherNode(mark string, self int, byPID map[int]psProc) bool {
	owner, _, ok := strings.Cut(mark, ".")
	if !ok {
		return false
	}
	pid, err := strconv.Atoi(owner)
	if err != nil || pid == self {
		return false
	}
	_, running := byPID[pid]
	return running
}

func reapFrom(procs []psProc, kill func(int)) int {
	children := map[int][]int{}
	byPID := map[int]psProc{}
	for _, p := range procs {
		children[p.ppid] = append(children[p.ppid], p.pid)
		byPID[p.pid] = p
	}
	self := os.Getpid()
	reaper.Lock()
	defer reaper.Unlock()
	// Remember the descendants of live agents: MCP servers may not inherit the mark.
	var walk func(pid int, mark string)
	walk = func(pid int, mark string) {
		for _, c := range children[pid] {
			if _, seen := reaper.tracked[c]; !seen {
				reaper.tracked[c] = reapedProc{mark: mark, cmd: byPID[c].cmd}
			}
			walk(c, mark)
		}
	}
	for mark, pid := range reaper.live {
		if pid > 0 {
			walk(pid, mark)
		}
	}
	for _, p := range procs {
		if _, live := reaper.live[p.mark]; p.mark != "" && live {
			walk(p.pid, p.mark)
		}
	}
	for pid, t := range reaper.tracked {
		if p, ok := byPID[pid]; !ok || p.cmd != t.cmd {
			delete(reaper.tracked, pid)
		}
	}
	targets := map[int]bool{}
	var add func(pid int)
	add = func(pid int) {
		if pid <= 1 || pid == self || targets[pid] {
			return
		}
		targets[pid] = true
		for _, c := range children[pid] {
			add(c)
		}
	}
	// Anything still carrying a finished agent's mark is a leftover, whether
	// launchd, init or a Linux subreaper (systemd --user) adopted it.
	for _, p := range procs {
		mark := p.mark
		if t, ok := reaper.tracked[p.pid]; ok && mark == "" {
			mark = t.mark
		}
		if _, live := reaper.live[mark]; mark != "" && !live &&
			!markOwnedByOtherNode(mark, self, byPID) {
			add(p.pid)
		}
	}
	for pid := range targets {
		kill(pid)
		delete(reaper.tracked, pid)
	}
	return len(targets)
}

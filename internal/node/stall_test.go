package node

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/example/switchboard/internal/proto"
)

func shortStalls(t *testing.T) {
	notice, tool, kill, tick := stallNotice, stallToolNotice, stallKill, stallTick
	stallNotice, stallToolNotice, stallKill, stallTick =
		60*time.Millisecond, 60*time.Millisecond, 300*time.Millisecond, 10*time.Millisecond
	t.Cleanup(
		func() { stallNotice, stallToolNotice, stallKill, stallTick = notice, tool, kill, tick },
	)
}

// stallRunner runs a fake claude that answers the first message with body, then
// keeps reading stdin.
func stallRunner(t *testing.T, body string) (chan map[string]any, chan string, Runner) {
	dir := t.TempDir()
	bin := filepath.Join(dir, "claude")
	script := "#!/bin/sh\nIFS= read -r line\n" + body + "\nwhile IFS= read -r line; do :; done\n"
	if err := os.WriteFile(bin, []byte(script), 0700); err != nil {
		t.Fatal(err)
	}
	events, exits := make(chan map[string]any, 32), make(chan string, 1)
	r, err := startRunner(
		context.Background(),
		Profile{Kind: "claude", Bin: bin},
		proto.Message{Cwd: dir, Prompt: "turn"},
		func(e json.RawMessage) {
			var m map[string]any
			json.Unmarshal(e, &m)
			events <- m
		},
		func(_ int, reason string) { exits <- reason },
	)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { r.Stop() })
	return events, exits, r
}

func nextStall(t *testing.T, events chan map[string]any) map[string]any {
	t.Helper()
	deadline := time.After(2 * time.Second)
	for {
		select {
		case e := <-events:
			if e["type"] == "stalled" {
				return e
			}
		case <-deadline:
			t.Fatal("no stalled event")
		}
	}
}

func TestStallWithNoToolIsReportedThenStopped(t *testing.T) {
	shortStalls(t)
	events, exits, _ := stallRunner(
		t,
		`echo '{"type":"assistant","message":{"content":`+
			`[{"type":"text","text":"Let me look for one."}]}}'`,
	)
	if e := nextStall(t, events); len(e["waiting_on"].([]any)) != 0 || e["resolved"] != nil {
		t.Fatalf("stall event: %v", e)
	}
	select {
	case reason := <-exits:
		if !strings.HasPrefix(reason, "stalled:") {
			t.Fatalf("exit reason %q", reason)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("hung turn was not stopped")
	}
}

func TestStallOnToolNamesItAndKeepsRunning(t *testing.T) {
	shortStalls(t)
	events, exits, _ := stallRunner(
		t,
		`echo '{"type":"assistant","message":{"content":[{"type":"tool_use",`+
			`"id":"t1","name":"Bash","input":{"command":"find ~ -name \"*.xlsx\""}}]}}'`,
	)
	e := nextStall(t, events)
	if w := e["waiting_on"].([]any); len(w) != 1 || w[0] != `Bash: find ~ -name "*.xlsx"` {
		t.Fatalf("waiting_on: %v", e["waiting_on"])
	}
	select {
	case reason := <-exits:
		t.Fatalf("a running tool must not be killed: %q", reason)
	case <-time.After(3 * stallKill):
	}
}

func TestStallResolvesWhenOutputResumes(t *testing.T) {
	shortStalls(t)
	events, _, _ := stallRunner(
		t,
		`echo '{"type":"assistant","message":{"content":`+
			`[{"type":"text","text":"thinking"}]}}'; `+
			`sleep 0.15; echo '{"type":"result"}'`,
	)
	nextStall(t, events)
	if e := nextStall(t, events); e["resolved"] != true {
		t.Fatalf("expected resolved, got %v", e)
	}
}

func TestMidTurnMessageKeepsStallClock(t *testing.T) {
	shortStalls(t)
	events, exits, r := stallRunner(
		t,
		`echo '{"type":"assistant","message":{"content":[{"type":"text","text":"hm"}]}}'`,
	)
	nextStall(t, events)
	if err := r.Input("Who's it going"); err != nil {
		t.Fatal(err)
	}
	select {
	case reason := <-exits:
		if !strings.HasPrefix(reason, "stalled:") {
			t.Fatalf("exit reason %q", reason)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("a queued message reset the stall clock")
	}
}

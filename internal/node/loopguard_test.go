package node

import (
	"bytes"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"strings"
	"testing"
	"time"
)

type nopCloser struct{ *bytes.Buffer }

func (nopCloser) Close() error { return nil }

type guardRig struct {
	r      *processRunner
	stdin  *bytes.Buffer
	events []map[string]any
	kills  int
}

func newGuardRig(t *testing.T) *guardRig {
	g := &guardRig{stdin: &bytes.Buffer{}}
	g.r = &processRunner{
		stdin: nopCloser{g.stdin},
		cmd:   &exec.Cmd{Process: &os.Process{Pid: 1}},
		emit: func(e json.RawMessage) {
			var m map[string]any
			json.Unmarshal(e, &m)
			g.events = append(g.events, m)
		},
	}
	old := loopInterrupt
	loopInterrupt = func(int) error { g.kills++; return nil }
	t.Cleanup(func() { loopInterrupt = old })
	return g
}

func (g *guardRig) loops() (out []map[string]any) {
	for _, e := range g.events {
		if e["type"] == "loop" {
			out = append(out, e)
		}
	}
	return
}

func (g *guardRig) steers() int { return strings.Count(g.stdin.String(), "[Switchboard] Loop guard") }

func (g *guardRig) call(name, input string) {
	g.r.heard([]byte(fmt.Sprintf(
		`{"type":"assistant","message":{"content":[{"type":"tool_use","id":"t","name":%q,"input":%s}]}}`,
		name, input)))
}

func (g *guardRig) result(isErr bool) {
	g.r.heard([]byte(fmt.Sprintf(
		`{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"t","is_error":%v}]}}`,
		isErr)))
}

func TestLoopSameCallSteersOnceThenStops(t *testing.T) {
	g := newGuardRig(t)
	for i := 0; i < 7; i++ {
		g.call("Read", `{"path":"/a"}`)
	}
	if g.steers() != 0 {
		t.Fatal("steered too early")
	}
	g.call("Read", `{"path":"/a"}`)
	if g.steers() != 1 || len(g.loops()) != 1 || g.loops()[0]["level"] != "steer" {
		t.Fatalf("steer: %d %v", g.steers(), g.loops())
	}
	for i := 0; i < 7; i++ {
		g.call("Read", `{"path":"/a"}`)
	}
	if g.steers() != 1 || g.kills != 0 {
		t.Fatalf("steers %d kills %d", g.steers(), g.kills)
	}
	g.call("Read", `{"path":"/a"}`)
	if got := g.loops(); len(got) != 2 || got[1]["level"] != "stopped" {
		t.Fatalf("loops: %v", got)
	}
}

func TestLoopDifferentCallResets(t *testing.T) {
	g := newGuardRig(t)
	for i := 0; i < 20; i++ {
		g.call("Read", fmt.Sprintf(`{"path":"/a%d"}`, i))
	}
	for i := 0; i < 7; i++ {
		g.call("Read", `{"path":"/a"}`)
	}
	g.call("Grep", `{"q":"x"}`)
	for i := 0; i < 7; i++ {
		g.call("Read", `{"path":"/a"}`)
	}
	if len(g.loops()) != 0 {
		t.Fatalf("loops: %v", g.loops())
	}
}

func TestLoopLongInputsDiffering(t *testing.T) {
	g := newGuardRig(t)
	long := strings.Repeat("x", 5000)
	for i := 0; i < 12; i++ {
		g.call("Bash", fmt.Sprintf(`{"command":"%s%d"}`, long, i))
	}
	if len(g.loops()) != 0 {
		t.Fatal("distinct long commands collided")
	}
}

func TestLoopPollingToolsIgnored(t *testing.T) {
	g := newGuardRig(t)
	for i := 0; i < 20; i++ {
		g.call("BashOutput", `{"id":"1"}`)
	}
	if len(g.loops()) != 0 {
		t.Fatal("polling counted")
	}
	// Polling between identical calls neither counts nor resets.
	for i := 0; i < 8; i++ {
		g.call("Read", `{"path":"/a"}`)
		g.call("BashOutput", `{"id":"1"}`)
	}
	if len(g.loops()) != 1 {
		t.Fatalf("loops: %v", g.loops())
	}
}

func TestLoopErrorStreak(t *testing.T) {
	g := newGuardRig(t)
	for i := 0; i < 5; i++ {
		g.result(true)
	}
	g.result(false)
	for i := 0; i < 5; i++ {
		g.result(true)
	}
	if len(g.loops()) != 0 {
		t.Fatal("success should reset")
	}
	g.result(true)
	if g.steers() != 1 {
		t.Fatalf("steers %d", g.steers())
	}
	for i := 0; i < 6; i++ {
		g.result(true)
	}
	if got := g.loops(); len(got) != 2 || got[1]["level"] != "stopped" || g.kills != 1 {
		t.Fatalf("loops %v kills %d", got, g.kills)
	}
}

func TestLoopNewTurnResets(t *testing.T) {
	g := newGuardRig(t)
	for i := 0; i < 8; i++ {
		g.call("Read", `{"path":"/a"}`)
	}
	if g.steers() != 1 {
		t.Fatal("no steer")
	}
	g.r.mu.Lock()
	g.r.idleAt = time.Now()
	g.r.write("next", nil)
	g.r.mu.Unlock()
	if g.r.sameRun != 0 || g.r.steered {
		t.Fatal("streak kept across turns")
	}
	for i := 0; i < 8; i++ {
		g.call("Read", `{"path":"/a"}`)
	}
	if g.steers() != 2 {
		t.Fatalf("steers %d", g.steers())
	}
}

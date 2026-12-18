package hub

import (
	"context"
	"errors"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/example/switchboard/internal/proto"
	"golang.org/x/crypto/bcrypt"
)

func wakeHub(t *testing.T, cmd []string, timeout string) *Hub {
	t.Helper()
	hash, _ := bcrypt.GenerateFromPassword([]byte("password"), bcrypt.MinCost)
	h, err := New(Config{PasswordBcrypt: string(hash), DataDir: t.TempDir(),
		Nodes: []NodeConfig{
			{ID: "laptop", Token: "secret", WakeCmd: cmd, WakeTimeout: timeout},
		}}, nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { h.Close() })
	return h
}
func wakeGate(t *testing.T) ([]string, string, string) {
	t.Helper()
	dir := t.TempDir()
	marker := filepath.Join(dir, "wakes")
	release := filepath.Join(dir, "release")
	script := filepath.Join(dir, "sb_wake")
	body := "#!/bin/sh\nprintf '%s\\n' \"$3\" >> \"$1\"\nwhile [ ! -f \"$2\" ]; do sleep 0.01; done\n"
	if err := os.WriteFile(script, []byte(body), 0700); err != nil {
		t.Fatal(err)
	}
	return []string{script, marker, release, "{node}"}, marker, release
}
func waitWake(t *testing.T, marker string, count int) {
	t.Helper()
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		raw, _ := os.ReadFile(marker)
		if strings.Count(string(raw), "laptop\n") >= count {
			return
		}
		time.Sleep(time.Millisecond)
	}
	t.Fatal("wake gate did not run")
}
func releaseWake(t *testing.T, path string) {
	t.Helper()
	if err := os.WriteFile(path, nil, 0600); err != nil {
		t.Fatal(err)
	}
}

func TestWakeSharesConcurrentStarts(t *testing.T) {
	cmd, marker, release := wakeGate(t)
	h := wakeHub(t, cmd, "3s")
	ctx, cancel := context.WithTimeout(context.Background(), 4*time.Second)
	defer cancel()
	var wg sync.WaitGroup
	failures := make(chan error, 12)
	for i := 0; i < 12; i++ {
		wg.Add(1)
		go func() { defer wg.Done(); failures <- h.ensureNode(ctx, "laptop") }()
	}
	waitWake(t, marker, 1)
	raw, _ := os.ReadFile(marker)
	if string(raw) != "laptop\n" {
		t.Fatalf("duplicate/incorrect wake: %q", raw)
	}
	fakeLaptop(t, h, nil)
	releaseWake(t, release)
	wg.Wait()
	close(failures)
	for err := range failures {
		if err != nil {
			t.Fatal(err)
		}
	}
	raw, _ = os.ReadFile(marker)
	if string(raw) != "laptop\n" {
		t.Fatalf("duplicate wake: %q", raw)
	}
}
func TestWakeCallerCancellationDoesNotCancelOtherMessage(t *testing.T) {
	cmd, marker, release := wakeGate(t)
	h := wakeHub(t, cmd, "3s")
	ctx, cancel := context.WithCancel(context.Background())
	first := make(chan error, 1)
	go func() { first <- h.ensureNode(ctx, "laptop") }()
	waitWake(t, marker, 1)
	cancel()
	if err := <-first; !errors.Is(err, context.Canceled) {
		t.Fatal(err)
	}
	second := make(chan error, 1)
	go func() { second <- h.ensureNode(context.Background(), "laptop") }()
	fakeLaptop(t, h, nil)
	releaseWake(t, release)
	if err := <-second; err != nil {
		t.Fatal(err)
	}
	raw, _ := os.ReadFile(marker)
	if string(raw) != "laptop\n" {
		t.Fatalf("duplicate wake: %q", raw)
	}
}
func TestWakePassiveCallsAndUnknownNodesStayOffline(t *testing.T) {
	cmd, marker, _ := wakeGate(t)
	h := wakeHub(t, cmd, "1s")
	if _, err := h.call(context.Background(), "laptop", proto.Message{Type: "rpc", Method: "system.stats"}); err == nil {
		t.Fatal("expected offline")
	}
	if err := h.ensureNode(context.Background(), "unknown"); err == nil {
		t.Fatal("expected unknown offline")
	}
	if _, err := os.Stat(marker); !os.IsNotExist(err) {
		t.Fatal("background browsing woke node")
	}
}
func TestWakeFailureAndReconnectTimeout(t *testing.T) {
	for _, tc := range []struct {
		name string
		cmd  []string
		want string
	}{
		{"command error", []string{"sh", "-c", "exit 7"}, "wake node laptop"},
		{"reconnect timeout", []string{"sh", "-c", "exit 0"}, "waiting for node laptop"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			h := wakeHub(t, tc.cmd, "100ms")
			err := h.ensureNode(context.Background(), "laptop")
			if err == nil || !strings.Contains(err.Error(), tc.want) {
				t.Fatalf("error=%v", err)
			}
		})
	}
}
func TestWakeMessageDeliveredAfterReconnect(t *testing.T) {
	cmd, marker, release := wakeGate(t)
	h := wakeHub(t, cmd, "3s")
	project := Project{
		ID:           "wake-project",
		Name:         "Wake",
		NodeID:       "laptop",
		DefaultAgent: "claude",
		DefaultCwd:   t.TempDir(),
	}
	if err := h.saveProject(project, true); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 4*time.Second)
	defer cancel()
	result := make(chan error, 1)
	noMemory := false
	go func() {
		_, _, err := h.openChat(
			ctx,
			chatRequest{
				ProjectID: project.ID,
				Agent:     "claude",
				Prompt:    "message sent while off",
				UseMemory: &noMemory,
			},
		)
		result <- err
	}()
	waitWake(t, marker, 1)
	select {
	case err := <-result:
		t.Fatalf("did not wait for reconnect: %v", err)
	default:
	}
	delivered := make(chan proto.Message, 8)
	fakeLaptop(t, h, func(m proto.Message) bool { delivered <- m; return false })
	releaseWake(t, release)
	if err := <-result; err != nil {
		t.Fatal(err)
	}
	select {
	case m := <-delivered:
		if m.Type != "session.start" || m.Prompt != "message sent while off" {
			t.Fatalf("lost message: %+v", m)
		}
	case <-ctx.Done():
		t.Fatal("message never delivered")
	}
	// Resume an existing persisted chat after a second cold boot.
	var sid string
	if err := h.db.QueryRow("SELECT id FROM sessions WHERE project_id=?", project.ID).Scan(&sid); err != nil {
		t.Fatal(err)
	}
	if _, err := h.db.Exec("UPDATE sessions SET status='sleeping',cli_session_id='persisted-cli' WHERE id=?", sid); err != nil {
		t.Fatal(err)
	}
	h.mu.Lock()
	delete(h.nodes, "laptop")
	h.mu.Unlock()
	go func() {
		_, err := h.command(
			ctx,
			proto.Message{Type: "session.input", SessionID: sid, Text: "resume when off"},
		)
		result <- err
	}()
	waitWake(t, marker, 2)
	fakeLaptop(t, h, func(m proto.Message) bool { delivered <- m; return false })
	if err := <-result; err != nil {
		t.Fatal(err)
	}
	select {
	case m := <-delivered:
		if m.Type != "session.start" || m.Prompt != "resume when off" ||
			m.ResumeID != "persisted-cli" {
			t.Fatalf("resume lost: %+v", m)
		}
	case <-ctx.Done():
		t.Fatal("resumed message never delivered")
	}
}
func TestWakeConfigValidation(t *testing.T) {
	for _, n := range []NodeConfig{{WakeTimeout: "bad"}, {WakeTimeout: "0s"}, {WakeTimeout: "-1s"}, {WakeCmd: []string{""}}} {
		if err := validateWakeConfig([]NodeConfig{n}); err == nil {
			t.Fatalf("accepted %+v", n)
		}
	}
	if err := validateWakeConfig([]NodeConfig{{WakeCmd: []string{"sb_wake", "{node}"}, WakeTimeout: "2m"}}); err != nil {
		t.Fatal(err)
	}
}

func TestWakeEndpointRunsGateAndStateMarksWakeable(t *testing.T) {
	h := wakeHub(t, []string{"sh", "-c", "exit 7"}, "1s")
	rec := httptest.NewRecorder()
	h.api(rec, httptest.NewRequest("POST", "/api/nodes/laptop/wake", nil))
	if rec.Code != 400 || !strings.Contains(rec.Body.String(), "wake node laptop") {
		t.Fatalf("code=%d body=%s", rec.Code, rec.Body)
	}
	state, err := h.state()
	if err != nil {
		t.Fatal(err)
	}
	nodes := state.(map[string]any)["nodes"].([]map[string]any)
	if nodes[0]["wakeable"] != true {
		t.Fatalf("node=%v", nodes[0])
	}
}

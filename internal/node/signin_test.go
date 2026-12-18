package node

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/example/switchboard/internal/proto"
)

func TestExpiredCodexLoginStopsTheTurnOnceAndAsksToSignIn(t *testing.T) {
	dir := t.TempDir()
	bin := filepath.Join(dir, "codex")
	// Codex's real behaviour: it retries with the dead refresh token, logging each attempt.
	script := `#!/bin/sh
echo '{"type":"thread.started","thread_id":"T1"}'
for i in 1 2 3 4 5 6; do
  echo "2026-10-29T18:48:20.795165Z ERROR codex_login::auth::manager: Failed to refresh token: ` +
		`Your access token could not be refreshed because your refresh token was already used. ` +
		`Please log out and sign in again." >&2
  echo "Reconnecting... $i/5 (workspace routing discovery unauthorized (401))" >&2
done
sleep 30
`
	if err := os.WriteFile(bin, []byte(script), 0o755); err != nil {
		t.Fatal(err)
	}
	var mu sync.Mutex
	events := []map[string]any{}
	exits := make(chan [2]any, 1)
	_, err := startRunner(
		context.Background(),
		Profile{Kind: "codex", Bin: bin},
		proto.Message{Cwd: dir, Prompt: "build it"},
		func(raw json.RawMessage) {
			var e map[string]any
			json.Unmarshal(raw, &e)
			mu.Lock()
			events = append(events, e)
			mu.Unlock()
		},
		func(code int, reason string) { exits <- [2]any{code, reason} },
	)
	if err != nil {
		t.Fatal(err)
	}
	select {
	case got := <-exits:
		if got[1] != "signin" {
			t.Fatalf("exit reason %v, want signin", got[1])
		}
	case <-time.After(10 * time.Second):
		t.Fatal("the CLI kept retrying with an expired login instead of being stopped")
	}
	mu.Lock()
	defer mu.Unlock()
	asks, noise := 0, 0
	for _, e := range events {
		switch e["type"] {
		case "auth_required":
			asks++
			if e["agent"] != "codex" || !strings.Contains(e["login"].(string), "codex login") ||
				!strings.Contains(e["detail"].(string), "refresh token") {
				t.Fatalf("auth_required event: %v", e)
			}
		case "stderr":
			noise++
		}
	}
	if asks != 1 || noise != 0 {
		t.Fatalf(
			"want one sign-in notice and no retry spam, got %d notices and %d stderr lines: %v",
			asks,
			noise,
			events,
		)
	}
}

func TestChatAboutTokensIsNotASignInProblem(t *testing.T) {
	r := &processRunner{
		codex:   true,
		copilot: true,
		emit:    func(json.RawMessage) { t.Fatal("emitted") },
	}
	assistant := `{"type":"item.completed","item":{"type":"agent_message",` +
		`"text":"The refresh token was already used, so log out and sign in again."}}`
	if r.needsSignIn("stdout", []byte(assistant)) || r.signIn {
		t.Fatal("assistant text about tokens was treated as the CLI losing its login")
	}
}

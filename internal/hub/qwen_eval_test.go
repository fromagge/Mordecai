package hub

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

// TestQwenEval runs the real Qwen router over the 68 labelled chats. It needs a llama-server and
// is skipped unless QWEN_EVAL_URL is set. QWEN_EVAL_DIR holds labels.json, QWEN_EVAL_ROLES and
// QWEN_EVAL_WS are the Personal project's roles and workstreams (API JSON), QWEN_EVAL_OUT the
// results file (written after every chat).
func TestQwenEval(t *testing.T) {
	url := os.Getenv("QWEN_EVAL_URL")
	if url == "" {
		t.Skip("QWEN_EVAL_URL not set")
	}
	read := func(path string, v any) {
		raw, err := os.ReadFile(path)
		if err != nil {
			t.Fatal(err)
		}
		if err := json.Unmarshal(raw, v); err != nil {
			t.Fatal(err)
		}
	}
	var labels []struct {
		I   int    `json:"i"`
		Msg string `json:"msg"`
		Cwd string `json:"cwd"`
	}
	var roles []Role
	var wss []Workstream
	read(filepath.Join(os.Getenv("QWEN_EVAL_DIR"), "labels.json"), &labels)
	read(os.Getenv("QWEN_EVAL_ROLES"), &roles)
	read(os.Getenv("QWEN_EVAL_WS"), &wss)
	q := NewQwenRouter(QwenConfig{URL: url, Timeout: "60s"})
	type row struct {
		I    int    `json:"I"`
		Role string `json:"Role"`
		WS   string `json:"WS"`
		Tier string `json:"Tier"`
	}
	var rows []row
	for _, l := range labels {
		in := personalRouteInput{
			Cwd: l.Cwd, Prompt: l.Msg, WantRole: true, WantWorkstream: true,
			Roles: roles, Workstreams: wss,
		}
		body, _, _ := qwenRequest(in)
		ans, err := q.ask(context.Background(), body)
		if err != nil {
			t.Fatal(err)
		}
		rows = append(rows, row{l.I, ans.Role, ans.Workstream, ans.Tier})
		if out := os.Getenv("QWEN_EVAL_OUT"); out != "" {
			raw, _ := json.Marshal(rows)
			if err := os.WriteFile(out, raw, 0o644); err != nil {
				t.Fatal(err)
			}
		}
		t.Logf("%d %s / %s / %s", l.I, ans.Role, ans.Workstream, ans.Tier)
	}
}

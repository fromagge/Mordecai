package node

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/example/switchboard/internal/proto"
)

// Copilot CLI crashes when -p carries a very large prompt, so analysis sends it on stdin.
func TestCopilotAnalyzeSendsPromptOnStdin(t *testing.T) {
	dir := t.TempDir()
	bin := filepath.Join(dir, "copilot")
	args := filepath.Join(dir, "args")
	input := filepath.Join(dir, "input")
	script := `#!/bin/sh
printf '%s\n' "$@" > "$ARGS"
cat > "$INPUT"
printf '%s\n' '{"type":"assistant.message","data":{"content":"{\"ok\":true}"}}'
`
	if err := os.WriteFile(bin, []byte(script), 0700); err != nil {
		t.Fatal(err)
	}
	n := &Node{Config: Config{DataDir: dir, Agents: []Profile{{
		Name: "cp",
		Kind: "copilot",
		Bin:  bin,
		Env:  map[string]string{"ARGS": args, "INPUT": input},
	}}}}
	big := strings.Repeat("lorem ipsum ", 30000)
	_, err := n.rpc(context.Background(), "analyze", proto.Raw(map[string]any{
		"agent":       "cp",
		"system":      "s",
		"input":       big,
		"json_schema": map[string]any{"type": "object"},
	}))
	if err != nil {
		t.Fatal(err)
	}
	a, _ := os.ReadFile(args)
	if strings.Contains(string(a), "lorem") || strings.Contains(string(a), "-p\n") {
		t.Fatalf("prompt passed as an argument: %.200s", a)
	}
	if in, _ := os.ReadFile(input); !strings.Contains(string(in), big) {
		t.Fatalf("prompt missing from stdin (%d bytes)", len(in))
	}
}

package node

import (
	"context"
	"encoding/base64"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/example/switchboard/internal/proto"
)

func TestAnalyzeWithImages(t *testing.T) {
	dir := t.TempDir()
	bin := filepath.Join(dir, "claude")
	args := filepath.Join(dir, "args")
	input := filepath.Join(dir, "input")
	copied := filepath.Join(dir, "copied")
	script := `#!/bin/sh
printf '%s\n' "$@" > "$ARGS"
cat > "$INPUT"
p=$(grep '^- /' "$INPUT" | head -1 | cut -c3-)
cp "$p" "$COPIED"
printf '%s\n' '{"structured_output":{"ok":true},"total_cost_usd":0.01}'
`
	os.WriteFile(bin, []byte(script), 0700)
	n := &Node{
		Config: Config{
			DataDir: dir,
			Agents: []Profile{
				{
					Name: "team",
					Kind: "claude",
					Bin:  bin,
					Env:  map[string]string{"ARGS": args, "INPUT": input, "COPIED": copied},
				},
			},
		},
	}
	call := func(images []proto.Image) error {
		_, err := n.rpc(
			context.Background(),
			"analyze",
			proto.Raw(map[string]any{
				"agent":       "team",
				"model":       "sonnet",
				"system":      "s",
				"input":       "look at image-1",
				"json_schema": map[string]any{"type": "object"},
				"images":      images,
			}),
		)
		return err
	}
	pixel := []byte("\x89PNG fake")
	err := call([]proto.Image{
		{MediaType: "image/png", DataB64: base64.StdEncoding.EncodeToString(pixel)},
	})
	if err != nil {
		t.Fatal(err)
	}
	a, _ := os.ReadFile(args)
	for _, want := range []string{"--tools\nRead\n", "--allowedTools\nRead\n"} {
		if !strings.Contains(string(a), want) {
			t.Fatalf("missing %q in %s", want, a)
		}
	}
	if b, _ := os.ReadFile(copied); string(b) != string(pixel) {
		t.Fatalf("image not readable by the agent: %q", b)
	}
	left, _ := filepath.Glob(filepath.Join(n.analysisDir(), "images-*"))
	if len(left) != 0 {
		t.Fatalf("image dir left behind: %v", left)
	}
	if call([]proto.Image{{MediaType: "image/svg+xml", DataB64: "AAAA"}}) == nil {
		t.Fatal("svg accepted")
	}
	if call([]proto.Image{{MediaType: "image/png", DataB64: "!!"}}) == nil {
		t.Fatal("bad data accepted")
	}
}

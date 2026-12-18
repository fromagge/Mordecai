package node

import (
	"github.com/example/switchboard/internal/proto"
	"os"
	"path/filepath"
	"testing"
)

func TestResolve(t *testing.T) {
	base := t.TempDir()
	root := filepath.Join(base, "allowed")
	outside := filepath.Join(base, "allowed-other")
	os.Mkdir(root, 0700)
	os.Mkdir(outside, 0700)
	file := filepath.Join(root, "ok")
	os.WriteFile(file, []byte("ok"), 0600)
	os.Symlink(outside, filepath.Join(root, "escape"))
	os.Symlink(file, filepath.Join(root, "safe"))
	os.Symlink(filepath.Join(outside, "missing"), filepath.Join(root, "dangling"))
	for _, tc := range []struct {
		name, path string
		create, ok bool
	}{
		{"inside", file, false, true},
		{"root", root, false, true},
		{"safe symlink", filepath.Join(root, "safe"), false, true},
		{"prefix", outside, false, false},
		{"traversal", filepath.Join(root, "..", "allowed-other"), false, false},
		{"escape", filepath.Join(root, "escape"), false, false},
		{"new file", filepath.Join(root, "new"), true, true},
		{"symlink new", filepath.Join(root, "escape", "new"), true, false},
		{"dangling", filepath.Join(root, "dangling"), true, false},
		{"missing", filepath.Join(root, "missing"), false, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			_, err := Resolve(tc.path, []string{root}, tc.create)
			if (err == nil) != tc.ok {
				t.Fatalf("got error %v, want allowed %v", err, tc.ok)
			}
		})
	}
}
func TestRingBounded(t *testing.T) {
	n := New(Config{})
	for i := 0; i < 6000; i++ {
		n.emit(proto.Message{Type: "session.event", SessionID: "s"})
	}
	frames := n.streams["session:s"]
	if len(frames) != 5000 || frames[0].Seq != 1001 || frames[4999].Seq != 6000 {
		t.Fatal("ring did not bound frames and preserve sequence")
	}
}

func TestDetectedCodexAgent(t *testing.T) {
	dir := t.TempDir()
	bin := filepath.Join(dir, "codex")
	if err := os.WriteFile(bin, []byte("#!/bin/sh\n"), 0755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", dir)
	got := withDetectedCodex([]Profile{{Name: "claude", Kind: "claude"}})
	if len(got) != 2 || got[1].Kind != "codex" || got[1].Bin != bin {
		t.Fatalf("codex not detected: %+v", got)
	}
	configured := []Profile{{Name: "gpt", Kind: "codex", Bin: "/opt/codex"}}
	if got = withDetectedCodex(configured); len(got) != 1 || got[0].Bin != "/opt/codex" {
		t.Fatalf("configured codex replaced: %+v", got)
	}
}

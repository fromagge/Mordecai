package skillpack

import (
	"archive/zip"
	"bytes"
	"crypto/sha256"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func write(t *testing.T, root, rel, body string, mode os.FileMode) {
	t.Helper()
	p := filepath.Join(root, rel)
	if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(p, []byte(body), mode); err != nil {
		t.Fatal(err)
	}
	os.Chmod(p, mode)
}

func fixture(t *testing.T) string {
	root := t.TempDir()
	write(t, root, "skills/b/SKILL.md", "b", 0o600)
	write(t, root, "skills/a/SKILL.md", "a", 0o644)
	write(t, root, "skills/a/run.sh", "#!/bin/sh", 0o755)
	write(t, root, "skills/_upstream/pins.json", "{}", 0o644)
	write(t, root, "agents/x.md", "agent", 0o644)
	return root
}

func TestBuildIsDeterministic(t *testing.T) {
	root := fixture(t)
	first, err := Build(root)
	if err != nil {
		t.Fatal(err)
	}
	// Different mtimes and a rebuilt tree must not change the bytes.
	later := time.Now().Add(48 * time.Hour)
	filepath.Walk(
		root,
		func(p string, _ os.FileInfo, _ error) error { return os.Chtimes(p, later, later) },
	)
	second, _ := Build(root)
	if sha256.Sum256(first) != sha256.Sum256(second) {
		t.Fatal("two builds differ")
	}
	r, err := zip.NewReader(bytes.NewReader(first), int64(len(first)))
	if err != nil {
		t.Fatal(err)
	}
	var names []string
	for _, f := range r.File {
		names = append(names, f.Name)
		if len(f.Extra) != 0 || f.Modified.Year() != 2026 {
			t.Errorf("%s: extra %v modified %v", f.Name, f.Extra, f.Modified)
		}
	}
	want := []string{"agents/x.md", "skills/a/SKILL.md", "skills/a/run.sh", "skills/b/SKILL.md"}
	if len(names) != len(want) {
		t.Fatalf("entries %v", names)
	}
	for i := range want {
		if names[i] != want[i] {
			t.Fatalf("entries %v", names)
		}
	}
}

func TestParseRoundTripAndModes(t *testing.T) {
	data, _ := Build(fixture(t))
	files, err := Parse(data)
	if err != nil {
		t.Fatal(err)
	}
	modes := map[string]os.FileMode{}
	for _, f := range files {
		modes[f.Path] = f.Mode
	}
	if modes["skills/a/run.sh"] != 0o755 || modes["skills/b/SKILL.md"] != 0o644 {
		t.Fatalf("modes %v", modes)
	}
}

func TestParseRejectsEscapes(t *testing.T) {
	for _, name := range []string{
		"skills/../../etc/passwd", "../x", "/abs/SKILL.md", "skills/synced/SKILL.md",
		"skills//SKILL.md", "other/x.md", "agents/sub/x.md", "skills/a/../b/SKILL.md", "skills/a",
	} {
		var buf bytes.Buffer
		w := zip.NewWriter(&buf)
		fw, _ := w.Create(name)
		fw.Write([]byte("x"))
		w.Close()
		if _, err := Parse(buf.Bytes()); err == nil {
			t.Errorf("%q accepted", name)
		}
	}
}

func TestBuildNeedsSkillMD(t *testing.T) {
	root := t.TempDir()
	write(t, root, "skills/a/README.md", "x", 0o644)
	if _, err := Build(root); err == nil {
		t.Fatal("skill without SKILL.md accepted")
	}
}

// The real repo content must always build and parse.
func TestRepoBundleBuilds(t *testing.T) {
	data, err := Build("../..")
	if err != nil {
		t.Fatal(err)
	}
	files, err := Parse(data)
	if err != nil || len(files) < 20 {
		t.Fatalf("%d files, %v", len(files), err)
	}
}

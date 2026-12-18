package node

import (
	"context"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestHousekeepRemovesOnlyStaleOwnedLeftovers(t *testing.T) {
	tmp := t.TempDir()
	defer func(f func() []string) { housekeepDirs = f }(housekeepDirs)
	housekeepDirs = func() []string { return []string{tmp} }
	old := time.Now().Add(-72 * time.Hour)
	mk := func(rel string, at time.Time) string {
		p := filepath.Join(tmp, rel)
		os.MkdirAll(filepath.Dir(p), 0o700)
		os.WriteFile(p, []byte("x"), 0o400)
		for d := p; d != tmp; d = filepath.Dir(d) {
			os.Chtimes(d, at, at)
		}
		return p
	}
	staleCache := mk("agent-gocache/ab/cd", old)
	os.Chmod(filepath.Dir(staleCache), 0o500)
	freshCache := mk("sb-go-cache/ab/cd", time.Now())
	staleUpload := mk("switchboard-attachment-1.png", old)
	freshUpload := mk("switchboard-attachment-2.png", time.Now())
	stalePaste := mk("switchboard-paste/paste-1.png", old)
	unrelated := mk("my-project/file", old)

	n := &Node{}
	r := n.housekeep(context.Background(), time.Now())
	gone := func(p string) bool { _, err := os.Stat(p); return os.IsNotExist(err) }
	for _, p := range []string{staleCache, staleUpload, stalePaste} {
		if !gone(p) {
			t.Errorf("kept stale %s", p)
		}
	}
	for _, p := range []string{freshCache, freshUpload, unrelated} {
		if gone(p) {
			t.Errorf("removed %s", p)
		}
	}
	if r.Freed <= 0 || r.Total == 0 || n.diskStatus().Total == 0 {
		t.Fatalf("report: %+v", r)
	}
}

func TestStaleCodexReleasesKeepsNewestAndRunning(t *testing.T) {
	home := t.TempDir()
	dir := filepath.Join(home, ".codex", "packages", "app-server-daemon", "releases")
	now := time.Now()
	mk := func(name string, age time.Duration) string {
		p := filepath.Join(dir, name)
		os.MkdirAll(filepath.Join(p, "bin"), 0o700)
		os.Chtimes(p, now.Add(-age), now.Add(-age))
		return p
	}
	oldest, old, running, previous, newest := mk(
		"0.159.2",
		30*24*time.Hour,
	), mk(
		"0.160.0",
		20*24*time.Hour,
	), mk(
		"0.161.0",
		10*24*time.Hour,
	), mk(
		"0.161.5",
		5*24*time.Hour,
	), mk(
		"0.162.0",
		2*24*time.Hour,
	)
	defer func(f func() []string) { runningExecutables = f }(runningExecutables)

	runningExecutables = func() []string { return []string{filepath.Join(running, "bin", "codex")} }
	got := staleCodexReleases(home, now)
	if want := []string{previous, old, oldest}; !sameSet(got, want) {
		t.Fatalf("with /proc: got %v, want %v", got, want)
	}

	runningExecutables = func() []string { return nil }
	got = staleCodexReleases(home, now)
	if want := []string{running, old, oldest}; !sameSet(got, want) {
		t.Fatalf(
			"without /proc: got %v, want %v (newest=%s previous=%s kept)",
			got,
			want,
			newest,
			previous,
		)
	}
}

func sameSet(a, b []string) bool {
	if len(a) != len(b) {
		return false
	}
	m := map[string]int{}
	for _, s := range a {
		m[s]++
	}
	for _, s := range b {
		if m[s] == 0 {
			return false
		}
		m[s]--
	}
	return true
}

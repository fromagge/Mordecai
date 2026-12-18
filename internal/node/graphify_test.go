package node

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strings"
	"testing"

	switchboard "github.com/example/switchboard"
)

func TestGraphReposFindsMainCheckoutsOnly(t *testing.T) {
	root := t.TempDir()
	mk := func(rel string, gitDir bool) string {
		p := filepath.Join(root, rel)
		os.MkdirAll(p, 0o755)
		if gitDir {
			os.MkdirAll(filepath.Join(p, ".git"), 0o755)
		}
		return p
	}
	a := mk("svc-a", true)
	b := mk("group/svc-b", true)
	mk("svc-a/packages/inner", true) // inside a repo: the outer repo owns it
	mk(".wt/svc-a-feature", true)    // hidden folder
	mk("svc-c/node_modules/dep", true)
	mk("a/b/c/too-deep", true)
	wt := mk("svc-wt", false)
	os.WriteFile(filepath.Join(wt, ".git"), []byte("gitdir: elsewhere\n"), 0o644)

	got := graphRepos([]string{root})
	sort.Strings(got)
	want := []string{b, a}
	sort.Strings(want)
	if strings.Join(got, ",") != strings.Join(want, ",") {
		t.Fatalf("got %v, want %v", got, want)
	}
}

func TestExcludeGraphOutIsIdempotent(t *testing.T) {
	repo := t.TempDir()
	os.MkdirAll(filepath.Join(repo, ".git", "info"), 0o755)
	os.WriteFile(filepath.Join(repo, ".git", "info", "exclude"), []byte("*.log"), 0o644)
	excludeGraphOut(repo)
	excludeGraphOut(repo)
	data, _ := os.ReadFile(filepath.Join(repo, ".git", "info", "exclude"))
	if string(data) != "*.log\ngraphify-out/\n" {
		t.Fatalf("exclude = %q", data)
	}
}

func TestRefreshGraphRebuildsOnlyWhenHeadMoves(t *testing.T) {
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("git not installed")
	}
	dir := t.TempDir()
	repo := filepath.Join(dir, "repo")
	git := func(args ...string) {
		t.Helper()
		cmd := exec.Command("git", append([]string{"-C", repo}, args...)...)
		cmd.Env = append(
			os.Environ(),
			"GIT_AUTHOR_NAME=t",
			"GIT_AUTHOR_EMAIL=t@t",
			"GIT_COMMITTER_NAME=t",
			"GIT_COMMITTER_EMAIL=t@t",
		)
		if out, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("git %v: %v %s", args, err, out)
		}
	}
	os.MkdirAll(repo, 0o755)
	git("init", "-q")
	git("commit", "-q", "--allow-empty", "-m", "one")

	calls := filepath.Join(dir, "calls")
	bin := filepath.Join(dir, "graphify")
	os.WriteFile(
		bin,
		[]byte(
			"#!/bin/sh\necho \"$@\" >> "+calls+
				"\nmkdir -p \"$2/graphify-out\" && echo '{}' > \"$2/graphify-out/graph.json\"\n",
		),
		0o755,
	)
	count := func() int {
		data, _ := os.ReadFile(calls)
		return strings.Count(string(data), "update ")
	}

	n := &Node{}
	n.refreshGraph(context.Background(), bin, repo)
	n.refreshGraph(context.Background(), bin, repo)
	if count() != 1 {
		t.Fatalf("unchanged HEAD rebuilt: %d calls", count())
	}
	git("commit", "-q", "--allow-empty", "-m", "two")
	n.refreshGraph(context.Background(), bin, repo)
	if count() != 2 {
		t.Fatalf("new commit not rebuilt: %d calls", count())
	}
	data, _ := os.ReadFile(calls)
	if !strings.Contains(string(data), "update "+repo+" --force") {
		t.Fatalf("args: %s", data)
	}
	st, _ := exec.Command("git", "-C", repo, "status", "--porcelain").Output()
	if len(st) != 0 {
		t.Fatalf("graphify-out shows in git status: %s", st)
	}
}

func TestInstallerPinsGraphifyVersion(t *testing.T) {
	m := graphifyPin.FindStringSubmatch(switchboard.NodeInstaller)
	if m == nil || !strings.Contains(switchboard.NodeInstaller, `"graphifyy==$GRAPHIFY_VERSION"`) {
		t.Fatal("install.sh no longer pins GRAPHIFY_VERSION the way depsMissing reads it")
	}
}

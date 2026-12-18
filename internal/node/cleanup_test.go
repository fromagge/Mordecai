package node

import (
	"context"
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
	"time"
)

func TestHistoryDeleteStaysInsideProfile(t *testing.T) {
	config := t.TempDir()
	id := "0cdf4d72-4d39-4a6c-8a9d-eccb983f260f"
	file := filepath.Join(config, "projects", "-repo", id+".jsonl")
	side := filepath.Join(config, "projects", "-repo", id, "subagents")
	keep := filepath.Join(config, "projects", "-repo", "other.jsonl")
	for _, p := range []string{file, filepath.Join(side, "a.jsonl"), keep} {
		os.MkdirAll(filepath.Dir(p), 0700)
		os.WriteFile(p, []byte("{}"), 0600)
	}
	claude := Profile{
		Name: "team",
		Kind: "claude",
		Env:  map[string]string{"CLAUDE_CONFIG_DIR": config},
	}
	if _, err := historyDelete(claude, id); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(file); !os.IsNotExist(err) {
		t.Fatal("transcript kept")
	}
	if _, err := os.Stat(side); !os.IsNotExist(err) {
		t.Fatal("sidecar kept")
	}
	if _, err := os.Stat(keep); err != nil {
		t.Fatal("other transcript removed")
	}
	if _, err := historyDelete(claude, "../../etc"); err == nil {
		t.Fatal("accepted a path as an id")
	}
	home := t.TempDir()
	state := filepath.Join(home, "session-state", id)
	os.MkdirAll(state, 0700)
	os.WriteFile(filepath.Join(state, "events.jsonl"), []byte("{}"), 0600)
	copilot := Profile{
		Name: "copilot",
		Kind: "copilot",
		Env:  map[string]string{"COPILOT_HOME": home},
	}
	if _, err := historyDelete(copilot, id); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(state); !os.IsNotExist(err) {
		t.Fatal("copilot session-state kept")
	}
}

func TestWorktreeCleanupRemovesOnlyFinishedWorktrees(t *testing.T) {
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("git not installed")
	}
	root := t.TempDir()
	run := func(dir string, args ...string) {
		t.Helper()
		cmd := exec.Command("git", append([]string{"-C", dir}, args...)...)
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
	remote := filepath.Join(t.TempDir(), "remote.git")
	run(root, "init", "-q", "--bare", remote)
	repo := filepath.Join(root, "app")
	run(root, "init", "-q", "-b", "main", repo)
	os.WriteFile(filepath.Join(repo, "a.txt"), []byte("a"), 0600)
	run(repo, "add", ".")
	run(repo, "commit", "-qm", "init")
	run(repo, "remote", "add", "origin", remote)
	run(repo, "push", "-q", "origin", "main")
	wt := func(name string) string {
		p := filepath.Join(root, name)
		run(repo, "worktree", "add", "-q", "-b", name, p, "main")
		return p
	}
	done, dirty, unpushed, active, recent := wt(
		"app-done",
	), wt(
		"app-dirty",
	), wt(
		"app-unpushed",
	), wt(
		"app-active",
	), wt(
		"app-recent",
	)
	os.WriteFile(filepath.Join(dirty, "new.txt"), []byte("x"), 0600)
	os.WriteFile(filepath.Join(unpushed, "b.txt"), []byte("b"), 0600)
	run(unpushed, "add", ".")
	run(unpushed, "commit", "-qm", "local only")
	old := time.Now().Add(-30 * 24 * time.Hour)
	for _, p := range []string{done, dirty, unpushed, active} {
		gd := filepath.Join(repo, ".git", "worktrees", filepath.Base(p))
		for _, f := range []string{"index", "HEAD", "logs/HEAD"} {
			os.Chtimes(filepath.Join(gd, f), old, old)
		}
	}
	os.WriteFile(filepath.Join(repo, ".git", "info", "exclude"), []byte("node_modules/\n"), 0600)
	for _, p := range []string{unpushed, active, recent} {
		os.MkdirAll(filepath.Join(p, "node_modules", "dep"), 0700)
		os.WriteFile(filepath.Join(p, "node_modules", "dep", "index.js"), []byte("x"), 0600)
	}
	amend := exec.Command(
		"git",
		"-C",
		unpushed,
		"commit",
		"--amend",
		"-q",
		"--no-edit",
		"--date",
		old.Format(time.RFC3339),
	)
	amend.Env = append(
		os.Environ(),
		"GIT_AUTHOR_NAME=t",
		"GIT_AUTHOR_EMAIL=t@t",
		"GIT_COMMITTER_NAME=t",
		"GIT_COMMITTER_EMAIL=t@t",
		"GIT_COMMITTER_DATE="+old.Format(time.RFC3339),
	)
	if o, e := amend.CombinedOutput(); e != nil {
		t.Fatal(e, string(o))
	}
	for _, f := range []string{"index", "HEAD", "logs/HEAD"} {
		os.Chtimes(filepath.Join(repo, ".git", "worktrees", "app-unpushed", f), old, old)
	}
	n := &Node{Config: Config{AllowedRoots: []string{root}}}
	params, _ := json.Marshal(
		map[string]any{"roots": []string{root}, "exclude": []string{active}, "min_idle_days": 7},
	)
	out, err := n.worktreeCleanup(context.Background(), params)
	if err != nil {
		t.Fatal(err)
	}
	b, _ := json.Marshal(out)
	var res struct{ Removed, Kept []WorktreeResult }
	json.Unmarshal(b, &res)
	if len(res.Removed) != 0 {
		t.Fatalf("removed recent work: %s", b)
	}
	if _, err := os.Stat(filepath.Join(unpushed, "node_modules")); !os.IsNotExist(err) {
		t.Errorf("idle unpushed worktree kept node_modules: %s", b)
	}
	if _, err := os.Stat(filepath.Join(unpushed, "b.txt")); err != nil {
		t.Errorf("slimming removed tracked work")
	}
	for _, p := range []string{active, recent} {
		if _, err := os.Stat(filepath.Join(p, "node_modules")); err != nil {
			t.Errorf("%s lost node_modules", p)
		}
	}
	for _, p := range []string{done, recent} {
		cmd := exec.Command(
			"git",
			"-C",
			p,
			"commit",
			"-q",
			"--allow-empty",
			"-m",
			"old",
			"--date",
			old.Format(time.RFC3339),
		)
		cmd.Env = append(
			os.Environ(),
			"GIT_AUTHOR_NAME=t",
			"GIT_AUTHOR_EMAIL=t@t",
			"GIT_COMMITTER_NAME=t",
			"GIT_COMMITTER_EMAIL=t@t",
			"GIT_COMMITTER_DATE="+old.Format(time.RFC3339),
		)
		if o, e := cmd.CombinedOutput(); e != nil {
			t.Fatal(e, string(o))
		}
		run(p, "push", "-q", "origin", "HEAD")
	}
	gd := filepath.Join(repo, ".git", "worktrees", "app-done")
	for _, f := range []string{"index", "HEAD", "logs/HEAD"} {
		os.Chtimes(filepath.Join(gd, f), old, old)
	}
	dryParams, _ := json.Marshal(
		map[string]any{
			"roots":         []string{root},
			"exclude":       []string{active},
			"min_idle_days": 7,
			"dry_run":       true,
		},
	)
	preview, err := n.worktreeCleanup(context.Background(), dryParams)
	if err != nil {
		t.Fatal(err)
	}
	if len(preview.(map[string]any)["removed"].([]WorktreeResult)) != 1 {
		t.Fatalf("dry run=%v", preview)
	}
	if _, err := os.Stat(done); err != nil {
		t.Fatal("dry run removed the worktree")
	}
	out, err = n.worktreeCleanup(context.Background(), params)
	if err != nil {
		t.Fatal(err)
	}
	b, _ = json.Marshal(out)
	res.Removed, res.Kept = nil, nil
	json.Unmarshal(b, &res)
	if len(res.Removed) != 1 || filepath.Base(res.Removed[0].Path) != "app-done" {
		t.Fatalf("cleanup result: %s", b)
	}
	if _, err := os.Stat(done); !os.IsNotExist(err) {
		t.Fatal("finished worktree still on disk")
	}
	for _, p := range []string{dirty, unpushed, active, recent, repo} {
		if _, err := os.Stat(p); err != nil {
			t.Fatalf("%s removed", p)
		}
	}
}

func TestHistoryDeleteCodexAndMissingSessions(t *testing.T) {
	root := t.TempDir()
	id := "0cdf4d72-4d39-4a6c-8a9d-eccb983f260f"
	dir := filepath.Join(root, "sessions", "2026", "10", "23")
	if err := os.MkdirAll(dir, 0700); err != nil {
		t.Fatal(err)
	}
	file := filepath.Join(dir, "rollout-2026-10-23T00-00-00-"+id+".jsonl")
	keep := filepath.Join(dir, "rollout-other.jsonl")
	for _, p := range []string{file, keep} {
		if err := os.WriteFile(p, []byte("{}"), 0600); err != nil {
			t.Fatal(err)
		}
	}
	profile := Profile{Name: "codex", Kind: "codex", Env: map[string]string{"CODEX_HOME": root}}
	out, err := historyDelete(profile, id)
	if err != nil || len(out.(map[string]any)["removed"].([]string)) != 1 {
		t.Fatalf("delete=%v %v", out, err)
	}
	if _, err := os.Stat(keep); err != nil {
		t.Fatal("unrelated transcript deleted")
	}
	out, err = historyDelete(profile, id)
	if err != nil || len(out.(map[string]any)["removed"].([]string)) != 0 {
		t.Fatalf("repeat delete=%v %v", out, err)
	}
	for _, bad := range []string{"", "../" + id, id + "/child"} {
		if _, err := historyDelete(profile, bad); err == nil {
			t.Fatalf("accepted %q", bad)
		}
	}
}

func TestWorktreeCleanupRejectsMalformedParams(t *testing.T) {
	n := New(Config{AllowedRoots: []string{t.TempDir()}})
	if _, err := n.worktreeCleanup(context.Background(), json.RawMessage(`{`)); err == nil {
		t.Fatal("invalid JSON accepted")
	}
}

func TestHistoryMissingReportsOnlyGoneFilesInsideProfile(t *testing.T) {
	config := t.TempDir()
	here := filepath.Join(config, "projects", "-r", "here.jsonl")
	os.MkdirAll(filepath.Dir(here), 0700)
	os.WriteFile(here, []byte("{}"), 0600)
	gone := filepath.Join(config, "projects", "-r", "gone.jsonl")
	outside := filepath.Join(t.TempDir(), "nope.jsonl")
	p := Profile{Kind: "claude", Env: map[string]string{"CLAUDE_CONFIG_DIR": config}}
	got := historyMissing(p, []string{here, gone, outside, ""})["missing"].([]string)
	if len(got) != 1 || got[0] != gone {
		t.Fatalf("missing = %v", got)
	}
	p.Env["CLAUDE_CONFIG_DIR"] = filepath.Join(config, "absent")
	if got := historyMissing(p, []string{filepath.Join(config, "absent", "x.jsonl")})["missing"].([]string); len(got) != 0 {
		t.Fatalf("absent config dir reported %v", got)
	}
}

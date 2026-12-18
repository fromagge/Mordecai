package node

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"
)

var cliSessionID = regexp.MustCompile(
	`^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$`,
)

func historyDelete(profile Profile, id string) (any, error) {
	if !cliSessionID.MatchString(id) {
		return nil, fmt.Errorf("invalid CLI session id")
	}
	root := profile.configDir()
	var paths []string
	if profile.Kind == "copilot" {
		paths = []string{filepath.Join(root, "session-state", id)}
	} else if profile.Kind == "codex" {
		paths, _ = filepath.Glob(filepath.Join(root, "sessions", "*", "*", "*", "rollout-*-"+id+".jsonl"))
	} else {
		files, _ := filepath.Glob(filepath.Join(root, "projects", "*", id+".jsonl"))
		dirs, _ := filepath.Glob(filepath.Join(root, "projects", "*", id))
		paths = append(files, dirs...)
	}
	removed := []string{}
	for _, p := range paths {
		if !within(p, root) {
			continue
		}
		if _, err := os.Lstat(p); err != nil {
			continue
		}
		if err := os.RemoveAll(p); err != nil {
			return nil, err
		}
		removed = append(removed, p)
	}
	return map[string]any{"removed": removed}, nil
}

type WorktreeResult struct {
	Path   string `json:"path"`
	Repo   string `json:"repo"`
	Branch string `json:"branch,omitempty"`
	Reason string `json:"reason,omitempty"`
	Freed  int64  `json:"freed,omitempty"`
}

func (n *Node) worktreeCleanup(ctx context.Context, raw json.RawMessage) (any, error) {
	var p struct {
		Roots       []string `json:"roots"`
		Exclude     []string `json:"exclude"`
		MinIdleDays int      `json:"min_idle_days"`
		DryRun      bool     `json:"dry_run"`
	}
	if err := json.Unmarshal(raw, &p); err != nil {
		return nil, err
	}
	if p.MinIdleDays < 1 {
		p.MinIdleDays = 7
	}
	cutoff := time.Now().Add(-time.Duration(p.MinIdleDays) * 24 * time.Hour)
	git := func(dir string, args ...string) (string, error) {
		c, cancel := context.WithTimeout(ctx, 20*time.Second)
		defer cancel()
		out, err := boundedOutput(
			exec.CommandContext(
				c,
				"git",
				append([]string{"--no-optional-locks", "-C", dir}, args...)...),
		)
		return strings.TrimSpace(string(out)), err
	}
	removed, kept, slimmed := []WorktreeResult{}, []WorktreeResult{}, []WorktreeResult{}
	seen := map[string]bool{}
	for _, info := range n.repoInfos(p.Roots) {
		if info.Parent != info.Path || seen[info.Path] {
			continue
		}
		seen[info.Path] = true
		main, err := Resolve(info.Path, n.Config.AllowedRoots, false)
		if err != nil {
			continue
		}
		list, err := git(main, "worktree", "list", "--porcelain")
		if err != nil {
			continue
		}
		for _, block := range strings.Split(list, "\n\n") {
			var wt, branch string
			locked := false
			for _, line := range strings.Split(block, "\n") {
				switch {
				case strings.HasPrefix(line, "worktree "):
					wt = strings.TrimPrefix(line, "worktree ")
				case strings.HasPrefix(line, "branch "):
					branch = strings.TrimPrefix(strings.TrimPrefix(line, "branch "), "refs/heads/")
				case line == "locked" || strings.HasPrefix(line, "locked "):
					locked = true
				}
			}
			if wt == "" || filepath.Clean(wt) == filepath.Clean(main) {
				continue
			}
			r := WorktreeResult{Path: wt, Repo: filepath.Base(info.Path), Branch: branch}
			keep := func(reason string) { r.Reason = reason; kept = append(kept, r) }
			if _, err := Resolve(wt, n.Config.AllowedRoots, false); err != nil {
				keep("outside allowed roots")
				continue
			}
			if locked {
				keep("locked")
				continue
			}
			active := false
			for _, ex := range p.Exclude {
				if ex != "" && (within(ex, wt) || within(wt, ex)) {
					active = true
				}
			}
			if active {
				keep("an active chat uses it")
				continue
			}
			last := time.Time{}
			if ct, err := git(wt, "log", "-1", "--format=%ct"); err == nil {
				if sec, e := strconv.ParseInt(ct, 10, 64); e == nil {
					last = time.Unix(sec, 0)
				}
			}
			if gd, err := git(wt, "rev-parse", "--absolute-git-dir"); err == nil {
				for _, f := range []string{"index", "HEAD", "logs/HEAD"} {
					if st, e := os.Stat(filepath.Join(gd, f)); e == nil &&
						st.ModTime().After(last) {
						last = st.ModTime()
					}
				}
			}
			idle := !last.After(cutoff)
			// An idle worktree that must stay (unpushed or uncommitted work) still sheds its
			// installed dependencies: they are ignored by git and come back with an install.
			keepIdle := func(reason string) {
				if idle {
					if freed := slimWorktree(wt, p.DryRun, git); freed > 0 {
						r.Freed = freed
						slimmed = append(slimmed, r)
					}
				}
				keep(reason)
			}
			if st, err := git(wt, "--no-optional-locks", "status", "--porcelain"); err != nil ||
				st != "" {
				keepIdle("has uncommitted or untracked changes")
				continue
			}
			if ahead, err := git(wt, "rev-list", "--count", "HEAD", "--not", "--remotes"); err != nil ||
				ahead != "0" {
				keepIdle("has commits not on a remote")
				continue
			}
			if !idle {
				keep(fmt.Sprintf("used in the last %d days", p.MinIdleDays))
				continue
			}
			if !p.DryRun {
				if _, err := git(main, "worktree", "remove", wt); err != nil {
					keep("git worktree remove refused")
					continue
				}
			}
			removed = append(removed, r)
		}
		if !p.DryRun {
			git(main, "worktree", "prune")
		}
	}
	return map[string]any{"removed": removed, "kept": kept, "slimmed": slimmed}, nil
}

// Dependency folders a worktree can rebuild with an install. Only ones git ignores are removed.
var worktreeDeps = []string{"node_modules", ".next", ".turbo", ".angular"}

func slimWorktree(wt string, dryRun bool, git func(string, ...string) (string, error)) int64 {
	var freed int64
	for _, name := range worktreeDeps {
		path := filepath.Join(wt, name)
		info, err := os.Lstat(path)
		if err != nil || !info.IsDir() {
			continue
		}
		if _, err := git(wt, "check-ignore", "-q", name); err != nil {
			continue
		}
		size := treeSize(path)
		if !dryRun && os.RemoveAll(path) != nil {
			continue
		}
		freed += size
	}
	return freed
}

// historyMissing reports which of the given transcript paths are gone. Only
// paths inside the profile's config dir count, and only a clean "not exist"
// does: a missing config dir or any other error says nothing, so the hub never
// drops a chat because a disk was unmounted or a profile was misconfigured.
func historyMissing(profile Profile, paths []string) map[string]any {
	missing := []string{}
	root := profile.configDir()
	if fi, err := os.Stat(Expand(root)); err != nil || !fi.IsDir() {
		return map[string]any{"missing": missing}
	}
	for _, p := range paths {
		if p == "" || !within(p, root) {
			continue
		}
		if _, err := os.Lstat(Expand(p)); os.IsNotExist(err) {
			missing = append(missing, p)
		}
	}
	return map[string]any{"missing": missing}
}

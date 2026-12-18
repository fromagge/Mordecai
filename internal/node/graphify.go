package node

import (
	"bytes"
	"context"
	"log/slog"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"
)

// Every git repo under the node's allowed roots keeps its own code graph in <repo>/graphify-out,
// rebuilt here from the code alone (graphify update: tree-sitter, no LLM). Graphs are per repo,
// never one over a folder of repos.
const (
	graphifyEvery   = 30 * time.Minute
	graphifyTimeout = 15 * time.Minute
	graphifyDepth   = 3
	graphifyHead    = ".switchboard-head"
	// Graph caches are small next to the housekeeping "low" mark (10 GiB), which a 40 GB
	// machine sits under for good; only stop building when space is really short.
	graphifyMinFree = 3 << 30
)

func graphifyBin() string {
	if p, err := exec.LookPath("graphify"); err == nil {
		return p
	}
	var p string
	if lookLoginPath("graphify", &p) {
		return p
	}
	if home, err := os.UserHomeDir(); err == nil {
		p = filepath.Join(home, ".local", "bin", "graphify")
		if info, err := os.Stat(p); err == nil && info.Mode()&0o111 != 0 {
			return p
		}
	}
	return ""
}

func graphifyPrompt() string {
	return "\n\nCode graphs (graphify) - MANDATORY: every git repo on this machine has its own " +
		"knowledge graph at <repo>/graphify-out/graph.json (GRAPH_REPORT.md beside it " +
		"summarizes the architecture). " +
		"Your FIRST step on any question about code, before any grep, find or file reading, " +
		"is to ask the graph from the repo root: graphify query \"<question>\" (--budget N " +
		"for more), graphify explain \"<symbol>\", graphify path \"A\" \"B\", and " +
		"graphify affected \"<symbol>\" before changing anything. Only fall back to " +
		"grep or reading files for what the graph did not answer, and say so. " +
		"In a git worktree (no graph of its own) point at the main checkout's graph with " +
		"--graph <main-repo>/graphify-out/graph.json. " +
		"After you add, move or delete files, functions or modules, run graphify update . " +
		"in that repo (code only, no LLM, seconds to minutes). " +
		"Graphs are per repo: never build one over a folder that holds several repos, and " +
		"never commit graphify-out."
}

func (n *Node) graphifyLoop(ctx context.Context) {
	timer := time.NewTimer(2 * time.Minute)
	defer timer.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-timer.C:
		}
		n.ensureDeps(ctx)
		if bin := graphifyBin(); bin != "" && n.diskStatus().Free >= graphifyMinFree {
			for _, repo := range graphRepos(n.Config.AllowedRoots) {
				if ctx.Err() != nil {
					return
				}
				n.refreshGraph(ctx, bin, repo)
			}
		}
		timer.Reset(graphifyEvery)
	}
}

// graphRepos lists main git checkouts (not worktrees or submodules, whose .git is a file)
// up to graphifyDepth below each root, skipping hidden folders and dependency trees.
func graphRepos(roots []string) []string {
	var repos []string
	seen := map[string]bool{}
	var walk func(dir string, depth int)
	walk = func(dir string, depth int) {
		if info, err := os.Stat(filepath.Join(dir, ".git")); err == nil {
			if info.IsDir() {
				if real, err := filepath.EvalSymlinks(dir); err == nil && !seen[real] {
					seen[real] = true
					repos = append(repos, dir)
				}
			}
			return
		}
		if depth >= graphifyDepth {
			return
		}
		entries, err := os.ReadDir(dir)
		if err != nil {
			return
		}
		for _, e := range entries {
			name := e.Name()
			if !e.IsDir() || strings.HasPrefix(name, ".") || name == "node_modules" ||
				name == "graphify-out" ||
				name == "vendor" {
				continue
			}
			walk(filepath.Join(dir, name), depth+1)
		}
	}
	for _, root := range expandRoots(roots) {
		walk(root, 0)
	}
	return repos
}

func (n *Node) refreshGraph(ctx context.Context, bin, repo string) {
	head, err := exec.CommandContext(
		ctx, "git", "--no-optional-locks", "-C", repo, "rev-parse", "HEAD",
	).Output()
	if err != nil {
		return // no commits yet
	}
	out := filepath.Join(repo, "graphify-out")
	excludeGraphOut(repo)
	if _, err := os.Stat(filepath.Join(out, "graph.json")); err == nil {
		if prev, err := os.ReadFile(filepath.Join(out, graphifyHead)); err == nil &&
			bytes.Equal(bytes.TrimSpace(prev), bytes.TrimSpace(head)) {
			return
		}
	}
	cctx, cancel := context.WithTimeout(ctx, graphifyTimeout)
	defer cancel()
	// --force: the graph mirrors the code as it is, so a refactor that deletes code must shrink it.
	name, args := bin, []string{"update", repo, "--force"}
	if nice, err := exec.LookPath("nice"); err == nil {
		name, args = nice, append([]string{"-n", "10", bin}, args...)
	}
	cmd := exec.CommandContext(cctx, name, args...)
	cmd.Dir = repo
	cmd.Env = append(ghEnv(), "GRAPHIFY_FORCE=1")
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	start := time.Now()
	if msg, err := boundedOutput(cmd); err != nil {
		slog.Warn(
			"graphify update",
			"repo",
			repo,
			"error",
			err,
			"output",
			tail(string(msg)+stderr.String(), 300),
		)
		return
	}
	os.WriteFile(filepath.Join(out, graphifyHead), head, 0o644)
	slog.Info("graphify update", "repo", repo, "took", time.Since(start).Round(time.Second))
}

// excludeGraphOut keeps graphify-out out of git status without touching the repo's .gitignore.
func excludeGraphOut(repo string) {
	path := filepath.Join(repo, ".git", "info", "exclude")
	data, _ := os.ReadFile(path)
	for _, line := range strings.Split(string(data), "\n") {
		switch strings.TrimSpace(line) {
		case "graphify-out", "graphify-out/", "/graphify-out", "/graphify-out/":
			return
		}
	}
	os.MkdirAll(filepath.Dir(path), 0o755)
	if len(data) > 0 && !bytes.HasSuffix(data, []byte("\n")) {
		data = append(data, '\n')
	}
	os.WriteFile(path, append(data, []byte("graphify-out/\n")...), 0o644)
}

func tail(s string, n int) string {
	if len(s) > n {
		return s[len(s)-n:]
	}
	return s
}

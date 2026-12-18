package node

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"
)

type memoryFile struct {
	Path    string `json:"path"`
	Cwd     string `json:"cwd"`
	Content string `json:"content"`
	Mtime   string `json:"mtime"`
}

func (n *Node) memoryList(ctx context.Context, raw json.RawMessage) (any, error) {
	var p struct {
		Agent string   `json:"agent"`
		Roots []string `json:"roots"`
	}
	if err := json.Unmarshal(raw, &p); err != nil {
		return nil, err
	}
	profile, err := n.profile(p.Agent)
	if err != nil {
		return nil, err
	}
	if len(p.Roots) == 0 {
		p.Roots = n.Config.AllowedRoots
	}
	roots := []string{}
	for _, root := range p.Roots {
		resolved, e := Resolve(root, n.Config.AllowedRoots, false)
		if e != nil {
			return nil, e
		}
		if n.checkSecretPath(root) != nil || n.checkSecretPath(resolved) != nil {
			return nil, fmt.Errorf("protected import root")
		}
		roots = append(roots, resolved)
	}
	allowed := append(append([]string{}, n.Config.AllowedRoots...), profile.configDir())
	safe := func(path string) (string, bool) {
		real, e := Resolve(path, allowed, false)
		return real, e == nil && n.checkSecretPath(path) == nil && n.checkSecretPath(real) == nil
	}
	files := []memoryFile{}
	seen := map[string]bool{}
	total := 0
	add := func(path, cwd string) error {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		real, ok := safe(path)
		if !ok || seen[real] {
			return nil
		}
		info, e := os.Stat(real)
		if e != nil || !info.Mode().IsRegular() {
			return nil
		}
		if info.Size() > 1<<20 {
			return fmt.Errorf("memory file exceeds 1 MiB")
		}
		if total+int(info.Size()) > 16<<20 {
			return fmt.Errorf("memory listing exceeds 16 MiB")
		}
		b, e := os.ReadFile(real)
		if e != nil {
			return e
		}
		total += len(b)
		seen[real] = true
		files = append(
			files,
			memoryFile{
				Path:    path,
				Cwd:     cwd,
				Content: string(b),
				Mtime:   info.ModTime().UTC().Format(time.RFC3339),
			},
		)
		return nil
	}
	known := map[string]string{}
	dirs := []string{}
	for _, root := range roots {
		dirs = append(dirs, root)
		entries, e := os.ReadDir(root)
		if e != nil {
			return nil, e
		}
		for _, entry := range entries {
			path := filepath.Join(root, entry.Name())
			if real, ok := safe(path); ok {
				if info, e := os.Stat(real); e == nil && info.IsDir() {
					dirs = append(dirs, path)
				}
			}
		}
	}
	for _, cwd := range dirs {
		known[encodeMemoryCwd(cwd)] = cwd
		if err = add(filepath.Join(cwd, "CLAUDE.md"), cwd); err != nil {
			return nil, err
		}
	}
	for _, root := range roots {
		visited := 0
		filepath.WalkDir(root, func(path string, entry os.DirEntry, walkErr error) error {
			if walkErr != nil || !entry.IsDir() {
				return nil
			}
			visited++
			rel, _ := filepath.Rel(root, path)
			if visited > 20000 || strings.Count(rel, string(filepath.Separator)) > 5 {
				return filepath.SkipDir
			}
			if path != root && strings.HasPrefix(entry.Name(), ".") &&
				entry.Name() != ".worktrees" {
				return filepath.SkipDir
			}
			if path != root && skipMemoryWalk(entry.Name(), filepath.Dir(path)) {
				return filepath.SkipDir
			}
			if _, ok := safe(path); !ok {
				return filepath.SkipDir
			}
			known[encodeMemoryCwd(path)] = path
			return ctx.Err()
		})
	}
	transcriptPaths, _ := filepath.Glob(
		filepath.Join(profile.configDir(), "projects", "*", "*.jsonl"),
	)
	for _, path := range transcriptPaths {
		real, ok := safe(path)
		if !ok {
			continue
		}
		f, e := os.Open(real)
		if e != nil {
			continue
		}
		scanner := bufio.NewScanner(f)
		scanner.Buffer(make([]byte, 4096), 4<<20)
		for scanner.Scan() {
			var v struct {
				Cwd string `json:"cwd"`
			}
			if json.Unmarshal(scanner.Bytes(), &v) == nil && v.Cwd != "" {
				for _, root := range roots {
					if within(v.Cwd, root) {
						known[filepath.Base(filepath.Dir(path))] = v.Cwd
						break
					}
				}
				break
			}
		}
		f.Close()
	}
	paths, _ := filepath.Glob(filepath.Join(profile.configDir(), "projects", "*", "memory", "*.md"))
	for _, path := range paths {
		if strings.EqualFold(filepath.Base(path), "MEMORY.md") {
			continue
		}
		encoded := filepath.Base(filepath.Dir(filepath.Dir(path)))
		cwd := known[encoded]
		if cwd == "" {
			for _, root := range roots {
				prefix := encodeMemoryCwd(root)
				if encoded == prefix {
					cwd = root
					break
				}
				if strings.HasPrefix(encoded, prefix+"-") {
					candidate := filepath.Join(
						root,
						strings.ReplaceAll(
							strings.TrimPrefix(encoded, prefix+"-"),
							"-",
							string(filepath.Separator),
						),
					)
					if real, ok := safe(candidate); ok && within(real, root) {
						cwd = candidate
						break
					}
				}
			}
		}
		if cwd == "" {
			continue
		}
		contained := false
		for _, root := range roots {
			if within(cwd, root) {
				contained = true
			}
		}
		if !contained {
			continue
		}
		if err = add(path, cwd); err != nil {
			return nil, err
		}
	}
	return files, nil
}

func encodeMemoryCwd(path string) string {
	return strings.NewReplacer("/", "-", ".", "-").Replace(path)
}

func skipMemoryWalk(name, parent string) bool {
	switch name {
	case "node_modules",
		"vendor",
		"__pycache__",
		"venv",
		"build",
		"dist",
		"target",
		"bazel-out",
		"site-packages":
		return true
	}
	if home, err := os.UserHomeDir(); err == nil && parent == home {
		switch name {
		case "Library",
			"Documents",
			"Desktop",
			"Downloads",
			"Pictures",
			"Movies",
			"Music",
			"Applications",
			"Public",
			"Sites":
			return true
		}
	}
	return false
}

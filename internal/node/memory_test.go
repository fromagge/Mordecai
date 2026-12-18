package node

import (
	"context"
	"github.com/example/switchboard/internal/proto"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestMemoryListScopeContainmentAndFiltering(t *testing.T) {
	dir := t.TempDir()
	root := filepath.Join(dir, "repos")
	repo := filepath.Join(root, "sample-tracker-svc")
	profile := filepath.Join(dir, "profile")
	outside := filepath.Join(dir, "outside")
	os.MkdirAll(repo, 0700)
	os.MkdirAll(outside, 0700)
	n := &Node{
		Config: Config{
			AllowedRoots: []string{root},
			Agents: []Profile{
				{
					Name: "team",
					Kind: "claude",
					Env:  map[string]string{"CLAUDE_CONFIG_DIR": profile},
				},
			},
		},
	}
	write := func(path, body string) {
		t.Helper()
		os.MkdirAll(filepath.Dir(path), 0700)
		if err := os.WriteFile(path, []byte(body), 0600); err != nil {
			t.Fatal(err)
		}
	}
	memory := filepath.Join(profile, "projects", strings.ReplaceAll(repo, "/", "-"), "memory")
	write(filepath.Join(memory, "fact.md"), "Repo fact")
	write(filepath.Join(memory, "MEMORY.md"), "Index")
	write(filepath.Join(memory, "secret.md"), "Do not list")
	write(filepath.Join(root, "CLAUDE.md"), "Project instruction")
	write(filepath.Join(repo, "CLAUDE.md"), "Repo instruction")
	write(filepath.Join(repo, "nested", "CLAUDE.md"), "Too deep")
	write(
		filepath.Join(
			profile,
			"projects",
			strings.ReplaceAll(outside, "/", "-"),
			"memory",
			"outside.md",
		),
		"Outside",
	)
	write(filepath.Join(outside, "protected.md"), "Secret outside")
	os.Symlink(filepath.Join(outside, "protected.md"), filepath.Join(memory, "alias.md"))
	write(filepath.Join(root, ".env.hidden"), "Secret env")
	os.Symlink(filepath.Join(root, ".env.hidden"), filepath.Join(memory, "alias-env.md"))
	result, err := n.rpc(
		context.Background(),
		"memory.list",
		proto.Raw(map[string]any{"agent": "team", "roots": []string{root}}),
	)
	if err != nil {
		t.Fatal(err)
	}
	files := result.([]memoryFile)
	if len(files) != 3 {
		t.Fatalf("listing: %+v", files)
	}
	for _, file := range files {
		if file.Cwd != repo && file.Cwd != root {
			t.Fatal("wrong cwd")
		}
		if file.Mtime == "" {
			t.Fatal("missing mtime")
		}
	}
	if _, err = n.rpc(
		context.Background(),
		"memory.list",
		proto.Raw(map[string]any{"agent": "team", "roots": []string{outside}}),
	); err == nil {
		t.Fatal("outside import root allowed")
	}
}

func TestMemoryLossyEncodingResolvesDottedNestedRepository(t *testing.T) {
	dir := t.TempDir()
	root := filepath.Join(dir, "work.space")
	repo := filepath.Join(root, "team-services", "acme-construction-portal-ui")
	profile := filepath.Join(dir, "profile")
	os.MkdirAll(repo, 0700)
	memory := filepath.Join(profile, "projects", encodeMemoryCwd(repo), "memory")
	os.MkdirAll(memory, 0700)
	os.WriteFile(
		filepath.Join(memory, "feedback.md"),
		[]byte("Scope fixes to Construction Portal"),
		0600,
	)
	n := &Node{
		Config: Config{
			AllowedRoots: []string{root},
			Agents: []Profile{
				{
					Name: "team",
					Kind: "claude",
					Env:  map[string]string{"CLAUDE_CONFIG_DIR": profile},
				},
			},
		},
	}
	result, err := n.memoryList(
		context.Background(),
		proto.Raw(map[string]any{"agent": "team", "roots": []string{root}}),
	)
	if err != nil {
		t.Fatal(err)
	}
	files := result.([]memoryFile)
	if len(files) != 1 || files[0].Cwd != repo {
		t.Fatalf("wrong scope path: %+v", files)
	}
}

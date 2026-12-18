package node

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/example/switchboard/internal/proto"
)

func TestFilesystemDenylist(t *testing.T) {
	root := t.TempDir()
	n := New(Config{AllowedRoots: []string{root}})
	blocked := []string{
		".credentials.json",
		".claude.json",
		".claude.json.backup",
		"tls.pem",
		"tls.key",
		"id_rsa",
		".env",
		".env.local",
		"myTOKEN.txt",
		"client-secret",
		"db.cnf",
		".ssh/config",
		".gnupg/data",
		".aws/config",
		".config/gh/hosts.yml",
	}
	for _, name := range blocked {
		path := filepath.Join(root, name)
		if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte("private"), 0600); err != nil {
			t.Fatal(err)
		}
		for _, method := range []string{"fs.read", "fs.write", "fs.list"} {
			_, err := n.rpc(
				context.Background(),
				method,
				proto.Raw(map[string]string{"path": path, "content": "overwrite"}),
			)
			if err == nil || !strings.Contains(err.Error(), "denied") {
				t.Errorf("%s %s: %v", method, name, err)
			}
		}
		alias := filepath.Join(root, "alias")
		if err := os.Symlink(path, alias); err != nil {
			t.Fatal(err)
		}
		if _, err := n.rpc(
			context.Background(),
			"fs.read",
			proto.Raw(map[string]string{"path": alias}),
		); err == nil {
			t.Errorf("alias exposed %s", name)
		}
		os.Remove(alias)
	}
	if err := os.WriteFile(filepath.Join(root, "notes.md"), []byte("notes"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(filepath.Join(root, ".ssh"), filepath.Join(root, "linked")); err != nil {
		t.Fatal(err)
	}
	result, err := n.rpc(
		context.Background(),
		"fs.list",
		proto.Raw(map[string]string{"path": root}),
	)
	if err != nil {
		t.Fatal(err)
	}
	data, _ := json.Marshal(result)
	if string(data) != `[{"is_dir":true,"name":".config"},{"is_dir":false,"name":"notes.md"}]` {
		t.Fatalf("listing: %s", data)
	}
	for _, path := range []string{
		filepath.Join(root, "new.key"),
		filepath.Join(root, "linked", "new.txt"),
	} {
		if _, err := n.rpc(
			context.Background(),
			"fs.write",
			proto.Raw(map[string]string{"path": path}),
		); err == nil {
			t.Errorf("created %s", path)
		}
	}
	if err := os.Symlink(
		filepath.Join(root, "notes.md"),
		filepath.Join(root, "alias.key"),
	); err != nil {
		t.Fatal(err)
	}
	if _, err := n.rpc(
		context.Background(),
		"fs.read",
		proto.Raw(map[string]string{"path": filepath.Join(root, "alias.key")}),
	); err == nil {
		t.Fatal("private alias allowed")
	}
	for _, method := range []string{"fs.write", "fs.read"} {
		if _, err := n.rpc(
			context.Background(),
			method,
			proto.Raw(map[string]string{
				"path":    filepath.Join(root, "notes.md"),
				"content": "saved",
			}),
		); err != nil {
			t.Fatal(err)
		}
	}
}

func TestJiraPrivateFile(t *testing.T) {
	root := t.TempDir()
	path := filepath.Join(root, "ordinary")
	if err := os.WriteFile(path, []byte("private"), 0600); err != nil {
		t.Fatal(err)
	}
	n := New(Config{AllowedRoots: []string{root}, Jira: &JiraConfig{TokenFile: path}})
	if _, err := n.rpc(
		context.Background(),
		"fs.read",
		proto.Raw(map[string]string{"path": path}),
	); err == nil {
		t.Fatal("Jira credential exposed")
	}
	if err := os.Symlink(path, filepath.Join(root, "alias")); err != nil {
		t.Fatal(err)
	}
	result, err := n.rpc(
		context.Background(),
		"fs.list",
		proto.Raw(map[string]string{"path": root}),
	)
	if err != nil || len(result.([]map[string]any)) != 0 {
		t.Fatalf("%v %v", result, err)
	}
}

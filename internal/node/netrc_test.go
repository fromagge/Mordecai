package node

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestParseNetrc(t *testing.T) {
	for _, tc := range []struct {
		name, data, user, password string
		bad                        bool
	}{
		{
			"multiline",
			"# comment\ndefault login fallback password default-pass\n" +
				"machine other login other password other-pass\n" +
				"machine ACME.atlassian.net\n login me@example.com # comment\n" +
				" password private-value\n",
			"me@example.com",
			"private-value",
			false,
		},
		{
			"default",
			"machine other login x password y\ndefault password default-pass login fallback",
			"fallback",
			"default-pass",
			false,
		},
		{
			"explicit after default",
			"default login x password y machine acme.atlassian.net " +
				"password private-value login me",
			"me",
			"private-value",
			false,
		},
		{"missing", "machine other login x password y", "", "", true},
		{"incomplete", "default login x password y machine acme.atlassian.net login me", "", "", true},
		{"syntax", "machine acme.atlassian.net login me private-value", "", "", true},
		{"no value", "machine acme.atlassian.net password", "", "", true},
		{"no entry", "login me password private-value", "", "", true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			user, password, err := parseNetrc(tc.data, "acme.atlassian.net")
			if tc.bad {
				if err == nil {
					t.Fatal("accepted invalid credentials")
				}
				if strings.Contains(err.Error(), "private-value") {
					t.Fatal("credential leaked")
				}
				return
			}
			if err != nil || user != tc.user || password != tc.password {
				t.Fatalf("wrong credentials or error: %v", err)
			}
		})
	}
}

func TestJiraNetrcRPCAndProtection(t *testing.T) {
	expected := "private-value"
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		user, password, ok := r.BasicAuth()
		if !ok || user != "me@example.com" || password != expected {
			t.Error("incorrect netrc authentication")
		}
		fmt.Fprint(w, `{"issues":[]}`)
	}))
	defer server.Close()
	root := t.TempDir()
	t.Setenv("HOME", root)
	credential := filepath.Join(root, "credential")
	u, _ := url.Parse(server.URL)
	write := func() {
		t.Helper()
		content := "machine unrelated login bad password bad\nmachine " + u.Hostname() +
			" login me@example.com password " + expected
		if err := os.WriteFile(credential, []byte(content), 0600); err != nil {
			t.Fatal(err)
		}
	}
	write()
	configFile := filepath.Join(root, "node.toml")
	configText := fmt.Sprintf(
		"hub_url = \"ws://localhost/node\"\nnode_id = \"node\"\ntoken = \"node-auth\"\n"+
			"[jira]\nbase_url = %q\nnetrc_file = \"~/credential\"\n",
		server.URL,
	)
	if err := os.WriteFile(configFile, []byte(configText), 0600); err != nil {
		t.Fatal(err)
	}
	config, err := LoadConfig(configFile)
	if err != nil {
		t.Fatal(err)
	}
	config.AllowedRoots = []string{root}
	config.Jira.Email = "unused@example.com"
	if err := config.Jira.validate(); err != nil {
		t.Fatal(err)
	}
	n := New(config)
	if _, err := n.jiraRPC(context.Background(), "jira.search", nil); err != nil {
		t.Fatal(err)
	}
	expected = "rotated-value"
	write()
	if _, err := n.jiraRPC(context.Background(), "jira.search", nil); err != nil {
		t.Fatal(err)
	}
	alias := filepath.Join(root, "alias")
	if err := os.Symlink(credential, alias); err != nil {
		t.Fatal(err)
	}
	for _, file := range []string{credential, alias} {
		readArgs := []byte(fmt.Sprintf(`{"path":%q}`, file))
		if _, err := n.rpc(context.Background(), "fs.read", readArgs); err == nil {
			t.Fatal("credential exposed")
		}
	}
	if err := n.checkSecretPath(credential); err == nil {
		t.Fatal("netrc not protected")
	}
	for _, mode := range []os.FileMode{0644, 0400, 0700} {
		if err := os.Chmod(credential, mode); err != nil {
			t.Fatal(err)
		}
		if _, err := LoadConfig(configFile); err == nil {
			t.Fatal("unsafe startup permission")
		}
		if _, err := n.jiraRPC(context.Background(), "jira.search", nil); err == nil {
			t.Fatal("unsafe RPC permission")
		}
	}
}

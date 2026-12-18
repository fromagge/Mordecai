package node

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"github.com/example/switchboard/internal/proto"
)

type updateTransport func(*http.Request) (*http.Response, error)

func (f updateTransport) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }
func TestUpdateReplacement(t *testing.T) {
	dir := t.TempDir()
	target := filepath.Join(dir, "node")
	link := filepath.Join(dir, "link")
	if err := os.WriteFile(target, []byte("old"), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(target, link); err != nil {
		t.Fatal(err)
	}
	data := "new binary"
	hash := sha256.Sum256([]byte(data))
	client := &http.Client{Transport: updateTransport(func(*http.Request) (*http.Response, error) {
		return &http.Response{
			StatusCode: 200,
			Body:       io.NopCloser(strings.NewReader(data)),
			Header:     make(http.Header),
		}, nil
	})}
	update := proto.Message{URL: "http://hub/dl/node", SHA256: strings.Repeat("0", 64)}
	if err := replaceExecutableWithClient(context.Background(), link, update, client); err == nil {
		t.Fatal("bad digest accepted")
	}
	if b, _ := os.ReadFile(target); string(b) != "old" {
		t.Fatal("failed verification changed executable")
	}
	update.SHA256 = hex.EncodeToString(hash[:])
	if err := replaceExecutableWithClient(context.Background(), link, update, client); err != nil {
		t.Fatal(err)
	}
	b, err := os.ReadFile(target)
	if err != nil || string(b) != data {
		t.Fatal("replacement failed", err)
	}
	st, err := os.Stat(target)
	if err != nil || st.Mode().Perm() != 0755 {
		t.Fatal("mode", err)
	}
	st, err = os.Lstat(link)
	if err != nil || st.Mode()&os.ModeSymlink == 0 {
		t.Fatal("symlink replaced")
	}
	entries, _ := os.ReadDir(dir)
	if len(entries) != 2 {
		t.Fatal("staging files left")
	}
}
func TestUpdateDecision(t *testing.T) {
	n := New(Config{HubURL: "ws://hub:7777/node"})
	n.Version = "v1"
	update := proto.Message{
		Version: "v2",
		URL:     "http://hub:7777/dl/node",
		SHA256:  strings.Repeat("0", 64),
	}
	off := false
	n.Config.AutoUpdate = &off
	if err := n.acceptUpdate(update); err != nil || n.pendingUpdate != nil {
		t.Fatal("disabled updater accepted update")
	}
	n.Config.AutoUpdate = nil
	if err := n.acceptUpdate(update); err != nil || n.pendingUpdate == nil {
		t.Fatal("default updater did not accept", err)
	}
	n.statuses["s"] = "running"
	if !n.updateBusyLocked() {
		t.Fatal("busy session ignored")
	}
	if err := n.tryUpdate(context.Background()); err != nil || n.updateInstalled {
		t.Fatal("busy update not deferred", err)
	}
	n.statuses["s"] = "idle"
	if n.updateBusyLocked() {
		t.Fatal("idle blocked")
	}
	n.statuses["s"] = "sleeping"
	if n.updateBusyLocked() {
		t.Fatal("sleeping blocked")
	}
	n.terms["t"] = &terminal{}
	if !n.updateBusyLocked() {
		t.Fatal("terminal ignored")
	}
	update.URL = "http://other/dl/node"
	if n.acceptUpdate(update) == nil {
		t.Fatal("foreign origin accepted")
	}
}

func TestUpdateOfferOfRunningBytesIsIgnored(t *testing.T) {
	n := New(Config{HubURL: "ws://hub:7777/node"})
	n.Version = "old-label"
	n.selfSHA = strings.Repeat("ab", 32)
	if err := n.acceptUpdate(proto.Message{
		Type:    "node_update",
		Version: "new-label",
		URL:     "http://hub:7777/dl/x",
		SHA256:  n.selfSHA,
	}); err != nil ||
		n.pendingUpdate != nil {
		t.Fatalf("same bytes must not be installed: %v %v", err, n.pendingUpdate)
	}
	if err := n.acceptUpdate(proto.Message{
		Type:    "node_update",
		Version: "new-label",
		URL:     "http://hub:7777/dl/x",
		SHA256:  strings.Repeat("cd", 32),
	}); err != nil ||
		n.pendingUpdate == nil {
		t.Fatalf("different bytes must be accepted: %v", err)
	}
}

func TestLaunchdRefreshScript(t *testing.T) {
	home := t.TempDir()
	args := []string{"/Users/a b/.local/bin/switchboard-node", "--config", "/x/it's.toml"}
	if s := launchdRefreshScript("darwin", launchdLabel, home, 501, 42, args); s != "" {
		t.Fatalf("script without a plist: %q", s)
	}
	dir := filepath.Join(home, "Library", "LaunchAgents")
	if err := os.MkdirAll(dir, 0700); err != nil {
		t.Fatal(err)
	}
	plist := filepath.Join(dir, launchdLabel+".plist")
	if err := os.WriteFile(plist, nil, 0600); err != nil {
		t.Fatal(err)
	}
	for _, c := range []struct{ goos, service string }{
		{"linux", launchdLabel},
		{"darwin", ""},
		{"darwin", "com.other"},
	} {
		if s := launchdRefreshScript(c.goos, c.service, home, 501, 42, args); s != "" {
			t.Fatalf("%s/%q: unexpected script %q", c.goos, c.service, s)
		}
	}
	s := launchdRefreshScript("darwin", launchdLabel, home, 501, 42, args)
	for _, want := range []string{
		"launchctl bootout gui/501/com.switchboard.node || kill 42\n",
		"launchctl bootstrap gui/501 '" + plist + "' && exit 0\n",
		`exec '/Users/a b/.local/bin/switchboard-node' '--config' '/x/it'\''s.toml'`,
	} {
		if !strings.Contains(s, want) {
			t.Fatalf("script missing %q:\n%s", want, s)
		}
	}
	out, err := exec.Command("sh", "-n", "-c", s).CombinedOutput()
	if err != nil {
		t.Fatalf("script does not parse: %v %s", err, out)
	}
}

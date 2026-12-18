package deploy_test

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"github.com/example/switchboard/internal/node"
)

func TestNodeInstallerWithoutService(t *testing.T) {
	home := t.TempDir()
	bin := filepath.Join(home, "fake-node")
	if err := os.WriteFile(bin, []byte("#!/bin/sh\nexit 0\n"), 0700); err != nil {
		t.Fatal(err)
	}
	commands := filepath.Join(home, "commands")
	if err := os.Mkdir(commands, 0700); err != nil {
		t.Fatal(err)
	}
	marker := filepath.Join(home, "service-called")
	for _, name := range []string{"systemctl", "launchctl", "loginctl"} {
		if err := os.WriteFile(filepath.Join(commands, name), []byte("#!/bin/sh\ntouch \"$HOME/service-called\"\nexit 99\n"), 0700); err != nil {
			t.Fatal(err)
		}
	}
	run := func(args ...string) {
		t.Helper()
		cmd := exec.Command("sh", append([]string{"install.sh", "--no-service", "--no-deps"}, args...)...)
		cmd.Env = append(os.Environ(), "HOME="+home, "PATH="+commands+":"+os.Getenv("PATH"))
		if out, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("installer: %v\n%s", err, out)
		}
		if _, err := os.Stat(marker); !os.IsNotExist(err) {
			t.Fatal("service manager invoked")
		}
	}
	run("--bin", bin, "--hub", "ws://localhost:7777/node", "--id", "test-node", "--token", "test-auth")
	conf := filepath.Join(home, ".config/switchboard/node.toml")
	c, err := node.LoadConfig(conf)
	if err != nil {
		t.Fatal(err)
	}
	if c.NodeID != "test-node" || c.HubURL != "ws://localhost:7777/node" || c.Token != "test-auth" || c.IdleTimeout != "30m" || len(c.AllowedRoots) != 1 || c.AllowedRoots[0] != home {
		t.Fatalf("wrong config: %+v", c)
	}
	info, err := os.Stat(conf)
	if err != nil || info.Mode().Perm() != 0600 {
		t.Fatalf("config permissions: %v %v", info, err)
	}
	original, err := os.ReadFile(conf)
	if err != nil {
		t.Fatal(err)
	}
	original = append(original, []byte("\n# keep this edit\n")...)
	if err := os.WriteFile(conf, original, 0600); err != nil {
		t.Fatal(err)
	}
	run("--bin", bin)
	after, err := os.ReadFile(conf)
	if err != nil || string(after) != string(original) {
		t.Fatal("existing config changed")
	}
	dest := filepath.Join(home, ".local/bin/switchboard-node")
	data, err := os.ReadFile(dest)
	if err != nil || !strings.Contains(string(data), "exit 0") {
		t.Fatal("binary not installed")
	}
	run("--uninstall")
	if _, err := os.Stat(dest); !os.IsNotExist(err) {
		t.Fatal("binary not removed")
	}
	if _, err := os.Stat(conf); err != nil {
		t.Fatal("config not kept")
	}
	run("--uninstall", "--purge")
	if _, err := os.Stat(conf); !os.IsNotExist(err) {
		t.Fatal("config not purged")
	}
}

func TestNodeInstallerDetectsAgents(t *testing.T) {
	home := t.TempDir()
	write := func(rel, data string) {
		t.Helper()
		p := filepath.Join(home, rel)
		if err := os.MkdirAll(filepath.Dir(p), 0700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(p, []byte(data), 0700); err != nil {
			t.Fatal(err)
		}
	}
	write("fake-node", "#!/bin/sh\nexit 0\n")
	write(".local/bin/claude", "#!/bin/sh\n")
	write(".bun/bin/copilot", "#!/bin/sh\n")
	write(".claude-team/.credentials.json", "{}")
	write(".claude-aff/settings.json", "{}")
	write(".claude-mac/projects/x/.keep", "")
	write(".claude-empty/other.txt", "")
	write(".claude-team.bak/.credentials.json", "{}")
	write(".claude-old.bak/settings.json", "{}")
	cmd := exec.Command("sh", "install.sh", "--no-service", "--no-deps", "--bin", filepath.Join(home, "fake-node"),
		"--hub", "ws://localhost:7777/node", "--id", "n", "--token", "t")
	cmd.Env = []string{"HOME=" + home, "PATH=/usr/bin:/bin"}
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("installer: %v\n%s", err, out)
	}
	c, err := node.LoadConfig(filepath.Join(home, ".config/switchboard/node.toml"))
	if err != nil {
		t.Fatal(err)
	}
	got := map[string]node.Profile{}
	for _, a := range c.Agents {
		got[a.Name] = a
	}
	for _, name := range []string{"claude", "claude-team", "claude-aff", "claude-mac", "copilot"} {
		if _, ok := got[name]; !ok {
			t.Errorf("agent %s missing: %+v", name, c.Agents)
		}
	}
	for _, name := range []string{"claude-empty", "claude-team.bak", "claude-old.bak"} {
		if _, ok := got[name]; ok {
			t.Errorf("agent %s should be skipped", name)
		}
	}
	if want := filepath.Join(home, ".local/bin/claude"); got["claude"].Bin != want || got["claude-team"].Bin != want {
		t.Errorf("claude bin = %q / %q, want %q", got["claude"].Bin, got["claude-team"].Bin, want)
	}
	if want := filepath.Join(home, ".bun/bin/copilot"); got["copilot"].Bin != want {
		t.Errorf("copilot bin = %q, want %q", got["copilot"].Bin, want)
	}
	if got["claude-team"].Env["CLAUDE_CONFIG_DIR"] != filepath.Join(home, ".claude-team") {
		t.Errorf("env: %+v", got["claude-team"].Env)
	}
}

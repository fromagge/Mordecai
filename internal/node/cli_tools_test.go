package node

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/example/switchboard/internal/proto"
)

func TestToolCommandRunsSwitchboardToolsWithoutMCP(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "shot.png"), pngHeader, 0600); err != nil {
		t.Fatal(err)
	}
	t.Chdir(dir)
	n := New(Config{})
	bridge, err := newPermissionBridge(func(json.RawMessage) {})
	if err != nil {
		t.Fatal(err)
	}
	defer bridge.Close()
	bridge.hub = n.sessionTools("chat", Profile{})
	run := func(args ...string) (int, string, string) {
		var out, errOut strings.Builder
		code := RunTool(args, &out, &errOut)
		return code, out.String(), errOut.String()
	}
	t.Setenv(toolSocketEnv, "")
	if code, _, e := run("list"); code != 2 || !strings.Contains(e, "SWITCHBOARD_SOCKET") {
		t.Fatalf("without socket: %d %s", code, e)
	}
	t.Setenv(toolSocketEnv, bridge.path)
	if code, out, _ := run("list"); code != 0 ||
		!strings.Contains(out, "share_media caption=string path=string") &&
			!strings.Contains(out, "share_media [caption]=string path=string") ||
		!strings.Contains(out, "remember ") {
		t.Fatalf("list: %d\n%s", code, out)
	}
	if code, _, e := run("share_media", "file=shot.png"); code != 2 ||
		!strings.Contains(e, "bad argument") {
		t.Fatalf("unknown argument: %d %s", code, e)
	}
	if code, _, e := run("slack_send_message", "text=hi"); code != 2 ||
		!strings.Contains(e, "unknown tool") {
		t.Fatalf("Slack must not be offered without a Slack login: %d %s", code, e)
	}
	if code, out, e := run("share_media", "path=shot.png", "caption=the login page"); code != 0 ||
		!strings.Contains(out, "Shared shot.png") {
		t.Fatalf("share: %d %s %s", code, out, e)
	}
	n.mu.Lock()
	frames := n.streams["session:chat"]
	n.mu.Unlock()
	if len(frames) != 1 ||
		!strings.Contains(string(frames[0].Event), `"caption":"the login page"`) {
		t.Fatalf("chat events: %+v", frames)
	}
}

func TestToolCommandArgumentTypes(t *testing.T) {
	var todo map[string]any
	for _, d := range knowledgeTools() {
		if d.(map[string]any)["name"] == "complete_todo" {
			todo = d.(map[string]any)
		}
	}
	for _, tc := range []struct {
		args []string
		want string
	}{
		{[]string{"id=3"}, `{"id":3}`},
		{[]string{"--id=3"}, `{"id":3}`},
		{[]string{`{"id":4}`}, `{"id":4}`},
	} {
		got, err := cliArgs(todo, tc.args)
		if err != nil || string(got) != tc.want {
			t.Fatalf("%v: %s %v", tc.args, got, err)
		}
	}
	if _, err := cliArgs(todo, []string{"id=three"}); err == nil {
		t.Fatal("non-number accepted for an integer")
	}
}

func TestManagedInstallsGetTheToolCommandInTheirPrompt(t *testing.T) {
	p := cliToolsPrompt("/Applications/Switch board/node")
	if !strings.Contains(p, `"/Applications/Switch board/node" tool <name>`) ||
		!strings.Contains(p, "share_media") {
		t.Fatal(p)
	}
}

func TestRunnerGivesManagedChatsTheToolCommand(t *testing.T) {
	refused := mcpRefused.Load()
	mcpRefused.Store(true)
	t.Cleanup(func() { mcpRefused.Store(refused) })
	dir := t.TempDir()
	bin := filepath.Join(dir, "claude")
	script := "#!/bin/sh\nprintf '%s\\n' \"$@\" > " + filepath.Join(
		dir,
		"args",
	) + "\necho \"$SWITCHBOARD_SOCKET\" > " + filepath.Join(
		dir,
		"env",
	) + "\nwhile IFS= read -r line; do :; done\n"
	if err := os.WriteFile(bin, []byte(script), 0700); err != nil {
		t.Fatal(err)
	}
	r, err := startRunner(
		context.Background(),
		Profile{Kind: "claude", Bin: bin},
		proto.Message{
			Cwd:              dir,
			Prompt:           "hi",
			SystemAppend:     "base",
			PermissionSocket: filepath.Join(dir, "sock"),
		},
		func(json.RawMessage) {},
		func(int, string) {},
	)
	if err != nil {
		t.Fatal(err)
	}
	defer r.Stop()
	var args, env []byte
	eventually(t, func() bool {
		args, _ = os.ReadFile(filepath.Join(dir, "args"))
		env, _ = os.ReadFile(filepath.Join(dir, "env"))
		return len(args) > 0 && len(env) > 0
	})
	if strings.TrimSpace(string(env)) != filepath.Join(dir, "sock") {
		t.Fatalf("socket env: %q", env)
	}
	if strings.Contains(string(args), "--mcp-config") ||
		!strings.Contains(string(args), "base\n\nSwitchboard tools from Bash") {
		t.Fatalf("args: %s", args)
	}
}

func eventually(t *testing.T, ok func() bool) {
	t.Helper()
	for deadline := time.Now().Add(2 * time.Second); time.Now().Before(deadline); time.Sleep(
		10 * time.Millisecond,
	) {
		if ok() {
			return
		}
	}
	t.Fatal("condition not met in time")
}

func TestManagedSettingsThatBlockMCPAreDetected(t *testing.T) {
	refused := mcpRefused.Load()
	mcpRefused.Store(false)
	mcpPaths, settingsPaths := managedMCPPaths, managedSettingsPaths
	t.Cleanup(
		func() {
			mcpRefused.Store(refused)
			managedMCPPaths, managedSettingsPaths = mcpPaths, settingsPaths
		},
	)
	dir := t.TempDir()
	settings := filepath.Join(dir, "managed-settings.json")
	managedMCPPaths, managedSettingsPaths = []string{
		filepath.Join(dir, "missing"),
	}, []string{
		settings,
	}
	for content, want := range map[string]bool{
		`{"allowManagedMcpServersOnly":true,"permissions":{}}`: true,
		`{"allowManagedMcpServersOnly":false}`:                 false,
		`not json`:                                             false,
	} {
		if err := os.WriteFile(settings, []byte(content), 0600); err != nil {
			t.Fatal(err)
		}
		if managedMCP() != want {
			t.Fatalf("%s: want %v", content, want)
		}
	}
}

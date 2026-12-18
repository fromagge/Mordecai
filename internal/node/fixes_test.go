package node

import (
	"bytes"
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/example/switchboard/internal/proto"
)

func TestProfileMemoryRootsAndTilde(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	for _, dir := range []string{".claude", ".claude-team", "outside"} {
		if err := os.Mkdir(filepath.Join(home, dir), 0700); err != nil {
			t.Fatal(err)
		}
	}
	n := New(
		Config{
			Agents: []Profile{
				{Name: "personal", Kind: "claude"},
				{
					Name: "team",
					Kind: "claude",
					Env:  map[string]string{"CLAUDE_CONFIG_DIR": "~/.claude-team"},
				},
			},
		},
	)
	ctx := context.Background()
	for _, path := range []string{"~/.claude/memory.md", "~/.claude-team/memory.md"} {
		write := proto.Raw(map[string]string{"path": path, "content": "saved"})
		if _, err := n.rpc(ctx, "fs.write", write); err != nil {
			t.Fatal(err)
		}
		result, err := n.rpc(ctx, "fs.read", proto.Raw(map[string]string{"path": path}))
		if err != nil || result.(map[string]string)["content"] != "saved" {
			t.Fatalf("read %s: %v %v", path, result, err)
		}
	}
	list := proto.Raw(map[string]string{"path": "~/.claude-team"})
	if _, err := n.rpc(ctx, "fs.list", list); err != nil {
		t.Fatal(err)
	}
	for _, path := range []string{"~/.claude.json", "~/outside/file"} {
		if _, err := n.rpc(ctx, "fs.write", proto.Raw(map[string]string{"path": path})); err == nil {
			t.Fatalf("allowed %s", path)
		}
	}
	os.Symlink(filepath.Join(home, "outside"), filepath.Join(home, ".claude-team", "escape"))
	escape := proto.Raw(map[string]string{"path": "~/.claude-team/escape/file"})
	if _, err := n.rpc(ctx, "fs.write", escape); err == nil {
		t.Fatal("allowed symlink escape")
	}
	result, err := n.rpc(ctx, "agents.memory_roots", nil)
	if err != nil ||
		string(
			proto.Raw(result),
		) != `[{"agent":"personal","config_dir":"`+home+`/.claude"},`+
			`{"agent":"team","config_dir":"`+home+`/.claude-team"}]` {
		t.Fatalf("roots: %s %v", proto.Raw(result), err)
	}
}

func TestAgentVersions(t *testing.T) {
	dir := t.TempDir()
	bin := filepath.Join(dir, "agent")
	counter := filepath.Join(dir, "calls")
	versionScript := []byte("#!/bin/sh\necho x >> \"$COUNTER\"\nprintf '%s\\n' \"$VERSION\"\n")
	if err := os.WriteFile(bin, versionScript, 0700); err != nil {
		t.Fatal(err)
	}
	n := New(
		Config{
			Agents: []Profile{
				{
					Name: "team",
					Kind: "claude",
					Bin:  bin,
					Env:  map[string]string{"VERSION": "profile 1.2", "COUNTER": counter},
				},
			},
		},
	)
	if len(n.versions) != 1 || n.versions[0].Version != "profile 1.2" {
		t.Fatalf("startup versions: %+v", n.versions)
	}
	result, err := n.rpc(context.Background(), "agents.list", nil)
	if err != nil || result.([]proto.Agent)[0].Version != "profile 1.2" {
		t.Fatalf("RPC versions: %v %v", result, err)
	}
	calls, _ := os.ReadFile(counter)
	if strings.Count(string(calls), "x") != 2 {
		t.Fatalf("expected startup and RPC probes: %s", calls)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Millisecond)
	defer cancel()
	if err := os.WriteFile(bin, []byte("#!/bin/sh\nexec sleep 10\n"), 0700); err != nil {
		t.Fatal(err)
	}
	if got := n.agentVersions(ctx)[0].Version; got != "unknown" {
		t.Fatalf("failed probe version: %q", got)
	}
}

func TestIdleReapingAndBusyTurn(t *testing.T) {
	for _, idle := range []bool{false, true} {
		t.Run(map[bool]string{true: "idle", false: "busy"}[idle], func(t *testing.T) {
			dir := t.TempDir()
			bin := filepath.Join(dir, "claude")
			script := "#!/bin/sh\nwhile IFS= read -r line; do\n"
			if idle {
				script += "echo '{\"type\":\"result\"}'\n"
			}
			script += ":\ndone\n"
			if err := os.WriteFile(bin, []byte(script), 0700); err != nil {
				t.Fatal(err)
			}
			exits := make(chan string, 1)
			r, err := startRunner(
				context.Background(),
				Profile{Kind: "claude", Bin: bin},
				proto.Message{Cwd: dir, Prompt: "turn", IdleTimeout: 40 * time.Millisecond},
				func(json.RawMessage) {},
				func(_ int, reason string) { exits <- reason },
			)
			if err != nil {
				t.Fatal(err)
			}
			defer r.Stop()
			select {
			case reason := <-exits:
				if !idle || reason != "idle" {
					t.Fatalf("unexpected exit: %q", reason)
				}
			case <-time.After(200 * time.Millisecond):
				if idle {
					t.Fatal("idle process not reaped")
				}
			}
		})
	}
	if d, err := (Config{}).idleTimeout(); err != nil || d != 30*time.Minute {
		t.Fatalf("default idle timeout: %v %v", d, err)
	}
	for _, value := range []string{"bad", "0s", "-1m"} {
		if _, err := (Config{IdleTimeout: value}).idleTimeout(); err == nil {
			t.Fatalf("accepted %s", value)
		}
	}
}

// A chat with background tasks running is not reaped when idle, until the
// last one ends (then a full timeout runs) or the background cap is reached.
func TestIdleReapingWaitsForBackgroundTasks(t *testing.T) {
	started := `{"type":"system","subtype":"task_started","task_id":"b1",` +
		`"is_backgrounded":true,"task_type":"local_bash"}`
	listed := `{"type":"system","subtype":"background_tasks_changed",` +
		`"tasks":[{"task_id":"b1"},{"task_id":"a2"}]}`
	ended := `{"type":"system","subtype":"task_notification","task_id":"b1",` +
		`"status":"completed"}`
	emptied := `{"type":"system","subtype":"background_tasks_changed","tasks":[]}`
	result := `{"type":"result"}`
	cases := []struct {
		name  string
		lines []string
		cap   time.Duration
		// end is sent after the first idle check; zero means never.
		end    string
		reaped bool
	}{
		{"running", []string{started, result}, time.Hour, "", false},
		{"listed", []string{listed, result}, time.Hour, "", false},
		{"ended", []string{started, result}, time.Hour, ended, true},
		{"emptied", []string{listed, result}, time.Hour, emptied, true},
		{"capped", []string{started, result}, 120 * time.Millisecond, "", true},
		{"foreground", []string{
			`{"type":"system","subtype":"task_started","task_id":"f1"}`, result,
		}, time.Hour, "", true},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			dir := t.TempDir()
			bin := filepath.Join(dir, "claude")
			// The first message starts a turn; a second one ("end") prints
			// the task's end line without a result, as the CLI does.
			script := "#!/bin/sh\nread -r line\n"
			for _, l := range c.lines {
				script += "echo '" + l + "'\n"
			}
			script += "read -r line\necho '" + c.end + "'\nwhile read -r line; do :; done\n"
			if err := os.WriteFile(bin, []byte(script), 0700); err != nil {
				t.Fatal(err)
			}
			exits := make(chan string, 1)
			r, err := startRunner(
				context.Background(),
				Profile{Kind: "claude", Bin: bin},
				proto.Message{
					Cwd:           dir,
					Prompt:        "turn",
					IdleTimeout:   40 * time.Millisecond,
					BackgroundCap: c.cap,
				},
				func(json.RawMessage) {},
				func(_ int, reason string) { exits <- reason },
			)
			if err != nil {
				t.Fatal(err)
			}
			defer r.Stop()
			wait := 300 * time.Millisecond
			if c.end != "" {
				select {
				case reason := <-exits:
					t.Fatalf("reaped with a task running: %q", reason)
				case <-time.After(150 * time.Millisecond):
				}
				pr := r.(*processRunner)
				pr.mu.Lock()
				// Write straight to stdin: Input would start a new turn.
				pr.stdin.Write([]byte("{}\n"))
				pr.mu.Unlock()
			}
			select {
			case reason := <-exits:
				if !c.reaped || reason != "idle" {
					t.Fatalf("unexpected exit: %q", reason)
				}
			case <-time.After(wait):
				if c.reaped {
					t.Fatal("idle process not reaped")
				}
			}
		})
	}
	if d, err := (Config{}).backgroundCap(); err != nil || d != 6*time.Hour {
		t.Fatalf("default background cap: %v %v", d, err)
	}
	if _, err := (Config{BackgroundCap: "0s"}).backgroundCap(); err == nil {
		t.Fatal("accepted 0s background cap")
	}
}

func TestPermissionMCP(t *testing.T) {
	events := make(chan proto.Message, 10)
	bridge, err := newPermissionBridge(func(raw json.RawMessage) {
		var event proto.Message
		json.Unmarshal(raw, &event)
		events <- event
	})
	if err != nil {
		t.Fatal(err)
	}
	defer bridge.Close()
	input := `{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26"}}
{"jsonrpc":"2.0","method":"notifications/initialized"}
{"jsonrpc":"2.0","id":2,"method":"tools/list"}
{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"approve",` +
		`"arguments":{"tool_name":"Bash","input":{"command":"pwd"},"tool_use_id":"tool-1"}}}
`
	var out bytes.Buffer
	done := make(chan error, 1)
	go func() { done <- ServePermissionMCP(strings.NewReader(input), &out, bridge.path) }()
	var request proto.Message
	select {
	case request = <-events:
	case <-time.After(time.Second):
		t.Fatal("missing permission request")
	}
	if request.Type != "permission_request" || request.RequestID == "" {
		t.Fatalf("request: %+v", request)
	}
	allowAlways := proto.Message{RequestID: request.RequestID, Behavior: "allow", Always: true}
	if err := bridge.Answer(allowAlways); err != nil {
		t.Fatal(err)
	}
	if err := <-done; err != nil {
		t.Fatal(err)
	}
	lines := strings.Split(strings.TrimSpace(out.String()), "\n")
	if len(lines) != 3 || !strings.Contains(lines[0], `"protocolVersion":"2025-03-26"`) ||
		!strings.Contains(lines[1], `"name":"approve"`) {
		t.Fatalf("MCP responses: %s", out.String())
	}
	var response struct {
		Result struct {
			Content []struct {
				Text string `json:"text"`
			} `json:"content"`
		} `json:"result"`
	}
	if err := json.Unmarshal([]byte(lines[2]), &response); err != nil {
		t.Fatal(err)
	}
	var decision permissionDecision
	json.Unmarshal([]byte(response.Result.Content[0].Text), &decision)
	if decision.Behavior != "allow" || string(decision.UpdatedInput) != `{"command":"pwd"}` {
		t.Fatalf("decision: %+v", decision)
	}
	allowAgain := proto.Message{RequestID: request.RequestID, Behavior: "allow"}
	if err := bridge.Answer(allowAgain); err == nil {
		t.Fatal("duplicate permission answer accepted")
	}
	result := make(chan permissionDecision, 1)
	go func() {
		result <- forwardPermission(bridge.path, permissionRequest{
			ToolName: "Bash",
			Input:    proto.Raw(map[string]string{"command": "pwd"}),
		})
	}()
	select {
	case decision = <-result:
		if decision.Behavior != "allow" {
			t.Fatal(decision)
		}
	case <-time.After(time.Second):
		t.Fatal("remembered approval blocked")
	}
	for len(events) > 0 {
		<-events
	}
	go func() {
		result <- forwardPermission(bridge.path, permissionRequest{
			ToolName: "Bash",
			Input:    proto.Raw(map[string]string{"command": "ls"}),
		})
	}()
	select {
	case request = <-events:
	case <-time.After(time.Second):
		t.Fatal("missing second request")
	}
	deny := proto.Message{RequestID: request.RequestID, Behavior: "deny", Message: "no"}
	if err := bridge.Answer(deny); err != nil {
		t.Fatal(err)
	}
	if decision = <-result; decision.Behavior != "deny" || decision.Message != "no" {
		t.Fatalf("deny: %+v", decision)
	}
	bridge.Close()
	if decision := forwardPermission(bridge.path, permissionRequest{}); decision.Behavior != "deny" {
		t.Fatal("unavailable handler did not deny")
	}
}

func TestPermissionMCPInvalidRequests(t *testing.T) {
	var out bytes.Buffer
	input := "bad\n" + `{"jsonrpc":"2.0","id":1,"method":"unknown"}` + "\n" +
		`{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"bad"}}`
	if err := ServePermissionMCP(strings.NewReader(input), &out, "missing"); err != nil {
		t.Fatal(err)
	}
	for _, code := range []string{"-32700", "-32601", "-32602"} {
		if !strings.Contains(out.String(), code) {
			t.Fatalf("missing %s: %s", code, out.String())
		}
	}
}

func TestPermissionModes(t *testing.T) {
	for _, mode := range []string{"", "default", "acceptEdits", "plan", "bypassPermissions"} {
		t.Run("mode="+mode, func(t *testing.T) {
			dir := t.TempDir()
			bin, argsFile := filepath.Join(dir, "claude"), filepath.Join(dir, "args")
			script := `#!/bin/sh
if [ "$1" = "--version" ]; then echo fake; exit; fi
printf '%s\n' "$@" > "$ARGS_FILE.tmp"
mv "$ARGS_FILE.tmp" "$ARGS_FILE"
while IFS= read -r line; do echo '{"type":"result"}'; done
`
			if err := os.WriteFile(bin, []byte(script), 0700); err != nil {
				t.Fatal(err)
			}
			n := New(
				Config{
					AllowedRoots: []string{dir},
					Agents: []Profile{
						{
							Name: "claude",
							Kind: "claude",
							Bin:  bin,
							Env:  map[string]string{"ARGS_FILE": argsFile},
						},
					},
				},
			)
			_, err := n.handle(
				context.Background(),
				proto.Message{
					Type:           "session.start",
					SessionID:      "s",
					Agent:          "claude",
					Cwd:            dir,
					Prompt:         "hi",
					PermissionMode: mode,
				},
			)
			if err != nil {
				t.Fatal(err)
			}
			defer n.handle(
				context.Background(),
				proto.Message{Type: "session.stop", SessionID: "s"},
			)
			deadline := time.Now().Add(5 * time.Second)
			var args []byte
			for time.Now().Before(deadline) {
				args, _ = os.ReadFile(argsFile)
				if len(args) > 0 {
					break
				}
				time.Sleep(time.Millisecond)
			}
			if len(args) == 0 {
				t.Fatal("fake CLI did not publish argv")
			}
			if !bytes.Contains(args, []byte("--permission-prompt-tool\nstdio")) ||
				bytes.Contains(args, []byte("mcp__switchboard__approve")) {
				t.Fatalf("mode %q args: %s", mode, args)
			}
			for _, tool := range knowledgeTools() {
				name := "mcp__switchboard__" + tool.(map[string]any)["name"].(string)
				if !bytes.Contains(args, []byte(name)) {
					t.Fatalf("missing allowed context tool %s: %s", name, args)
				}
			}
			lines := strings.Split(string(args), "\n")
			for i, line := range lines {
				if line == "--allowedTools" && i+1 < len(lines) &&
					strings.Contains(lines[i+1], "mcp__switchboard__approve") {
					t.Fatal("approve must not be pre-authorized")
				}
			}
			if !bytes.Contains(args, []byte("--allowedTools\nmcp__switchboard__")) {
				t.Fatalf("missing allowedTools: %s", args)
			}
			if !bytes.Contains(args, []byte("--mcp-config")) {
				t.Fatalf("mode %q MCP config: %s", mode, args)
			}
		})
	}
}

func TestPermissionBridgeCloseResolvesPending(t *testing.T) {
	events := make(chan proto.Message, 4)
	bridge, err := newPermissionBridge(func(raw json.RawMessage) {
		var event proto.Message
		json.Unmarshal(raw, &event)
		events <- event
	})
	if err != nil {
		t.Fatal(err)
	}
	defer bridge.Close()
	result := make(chan permissionDecision, 1)
	go func() {
		result <- forwardPermission(bridge.path, permissionRequest{
			ToolName: "Bash",
			Input:    proto.Raw(map[string]string{"command": "pwd"}),
		})
	}()
	select {
	case <-events:
	case <-time.After(time.Second):
		t.Fatal("missing permission request")
	}
	bridge.Close()
	select {
	case decision := <-result:
		if decision.Behavior != "deny" {
			t.Fatal(decision)
		}
	case <-time.After(time.Second):
		t.Fatal("permission call leaked after session closed")
	}
	select {
	case event := <-events:
		if event.Type != "permission_response" || event.Behavior != "deny" {
			t.Fatal(event)
		}
	case <-time.After(time.Second):
		t.Fatal("missing cancellation response event")
	}
	if _, err := os.Stat(bridge.path); !os.IsNotExist(err) {
		t.Fatalf("socket remains: %v", err)
	}
}

func TestManagedMCPRefusalRelaunches(t *testing.T) {
	defer mcpRefused.Store(false)
	dir := t.TempDir()
	bin := filepath.Join(dir, "claude")
	script := "#!/bin/sh\ncase \"$*\" in *--mcp-config*) " +
		"echo 'You cannot dynamically configure MCP servers when an enterprise MCP config is present'" +
		" >&2; exit 1;; esac\nread -r line\necho '{\"type\":\"result\"}'\n"
	if err := os.WriteFile(bin, []byte(script), 0700); err != nil {
		t.Fatal(err)
	}
	var mu sync.Mutex
	var events []string
	exits := make(chan int, 1)
	_, err := startRunner(
		context.Background(),
		Profile{Kind: "claude", Bin: bin},
		proto.Message{Cwd: dir, Prompt: "hi", PermissionSocket: filepath.Join(dir, "sock")},
		func(e json.RawMessage) { mu.Lock(); events = append(events, string(e)); mu.Unlock() },
		func(code int, _ string) { exits <- code },
	)
	if err != nil {
		t.Fatal(err)
	}
	select {
	case code := <-exits:
		if code != 0 {
			t.Fatalf("exit %d", code)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("no exit")
	}
	mu.Lock()
	defer mu.Unlock()
	if !strings.Contains(strings.Join(events, "\n"), `"result"`) ||
		strings.Contains(strings.Join(events, "\n"), "enterprise MCP") {
		t.Fatalf("events: %v", events)
	}
}

func TestManagedInstallApprovesOverStdio(t *testing.T) {
	defer mcpRefused.Store(false)
	mcpRefused.Store(true)
	dir := t.TempDir()
	bin := filepath.Join(dir, "claude")
	got := filepath.Join(dir, "response")
	script := "#!/bin/sh\ncase \"$*\" in *'--permission-prompt-tool stdio'*) ;; " +
		"*) echo 'missing stdio prompt tool' >&2; exit 1;; esac\nread -r line\n" +
		`echo '{"type":"control_request","request_id":"r1","request":{"subtype":"can_use_tool",` +
		`"tool_name":"Write","input":{"file_path":"/x"},"tool_use_id":"t1"}}'` + "\n" +
		"read -r answer\nprintf '%s' \"$answer\" > " + got + "\necho '{\"type\":\"result\"}'\n"
	if err := os.WriteFile(bin, []byte(script), 0700); err != nil {
		t.Fatal(err)
	}
	requests := make(chan string, 1)
	bridge, err := newPermissionBridge(func(e json.RawMessage) {
		var event struct {
			Type      string `json:"type"`
			RequestID string `json:"request_id"`
		}
		json.Unmarshal(e, &event)
		if event.Type == "permission_request" {
			requests <- event.RequestID
		}
	})
	if err != nil {
		t.Fatal(err)
	}
	defer bridge.Close()
	var mu sync.Mutex
	var events []string
	exits := make(chan int, 1)
	if _, err = startRunner(
		context.Background(),
		Profile{Kind: "claude", Bin: bin},
		proto.Message{Cwd: dir, Prompt: "hi", PermissionSocket: bridge.path},
		func(e json.RawMessage) { mu.Lock(); events = append(events, string(e)); mu.Unlock() },
		func(code int, _ string) { exits <- code },
	); err != nil {
		t.Fatal(err)
	}
	select {
	case id := <-requests:
		if err := bridge.Answer(proto.Message{RequestID: id, Behavior: "allow"}); err != nil {
			t.Fatal(err)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("no permission request reached the bridge")
	}
	select {
	case code := <-exits:
		if code != 0 {
			t.Fatalf("exit %d", code)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("no exit")
	}
	var answer struct {
		Type     string `json:"type"`
		Response struct {
			Subtype   string             `json:"subtype"`
			RequestID string             `json:"request_id"`
			Response  permissionDecision `json:"response"`
		} `json:"response"`
	}
	raw, _ := os.ReadFile(got)
	if json.Unmarshal(raw, &answer) != nil || answer.Type != "control_response" ||
		answer.Response.RequestID != "r1" ||
		answer.Response.Subtype != "success" ||
		answer.Response.Response.Behavior != "allow" ||
		!strings.Contains(string(answer.Response.Response.UpdatedInput), "/x") {
		t.Fatalf("control response: %s", raw)
	}
	mu.Lock()
	defer mu.Unlock()
	if strings.Contains(strings.Join(events, "\n"), "control_request") {
		t.Fatalf("control request leaked into chat events: %v", events)
	}
}

func TestResolveCreatesNestedInsideRoot(t *testing.T) {
	root := t.TempDir()
	got, err := Resolve(filepath.Join(root, "skills", "new", "SKILL.md"), []string{root}, true)
	if err != nil || !strings.HasSuffix(got, filepath.Join("skills", "new", "SKILL.md")) {
		t.Fatalf("nested create: %q %v", got, err)
	}
	if _, err := Resolve(filepath.Join(root, "..", "escape", "x"), []string{root}, true); err == nil {
		t.Fatal("escape allowed")
	}
	other := t.TempDir()
	if err := os.Symlink(other, filepath.Join(root, "link")); err != nil {
		t.Fatal(err)
	}
	if _, err := Resolve(filepath.Join(root, "link", "a", "b"), []string{root}, true); err == nil {
		t.Fatal("symlinked parent escape allowed")
	}
}

package node

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"os/exec"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"time"

	"github.com/example/switchboard/internal/proto"
)

type Runner interface {
	Input(string, ...proto.Image) error
	Interrupt() error
	Stop() error
}
type processRunner struct {
	done    chan struct{}
	mu      sync.Mutex
	cmd     *exec.Cmd
	stdin   io.WriteCloser
	profile Profile
	start   proto.Message
	emit    func(json.RawMessage)
	exit    func(int, string)
	copilot bool
	codex   bool
	cleanup func()
	idleAt  time.Time
	reason  string
	closed  bool
	withMCP bool
	retry   bool
	// stdioPerm: approvals arrive as can_use_tool control requests on stdout.
	stdioPerm bool
	// Stall watchdog: when the CLI last printed anything, the tools it has
	// started but not finished, and whether the user was told it went quiet.
	lastOut time.Time
	tools   map[string]string
	stalled bool
	limits  stallLimits
	// Loop guard: the last tool call, how many times in a row it was made,
	// consecutive tool errors, and which steps this turn has taken.
	lastCall string
	sameRun  int
	errRun   int
	steered  bool
	stopped  bool
	// signIn: the CLI reported its own login expired; the chat was told once.
	signIn bool
	// bgTasks: background tasks (shells, agents) the CLI reports as running.
	// An idle chat is not reaped while any run, up to start.BackgroundCap.
	bgTasks map[string]bool
}

// A turn that repeats one tool call, or keeps getting tool errors, is told to
// change approach at the first limit and interrupted at the second.
var (
	loopSameSteer = 8
	loopSameStop  = 16
	loopErrSteer  = 6
	loopErrStop   = 12
	// loopInterrupt is a seam for tests.
	loopInterrupt = func(pid int) error { return syscall.Kill(-pid, syscall.SIGINT) }
	// Polling tools repeat legitimately; the guard ignores them.
	loopIgnored = map[string]bool{
		"BashOutput": true, "TaskOutput": true, "KillShell": true,
		"Monitor": true, "ScheduleWakeup": true, "TodoWrite": true,
	}
)

type stallLimits struct{ notice, toolNotice, kill, tick time.Duration }

// A turn that prints nothing for this long is reported to the user, with the
// tool it is waiting on. Silence with no tool running means the model's
// response itself hung (no permission or command can be holding it), so the
// process is stopped after stallKill and the next message resumes the chat.
var (
	stallNotice     = 3 * time.Minute
	stallToolNotice = 5 * time.Minute
	stallKill       = 10 * time.Minute
	stallTick       = 15 * time.Second
)

func startRunner(
	ctx context.Context,
	p Profile,
	m proto.Message,
	emit func(json.RawMessage),
	exit func(int, string),
) (Runner, error) {
	r := &processRunner{
		done:    make(chan struct{}),
		profile: p,
		start:   m,
		emit:    emit,
		exit:    exit,
		copilot: p.Kind == "copilot" || p.Kind == "codex",
		codex:   p.Kind == "codex",
	}
	if err := r.launch(ctx, m.Prompt); err != nil {
		return nil, err
	}
	return r, nil
}
func (r *processRunner) launch(ctx context.Context, prompt string) error {
	if r.codex {
		return r.launchCodex(ctx, prompt)
	}
	if r.copilot {
		return r.launchCopilot(ctx, prompt)
	}
	args := []string{
		"-p",
		"--input-format",
		"stream-json",
		"--output-format",
		"stream-json",
		"--verbose",
	}
	systemAppend := r.start.SystemAppend
	if r.start.PermissionSocket != "" && managedMCP() {
		if exe, err := os.Executable(); err == nil {
			systemAppend += cliToolsPrompt(exe)
		}
	}
	for _, v := range [][2]string{
		{"--resume", r.start.ResumeID},
		{"--model", r.start.Model},
		{"--permission-mode", r.start.PermissionMode},
		{"--append-system-prompt", systemAppend},
	} {
		if v[1] != "" {
			args = append(args, v[0], v[1])
		}
	}
	if r.start.AttachDir != "" {
		args = append(args, "--add-dir", r.start.AttachDir)
	}
	if rules := skillDenyRules(r.start.DisallowedSkills); len(rules) > 0 {
		args = append(args, "--disallowedTools", strings.Join(rules, ","))
	}
	if r.start.PermissionSocket != "" && !managedMCP() {
		exe, err := os.Executable()
		if err != nil {
			return err
		}
		config := map[string]any{"mcpServers": map[string]any{"switchboard": map[string]any{
			"command": exe, "args": []string{"mcp-permission", "--socket", r.start.PermissionSocket},
		}}}
		args = append(args, "--mcp-config", string(proto.Raw(config)))
		r.withMCP = true
		allowed := []string{}
		for _, tool := range knowledgeTools() {
			allowed = append(allowed, "mcp__switchboard__"+tool.(map[string]any)["name"].(string))
		}
		for _, tool := range slackReadTools() {
			allowed = append(allowed, "mcp__switchboard__"+tool)
		}
		allowed = append(allowed, "mcp__switchboard__share_media")
		if r.profile.Powers {
			for _, tool := range webTools() {
				allowed = append(
					allowed,
					"mcp__switchboard__"+tool.(map[string]any)["name"].(string),
				)
			}
		}
		args = append(args, "--allowedTools", strings.Join(allowed, ","))
	}
	// Approvals always go over stdio: enterprise policy can drop the MCP server
	// silently, which would leave an MCP prompt tool missing and deny everything.
	// Every mode gets it: policy can also refuse bypassPermissions and fall back
	// to default, and a bypassing CLI simply never asks.
	if r.start.PermissionSocket != "" {
		args = append(args, "--permission-prompt-tool", "stdio")
		r.stdioPerm = true
	}
	if err := r.run(ctx, args, nil); err != nil {
		return err
	}
	r.mu.Lock()
	err := r.write(prompt, r.start.ContextNotes, r.start.Images...)
	r.mu.Unlock()
	if err != nil {
		r.Stop()
	}
	return err
}

var mcpRefused atomic.Bool

var (
	managedMCPPaths = []string{
		"/Library/Application Support/ClaudeCode/managed-mcp.json",
		"/etc/claude-code/managed-mcp.json",
	}
	managedSettingsPaths = []string{
		"/Library/Application Support/ClaudeCode/managed-settings.json",
		"/etc/claude-code/managed-settings.json",
	}
)

// Managed (enterprise) installs refuse --mcp-config (a managed MCP list, or
// allowManagedMcpServersOnly in managed settings), so those chats get
// Switchboard's tools as a Bash command instead (cli_tools.go).
func managedMCP() bool {
	if mcpRefused.Load() {
		return true
	}
	for _, path := range managedMCPPaths {
		if _, err := os.Stat(path); err == nil {
			return true
		}
	}
	for _, path := range managedSettingsPaths {
		var settings struct {
			Only bool `json:"allowManagedMcpServersOnly"`
		}
		if b, err := os.ReadFile(path); err == nil && json.Unmarshal(b, &settings) == nil &&
			settings.Only {
			return true
		}
	}
	return false
}

func (r *processRunner) launchCopilot(ctx context.Context, prompt string) error {
	sessionID := r.start.ResumeID
	if sessionID == "" {
		sessionID = newUUID()
	}
	attachments, cleanup, err := writeAttachments(r.start.Images)
	if err != nil {
		return err
	}
	mcp := ""
	if r.start.PermissionSocket != "" {
		exe, err := os.Executable()
		if err != nil {
			cleanup()
			return err
		}
		mcp = string(
			proto.Raw(map[string]any{"mcpServers": map[string]any{"switchboard": map[string]any{
				"type":    "stdio",
				"command": exe,
				"args":    []string{"mcp-permission", "--socket", r.start.PermissionSocket},
				"tools":   []string{"*"},
			}}}),
		)
	}
	r.cleanup = cleanup
	args := copilotArgs(
		r.profile,
		r.start,
		sessionID,
		copilotPrompt(r.start, prompt),
		attachments,
		mcp,
	)
	if len(r.start.ContextNotes) > 0 {
		r.emit(
			proto.Raw(map[string]any{"type": "switchboard_context", "notes": r.start.ContextNotes}),
		)
	}
	content := []any{}
	for _, img := range r.start.Images {
		content = append(
			content,
			map[string]any{
				"type": "image",
				"source": map[string]string{
					"type":       "base64",
					"media_type": img.MediaType,
					"data":       img.DataB64,
				},
			},
		)
	}
	content = append(content, map[string]string{"type": "text", "text": prompt})
	r.emit(
		proto.Raw(
			map[string]any{
				"type":    "user",
				"message": map[string]any{"role": "user", "content": content},
			},
		),
	)
	t := &copilotTranslator{
		sessionID: sessionID,
		cwd:       r.start.Cwd,
		model:     r.start.Model,
		started:   time.Now(),
	}
	return r.run(ctx, args, t)
}

type translator interface {
	translate(line []byte) []json.RawMessage
}

func (r *processRunner) run(ctx context.Context, args []string, t translator) error {
	cmd := exec.CommandContext(ctx, r.profile.Bin, args...)
	cmd.Dir = r.start.Cwd
	cmd.Env = r.profile.environ()
	if r.start.PermissionSocket != "" {
		// The `tool` command (cli_tools.go) reaches this chat's bridge through it.
		cmd.Env = append(cmd.Env, toolSocketEnv+"="+r.start.PermissionSocket)
	}
	release := markProcess(cmd)
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	cmd.Cancel = func() error { return syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL) }
	in, err := cmd.StdinPipe()
	if err != nil {
		release()
		return err
	}
	out, err := cmd.StdoutPipe()
	if err != nil {
		in.Close()
		release()
		return err
	}
	stderr, err := cmd.StderrPipe()
	if err != nil {
		in.Close()
		release()
		return err
	}
	if err = cmd.Start(); err != nil {
		in.Close()
		if r.cleanup != nil {
			r.cleanup()
		}
		release()
		return err
	}
	reapStarted(cmd)
	if len(r.start.Injected) > 0 {
		r.emit(r.start.Injected)
		r.start.Injected = nil
	}
	r.mu.Lock()
	r.cmd = cmd
	r.stdin = in
	r.mu.Unlock()
	var wg sync.WaitGroup
	wg.Add(2)
	scan := func(rd io.Reader, kind string) {
		defer wg.Done()
		s := bufio.NewScanner(rd)
		s.Buffer(make([]byte, 4096), proto.MaxFrameSize)
		for s.Scan() {
			line := append([]byte(nil), s.Bytes()...)
			r.heard(line)
			if r.needsSignIn(kind, line) {
				continue
			}
			if kind == "stderr" && r.withMCP &&
				strings.Contains(string(line), "enterprise MCP config") {
				mcpRefused.Store(true)
				r.mu.Lock()
				r.retry = true
				r.mu.Unlock()
				continue
			}
			if kind == "stdout" && t != nil {
				for _, event := range t.translate(line) {
					r.emit(event)
				}
				continue
			}
			if kind == "stdout" && !r.copilot && json.Valid(line) {
				var event struct {
					Type string `json:"type"`
				}
				json.Unmarshal(line, &event)
				if event.Type == "control_request" && r.stdioPerm {
					go r.controlRequest(line)
					continue
				}
				if event.Type == "result" {
					r.mu.Lock()
					r.idleAt = time.Now()
					r.mu.Unlock()
				}
				r.emit(line)
			} else {
				eventKind := kind
				if eventKind == "stdout" {
					eventKind = "text"
				}
				r.emit(proto.Raw(map[string]any{"type": eventKind, "text": string(line)}))
			}
		}
		if err := s.Err(); err != nil {
			r.emit(proto.Raw(map[string]any{"type": "stderr", "text": err.Error()}))
		}
	}
	go scan(out, "stdout")
	go scan(stderr, "stderr")
	go func() {
		wg.Wait()
		err := cmd.Wait()
		release()
		in.Close()
		code := 0
		msg := ""
		if err != nil {
			code = cmd.ProcessState.ExitCode()
			msg = err.Error()
		}
		if r.cleanup != nil {
			r.cleanup()
		}
		r.mu.Lock()
		retry := r.retry
		r.retry, r.withMCP = false, false
		r.mu.Unlock()
		if retry && r.launch(ctx, r.start.Prompt) == nil {
			return
		}
		r.mu.Lock()
		r.closed = true
		if r.copilot && code == 0 && r.reason == "" {
			r.reason = "idle"
		}
		if r.reason != "" {
			msg = r.reason
		}
		r.mu.Unlock()
		r.exit(code, msg)
		close(r.done)
	}()
	if !r.copilot && r.start.IdleTimeout > 0 {
		go r.reapIdle()
	}
	// Once per runner: a relaunch without --mcp-config reuses the watcher.
	if !r.copilot && r.limits.tick == 0 {
		r.limits = stallLimits{stallNotice, stallToolNotice, stallKill, stallTick}
		go r.watchStall()
	}
	return nil
}

// heard records CLI output for the stall watchdog: any line proves the turn is
// alive, and tool_use / tool_result lines track which tools are in flight.
func (r *processRunner) heard(line []byte) {
	var event struct {
		Type    string `json:"type"`
		Message struct {
			Content []struct {
				Type      string          `json:"type"`
				ID        string          `json:"id"`
				Name      string          `json:"name"`
				Input     json.RawMessage `json:"input"`
				ToolUseID string          `json:"tool_use_id"`
				IsError   bool            `json:"is_error"`
			} `json:"content"`
		} `json:"message"`
	}
	if r.copilot ||
		(!strings.Contains(string(line), `"tool_use"`) &&
			!strings.Contains(string(line), `"tool_result"`)) ||
		json.Unmarshal(line, &event) != nil {
		event.Message.Content = nil
	}
	tasks, replace := backgroundTasks(r.copilot, line)
	r.mu.Lock()
	defer r.mu.Unlock()
	r.lastOut = time.Now()
	r.trackBackground(tasks, replace)
	if r.tools == nil {
		r.tools = map[string]string{}
	}
	for _, c := range event.Message.Content {
		switch {
		case c.Type == "tool_use" && event.Type == "assistant" && c.ID != "":
			r.tools[c.ID] = toolLabel(c.Name, c.Input)
			if !loopIgnored[c.Name] {
				call := c.Name + "\x00" + string(c.Input)
				if call == r.lastCall {
					r.sameRun++
				} else {
					r.lastCall, r.sameRun = call, 1
				}
			}
		case c.Type == "tool_result":
			delete(r.tools, c.ToolUseID)
			if c.IsError {
				r.errRun++
			} else {
				r.errRun = 0
			}
		}
	}
	r.guardLoop()
	if event.Type == "result" {
		clear(r.tools)
	}
	if r.stalled {
		r.stalled = false
		r.emit(proto.Raw(map[string]any{"type": "stalled", "resolved": true}))
	}
}

// guardLoop steers, then stops, a turn stuck repeating itself. Caller holds
// r.mu.
func (r *processRunner) guardLoop() {
	tool, _, _ := strings.Cut(r.lastCall, "\x00")
	sameReason := fmt.Sprintf("you have made the same %s call %d times in a row", tool, r.sameRun)
	errReason := fmt.Sprintf("%d tool errors in a row", r.errRun)
	if r.steered && !r.stopped && (r.sameRun >= loopSameStop || r.errRun >= loopErrStop) {
		reason := errReason
		if r.sameRun >= loopSameStop {
			reason = sameReason
		}
		r.stopped = true
		r.emit(proto.Raw(map[string]any{"type": "loop", "level": "stopped", "reason": reason}))
		if r.cmd != nil && r.cmd.Process != nil {
			loopInterrupt(r.cmd.Process.Pid)
		}
		return
	}
	reason := ""
	switch {
	case r.sameRun >= loopSameSteer:
		reason = sameReason
	case r.errRun >= loopErrSteer:
		reason = errReason
	}
	if reason == "" || r.steered {
		return
	}
	r.steered = true
	r.emit(proto.Raw(map[string]any{"type": "loop", "level": "steer", "reason": reason}))
	r.write(
		"[Switchboard] Loop guard: "+reason+". Stop repeating it: change approach, "+
			"or stop and ask the user.",
		nil,
	)
}

// backgroundTasks reads the CLI's background task events. replace means tasks
// is the full running list; otherwise each entry is true for a task that
// started and false for one that ended. Other lines yield nil.
func backgroundTasks(copilot bool, line []byte) (tasks map[string]bool, replace bool) {
	if copilot || !strings.Contains(string(line), `"system"`) ||
		!strings.Contains(string(line), "task") {
		return nil, false
	}
	var event struct {
		Type         string `json:"type"`
		Subtype      string `json:"subtype"`
		TaskID       string `json:"task_id"`
		Backgrounded bool   `json:"is_backgrounded"`
		Patch        struct {
			Status string `json:"status"`
		} `json:"patch"`
		Tasks []struct {
			TaskID string `json:"task_id"`
		} `json:"tasks"`
	}
	if json.Unmarshal(line, &event) != nil || event.Type != "system" {
		return nil, false
	}
	switch event.Subtype {
	case "background_tasks_changed":
		tasks = map[string]bool{}
		for _, task := range event.Tasks {
			if task.TaskID != "" {
				tasks[task.TaskID] = true
			}
		}
		return tasks, true
	case "task_started":
		if event.Backgrounded && event.TaskID != "" {
			return map[string]bool{event.TaskID: true}, false
		}
	case "task_notification":
		if event.TaskID != "" {
			return map[string]bool{event.TaskID: false}, false
		}
	case "task_updated":
		switch event.Patch.Status {
		case "completed", "failed", "killed", "stopped", "cancelled":
			if event.TaskID != "" {
				return map[string]bool{event.TaskID: false}, false
			}
		}
	}
	return nil, false
}

// trackBackground applies backgroundTasks output. When the last task ends
// between turns, the idle clock restarts so the chat gets a full timeout.
// Callers hold r.mu.
func (r *processRunner) trackBackground(tasks map[string]bool, replace bool) {
	if tasks == nil {
		return
	}
	before := len(r.bgTasks)
	if replace || r.bgTasks == nil {
		r.bgTasks = map[string]bool{}
	}
	for id, running := range tasks {
		if running {
			r.bgTasks[id] = true
		} else {
			delete(r.bgTasks, id)
		}
	}
	if before > 0 && len(r.bgTasks) == 0 && !r.idleAt.IsZero() {
		r.idleAt = time.Now()
	}
}

// toolLabel names a tool call for a person: the tool and its command, path or
// description, whichever it has.
func toolLabel(name string, input json.RawMessage) string {
	var in map[string]any
	json.Unmarshal(input, &in)
	for _, key := range []string{
		"command",
		"description",
		"file_path",
		"pattern",
		"url",
		"query",
		"prompt",
	} {
		if v, ok := in[key].(string); ok && strings.TrimSpace(v) != "" {
			v = strings.Join(strings.Fields(v), " ")
			if len(v) > 160 {
				v = v[:157] + "…"
			}
			return name + ": " + v
		}
	}
	return name
}

// watchStall tells the user when a turn goes quiet and stops one whose model
// response has hung. See stallNotice.
func (r *processRunner) watchStall() {
	ticker := time.NewTicker(r.limits.tick)
	defer ticker.Stop()
	for range ticker.C {
		r.mu.Lock()
		if r.closed {
			r.mu.Unlock()
			return
		}
		// idleAt is set between turns; lastOut is zero until the CLI speaks
		// (write resets it, so a turn's clock starts at the user's message).
		if !r.idleAt.IsZero() || r.lastOut.IsZero() {
			r.mu.Unlock()
			continue
		}
		silent := time.Since(r.lastOut)
		waiting := []string{}
		for _, label := range r.tools {
			waiting = append(waiting, label)
		}
		slices.Sort(waiting)
		if len(waiting) == 0 && silent > r.limits.kill {
			r.reason = fmt.Sprintf(
				"stalled: no output from the agent for %s with no tool running; "+
					"send a message to resume the chat",
				silent.Round(time.Minute),
			)
			syscall.Kill(-r.cmd.Process.Pid, syscall.SIGKILL)
			r.mu.Unlock()
			return
		}
		threshold := r.limits.notice
		if len(waiting) > 0 {
			threshold = r.limits.toolNotice
		}
		if !r.stalled && silent > threshold {
			r.stalled = true
			host, _ := os.Hostname()
			r.emit(
				proto.Raw(
					map[string]any{
						"type":       "stalled",
						"seconds":    int(silent.Seconds()),
						"waiting_on": waiting,
						"host":       host,
						"kill_after": int(r.limits.kill.Seconds()),
					},
				),
			)
		}
		r.mu.Unlock()
	}
}

// controlRequest answers a can_use_tool request through the permission bridge,
// the same approval flow the MCP approve tool uses.
func (r *processRunner) controlRequest(line []byte) {
	var req struct {
		RequestID string `json:"request_id"`
		Request   struct {
			Subtype   string          `json:"subtype"`
			ToolName  string          `json:"tool_name"`
			Input     json.RawMessage `json:"input"`
			ToolUseID string          `json:"tool_use_id"`
		} `json:"request"`
	}
	if json.Unmarshal(line, &req) != nil || req.RequestID == "" {
		return
	}
	response := map[string]any{
		"subtype":    "error",
		"request_id": req.RequestID,
		"error":      "unsupported control request",
	}
	if req.Request.Subtype == "can_use_tool" {
		decision := permissionDecision{Behavior: "deny", Message: "invalid permission request"}
		if pr := (permissionRequest{
			ToolName:  req.Request.ToolName,
			Input:     req.Request.Input,
			ToolUseID: req.Request.ToolUseID,
		}); validPermissionRequest(
			pr,
		) {
			decision = forwardPermission(r.start.PermissionSocket, pr)
		}
		response = map[string]any{
			"subtype":    "success",
			"request_id": req.RequestID,
			"response":   decision,
		}
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	if !r.closed {
		json.NewEncoder(r.stdin).
			Encode(map[string]any{"type": "control_response", "response": response})
	}
}

func (r *processRunner) write(text string, notes json.RawMessage, images ...proto.Image) error {
	// A message sent mid-turn queues behind that turn, so it does not restart
	// the silence clock; one that starts a turn does.
	if !r.idleAt.IsZero() || r.lastOut.IsZero() {
		r.lastOut = time.Now()
		r.lastCall, r.sameRun, r.errRun, r.steered, r.stopped = "", 0, 0, false, false
	}
	r.idleAt = time.Time{}
	content := []any{}
	for _, img := range images {
		content = append(
			content,
			map[string]any{
				"type": "image",
				"source": map[string]string{
					"type":       "base64",
					"media_type": img.MediaType,
					"data":       img.DataB64,
				},
			},
		)
	}
	content = append(content, map[string]string{"type": "text", "text": text})
	message := map[string]any{
		"type":    "user",
		"message": map[string]any{"role": "user", "content": content},
	}
	if len(notes) > 0 {
		r.emit(proto.Raw(map[string]any{"type": "switchboard_context", "notes": notes}))
	}
	r.emit(proto.Raw(message))
	return json.NewEncoder(r.stdin).Encode(message)
}
func (r *processRunner) Input(text string, images ...proto.Image) error {
	return r.inputContext(text, nil, images...)
}

func (r *processRunner) inputContext(
	text string,
	notes json.RawMessage,
	images ...proto.Image,
) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.closed || r.reason == "idle" {
		return fmt.Errorf("process has exited")
	}
	if r.copilot {
		return fmt.Errorf("Copilot is still working on the previous turn")
	}
	return r.write(text, notes, images...)
}
func (r *processRunner) Interrupt() error {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.closed {
		return nil
	}
	return syscall.Kill(-r.cmd.Process.Pid, syscall.SIGINT)
}
func (r *processRunner) Stop() error {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.closed {
		return nil
	}
	return syscall.Kill(-r.cmd.Process.Pid, syscall.SIGKILL)
}

func (r *processRunner) reapIdle() {
	interval := min(r.start.IdleTimeout/4, time.Minute)
	if interval < time.Millisecond {
		interval = time.Millisecond
	}
	ticker := time.NewTicker(interval)
	defer ticker.Stop()
	for range ticker.C {
		r.mu.Lock()
		if r.closed {
			r.mu.Unlock()
			return
		}
		idle := time.Since(r.idleAt)
		// Running background tasks keep the chat alive, up to BackgroundCap.
		waiting := len(r.bgTasks) > 0 && idle <= r.start.BackgroundCap
		if !r.idleAt.IsZero() && idle > r.start.IdleTimeout && !waiting {
			r.reason = "idle"
			syscall.Kill(-r.cmd.Process.Pid, syscall.SIGKILL)
			r.mu.Unlock()
			return
		}
		r.mu.Unlock()
	}
}

package node

import (
	"bufio"
	"bytes"
	"context"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/example/switchboard/internal/proto"
)

func newUUID() string {
	var b [16]byte
	rand.Read(b[:])
	b[6] = b[6]&0x0f | 0x40
	b[8] = b[8]&0x3f | 0x80
	return fmt.Sprintf("%x-%x-%x-%x-%x", b[0:4], b[4:6], b[6:8], b[8:10], b[10:16])
}

func copilotPrompt(m proto.Message, text string) string {
	if m.ResumeID != "" || strings.TrimSpace(m.SystemAppend) == "" {
		return text
	}
	return "<switchboard-context>\n" + strings.TrimSpace(
		m.SystemAppend,
	) + "\n</switchboard-context>\n\n" + text
}

func copilotArgs(
	p Profile,
	m proto.Message,
	sessionID, prompt string,
	attachments []string,
	mcpConfig string,
) []string {
	args := []string{"-p", prompt, "--output-format", "json", "--no-auto-update", "-C", m.Cwd}
	if m.ResumeID != "" {
		args = append(args, "--resume", sessionID)
	} else {
		args = append(args, "--session-id", sessionID)
	}
	if m.Model != "" {
		args = append(args, "--model", copilotModel(m.Model))
	}
	switch m.PermissionMode {
	case "plan":
		args = append(args, "--plan", "--allow-all-tools")
	case "bypassPermissions":
		args = append(args, "--allow-all")
	default:
		args = append(args, "--allow-all-tools")
	}
	for _, d := range p.DenyTools {
		args = append(args, "--deny-tool", d)
	}
	if skills := filepath.Join(p.configDir(), "skills"); dirExists(skills) {
		args = append(args, "--add-dir", skills)
	}
	seen := map[string]bool{}
	for _, dir := range []string{"/tmp", os.TempDir(), m.AttachDir} {
		if real, err := filepath.EvalSymlinks(dir); err == nil && !seen[real] && dirExists(real) {
			seen[real] = true
			args = append(args, "--add-dir", real)
		}
	}
	for _, a := range attachments {
		args = append(args, "--attachment", a)
	}
	if mcpConfig != "" {
		args = append(args, "--additional-mcp-config", mcpConfig, "--allow-tool", "switchboard")
	}
	return args
}

func dirExists(path string) bool {
	info, err := os.Stat(path)
	return err == nil && info.IsDir()
}

func writeAttachments(images []proto.Image) ([]string, func(), error) {
	paths := []string{}
	cleanup := func() {
		for _, p := range paths {
			os.Remove(p)
		}
	}
	for _, img := range images {
		data, err := base64.StdEncoding.DecodeString(img.DataB64)
		if err != nil {
			cleanup()
			return nil, nil, err
		}
		ext := map[string]string{
			"image/png":  ".png",
			"image/jpeg": ".jpg",
			"image/gif":  ".gif",
			"image/webp": ".webp",
		}[img.MediaType]
		f, err := os.CreateTemp("", "switchboard-attachment-*"+ext)
		if err != nil {
			cleanup()
			return nil, nil, err
		}
		paths = append(paths, f.Name())
		_, err = f.Write(data)
		f.Close()
		if err != nil {
			cleanup()
			return nil, nil, err
		}
	}
	return paths, cleanup, nil
}

type copilotTranslator struct {
	sessionID string
	cwd       string
	model     string
	echoUser  bool
	started   time.Time
	initSent  bool
	servers   []map[string]string
	lastText  string
	lastError string
	turns     int
	premium   int
}

type copilotEvent struct {
	Type      string          `json:"type"`
	Data      json.RawMessage `json:"data"`
	Timestamp string          `json:"timestamp"`
	SessionID string          `json:"sessionId"`
	ExitCode  int             `json:"exitCode"`
	Usage     json.RawMessage `json:"usage"`
}

func copilotEventType(line []byte) string {
	const prefix = `{"type":"`
	if !bytes.HasPrefix(line, []byte(prefix)) {
		var e struct {
			Type string `json:"type"`
		}
		json.Unmarshal(line, &e)
		return e.Type
	}
	rest := line[len(prefix):]
	end := bytes.IndexByte(rest, '"')
	if end < 0 {
		return ""
	}
	return string(rest[:end])
}

var copilotSkip = map[string]bool{
	"model.turn_started":                true,
	"model.model_call_started":          true,
	"model.captured_assignment_context": true,
	"model.model_call_success":          true,
	"model.message":                     true,
	"model.response":                    true,
	"model.turn_ended":                  true,
	"model.messages_snapshot":           true,
	"model.call_start":                  true,
	"model.call_finished":               true,
	"model.call_final_result":           true,
	"session.background_tasks_changed":  true,
	"assistant.tool_call_delta":         true,
	"assistant.idle":                    true,
	"session.usage_record":              true,
	"assistant.turn_start":              true,
	"assistant.turn_end":                true,
	"assistant.message_start":           true,
	"session.binary_asset":              true,
	"system.message":                    true,
	"session.mcp_server_status_changed": true,
	"session.mcp_server_tools_loaded":   true,
	"tool.execution_partial_result":     true,
	"session.compaction_start":          true,
}

func (t *copilotTranslator) init() json.RawMessage {
	t.initSent = true
	servers := t.servers
	if servers == nil {
		servers = []map[string]string{}
	}
	return proto.Raw(
		map[string]any{
			"type":        "system",
			"subtype":     "init",
			"agent":       "copilot",
			"session_id":  t.sessionID,
			"cwd":         t.cwd,
			"model":       t.model,
			"tools":       []string{},
			"mcp_servers": servers,
		},
	)
}

func (t *copilotTranslator) translate(line []byte) []json.RawMessage {
	kind := copilotEventType(line)
	if kind == "" || copilotSkip[kind] {
		return nil
	}
	var e copilotEvent
	if json.Unmarshal(line, &e) != nil {
		return nil
	}
	out := []json.RawMessage{}
	ensureInit := func() {
		if !t.initSent {
			out = append(out, t.init())
		}
	}
	switch kind {
	case "session.start":
		var d struct {
			SessionID string `json:"sessionId"`
			Context   struct {
				Cwd string `json:"cwd"`
			} `json:"context"`
		}
		json.Unmarshal(e.Data, &d)
		if t.sessionID == "" {
			t.sessionID = d.SessionID
		}
		if t.cwd == "" {
			t.cwd = d.Context.Cwd
		}
	case "session.model_change", "session.tools_updated":
		var d struct {
			NewModel string `json:"newModel"`
			Model    string `json:"model"`
		}
		json.Unmarshal(e.Data, &d)
		t.model = firstNonEmpty(d.NewModel, d.Model, t.model)
		if kind == "session.tools_updated" && !t.initSent && !t.echoUser {
			out = append(out, t.init())
		}
	case "session.mcp_servers_loaded":
		if t.echoUser {
			return nil
		}
		var d struct {
			Servers []struct {
				Name   string `json:"name"`
				Status string `json:"status"`
			} `json:"servers"`
		}
		json.Unmarshal(e.Data, &d)
		t.servers = []map[string]string{}
		for _, s := range d.Servers {
			t.servers = append(t.servers, map[string]string{"name": s.Name, "status": s.Status})
		}
	case "user.message":
		if !t.echoUser {
			return nil
		}
		var d struct {
			Content string `json:"content"`
		}
		json.Unmarshal(e.Data, &d)
		ensureInit()
		out = append(
			out,
			proto.Raw(
				map[string]any{
					"type":      "user",
					"timestamp": e.Timestamp,
					"message": map[string]any{
						"role":    "user",
						"content": []any{map[string]string{"type": "text", "text": d.Content}},
					},
				},
			),
		)
	case "assistant.message":
		var d struct {
			MessageID    string `json:"messageId"`
			Model        string `json:"model"`
			Content      string `json:"content"`
			ToolRequests []struct {
				ToolCallID string          `json:"toolCallId"`
				Name       string          `json:"name"`
				Arguments  json.RawMessage `json:"arguments"`
			} `json:"toolRequests"`
		}
		json.Unmarshal(e.Data, &d)
		ensureInit()
		if d.Model != "" {
			t.model = d.Model
		}
		content := []any{}
		if strings.TrimSpace(d.Content) != "" {
			content = append(content, map[string]string{"type": "text", "text": d.Content})
			t.lastText = d.Content
		}
		for _, r := range d.ToolRequests {
			name, input := mapCopilotTool(r.Name, r.Arguments)
			content = append(
				content,
				map[string]any{
					"type":  "tool_use",
					"id":    r.ToolCallID,
					"name":  name,
					"input": input,
				},
			)
		}
		if len(content) == 0 {
			return out
		}
		t.turns++
		out = append(
			out,
			proto.Raw(
				map[string]any{
					"type":      "assistant",
					"timestamp": e.Timestamp,
					"message": map[string]any{
						"id":      d.MessageID,
						"role":    "assistant",
						"model":   t.model,
						"content": content,
					},
				},
			),
		)
	case "tool.execution_complete":
		var d struct {
			ToolCallID string `json:"toolCallId"`
			Success    bool   `json:"success"`
			Result     struct {
				Content string `json:"content"`
			} `json:"result"`
			Error struct {
				Message string `json:"message"`
			} `json:"error"`
		}
		json.Unmarshal(e.Data, &d)
		text := d.Result.Content
		if text == "" {
			text = d.Error.Message
		}
		if len(text) > 16384 {
			text = text[:16384] + "\n[truncated by Switchboard]"
		}
		out = append(
			out,
			proto.Raw(
				map[string]any{
					"type":      "user",
					"timestamp": e.Timestamp,
					"message": map[string]any{
						"role": "user",
						"content": []any{
							map[string]any{
								"type":        "tool_result",
								"tool_use_id": d.ToolCallID,
								"content":     text,
								"is_error":    !d.Success,
							},
						},
					},
				},
			),
		)
	case "assistant.message_delta":
		var d struct {
			MessageID    string `json:"messageId"`
			DeltaContent string `json:"deltaContent"`
		}
		json.Unmarshal(e.Data, &d)
		if t.echoUser {
			return nil
		}
		out = append(
			out,
			proto.Raw(
				map[string]any{
					"type":       "stream_delta",
					"message_id": d.MessageID,
					"text":       d.DeltaContent,
				},
			),
		)
	case "tool.shell_output":
		if t.echoUser {
			return nil
		}
		var d struct {
			ToolCallID string `json:"toolCallId"`
			Stream     string `json:"stream"`
			Text       string `json:"text"`
		}
		json.Unmarshal(e.Data, &d)
		out = append(
			out,
			proto.Raw(
				map[string]any{
					"type":        "tool_output_delta",
					"tool_use_id": d.ToolCallID,
					"stream":      d.Stream,
					"text":        d.Text,
				},
			),
		)
	case "subagent.started", "subagent.completed", "subagent.failed":
		var d map[string]any
		json.Unmarshal(e.Data, &d)
		out = append(
			out,
			proto.Raw(
				map[string]any{
					"type":        "system",
					"subtype":     "subagent",
					"event":       strings.TrimPrefix(kind, "subagent."),
					"agent_name":  d["agentDisplayName"],
					"description": d["agentDescription"],
					"model":       d["model"],
					"tool_use_id": d["toolCallId"],
					"timestamp":   e.Timestamp,
				},
			),
		)
	case "skill.invoked":
		var d map[string]any
		json.Unmarshal(e.Data, &d)
		out = append(
			out,
			proto.Raw(
				map[string]any{
					"type":      "system",
					"subtype":   "skill",
					"skill":     d["skill"],
					"timestamp": e.Timestamp,
				},
			),
		)
	case "session.usage_checkpoint":
		var d struct {
			TotalPremiumRequests int `json:"totalPremiumRequests"`
		}
		json.Unmarshal(e.Data, &d)
		t.premium = d.TotalPremiumRequests
	case "session.error", "session.warning", "abort":
		var d struct {
			Message string `json:"message"`
			Reason  string `json:"reason"`
		}
		json.Unmarshal(e.Data, &d)
		text := firstNonEmpty(d.Message, d.Reason, kind)
		if kind == "abort" {
			text = "Aborted" + map[bool]string{true: ": " + d.Reason, false: ""}[d.Reason != ""]
		}
		if kind == "session.error" {
			t.lastError = text
		}
		out = append(out, proto.Raw(map[string]any{"type": "stderr", "text": text}))
	case "permission.requested":
		var d struct {
			PermissionRequest struct {
				Kind            string `json:"kind"`
				FullCommandText string `json:"fullCommandText"`
			} `json:"permissionRequest"`
		}
		json.Unmarshal(e.Data, &d)
		if !t.echoUser {
			out = append(
				out,
				proto.Raw(
					map[string]any{
						"type": "stderr",
						"text": "Copilot asked for permission (" + d.PermissionRequest.Kind +
							") — denied in non-interactive mode. " +
							"Use a more permissive mode or the TUI.",
					},
				),
			)
		}
	case "result":
		var u struct {
			PremiumRequests    int `json:"premiumRequests"`
			TotalAPIDurationMs int `json:"totalApiDurationMs"`
			SessionDurationMs  int `json:"sessionDurationMs"`
			CodeChanges        struct {
				LinesAdded    int      `json:"linesAdded"`
				LinesRemoved  int      `json:"linesRemoved"`
				FilesModified []string `json:"filesModified"`
			} `json:"codeChanges"`
		}
		json.Unmarshal(e.Usage, &u)
		subtype := "success"
		result := t.lastText
		if e.ExitCode != 0 {
			subtype = "error"
			if t.lastError != "" {
				result = t.lastError
			}
		}
		t.lastError = ""
		duration := u.SessionDurationMs
		if !t.started.IsZero() {
			duration = int(time.Since(t.started).Milliseconds())
		}
		out = append(
			out,
			proto.Raw(
				map[string]any{
					"type":             "result",
					"subtype":          subtype,
					"is_error":         e.ExitCode != 0,
					"session_id":       firstNonEmpty(e.SessionID, t.sessionID),
					"result":           result,
					"num_turns":        t.turns,
					"duration_ms":      duration,
					"duration_api_ms":  u.TotalAPIDurationMs,
					"total_cost_usd":   nil,
					"premium_requests": u.PremiumRequests,
					"code_changes":     u.CodeChanges,
					"agent":            "copilot",
					"timestamp":        e.Timestamp,
				},
			),
		)
		t.turns = 0
	}
	return out
}

func mapCopilotTool(name string, raw json.RawMessage) (string, any) {
	var args map[string]any
	if json.Unmarshal(raw, &args) != nil || args == nil {
		var s string
		json.Unmarshal(raw, &s)
		args = map[string]any{}
		if s != "" {
			args["patch"] = s
		}
	}
	out := map[string]any{"__copilot_tool": name}
	copyKeys := func(pairs ...string) {
		for i := 0; i+1 < len(pairs); i += 2 {
			if v, ok := args[pairs[i]]; ok {
				out[pairs[i+1]] = v
			}
		}
	}
	mapped := name
	switch name {
	case "bash":
		mapped = "Bash"
		copyKeys("command", "command", "description", "description")
	case "view":
		mapped = "Read"
		copyKeys("path", "file_path")
		if r, ok := args["view_range"].([]any); ok && len(r) == 2 {
			if a, ok := r[0].(float64); ok {
				out["offset"] = a
				if b, ok := r[1].(float64); ok && b >= a {
					out["limit"] = b - a + 1
				}
			}
		}
	case "edit", "str_replace_based_edit_tool":
		mapped = "Edit"
		copyKeys("path", "file_path", "old_str", "old_string", "new_str", "new_string")
	case "create":
		mapped = "Write"
		copyKeys("path", "file_path", "file_text", "content")
	case "rg", "grep", "lexical_code_search":
		mapped = "Grep"
		copyKeys(
			"pattern",
			"pattern",
			"query",
			"pattern",
			"glob",
			"glob",
			"output_mode",
			"output_mode",
		)
		if p, ok := args["paths"].([]any); ok && len(p) > 0 {
			out["path"] = p[0]
		}
	case "glob":
		mapped = "Glob"
		copyKeys("pattern", "pattern")
	case "apply_patch":
		mapped = "ApplyPatch"
		copyKeys("patch", "patch", "input", "patch")
	case "task":
		mapped = "Task"
		copyKeys(
			"description",
			"description",
			"prompt",
			"prompt",
			"agent_type",
			"subagent_type",
			"model",
			"model",
		)
	case "web_fetch":
		mapped = "WebFetch"
		copyKeys("url", "url")
	case "web_search":
		mapped = "WebSearch"
		copyKeys("query", "query")
	case "ask_user":
		mapped = "AskUser"
		copyKeys("message", "question")
	default:
		for k, v := range args {
			out[k] = v
		}
	}
	return mapped, out
}

var workspaceLine = regexp.MustCompile(`^([a-z_]+):\s*(.*)$`)

func readWorkspaceYAML(path string) map[string]string {
	out := map[string]string{}
	data, err := os.ReadFile(path)
	if err != nil {
		return out
	}
	for _, line := range strings.Split(string(data), "\n") {
		if m := workspaceLine.FindStringSubmatch(line); m != nil {
			out[m[1]] = strings.Trim(strings.TrimSpace(m[2]), `"'`)
		}
	}
	return out
}

func copilotScanner(r io.Reader) *bufio.Scanner {
	s := bufio.NewScanner(r)
	s.Buffer(make([]byte, 64*1024), 256<<20)
	return s
}

func (n *Node) copilotHistoryList(profile Profile, roots []string) ([]Transcript, error) {
	dirs, err := filepath.Glob(filepath.Join(profile.configDir(), "session-state", "*"))
	if err != nil {
		return nil, err
	}
	out := []Transcript{}
	for _, dir := range dirs {
		events := filepath.Join(dir, "events.jsonl")
		info, err := os.Stat(events)
		if err != nil || !info.Mode().IsRegular() {
			continue
		}
		ws := readWorkspaceYAML(filepath.Join(dir, "workspace.yaml"))
		t := Transcript{
			Path:         events,
			CLISessionID: filepath.Base(dir),
			Bytes:        info.Size(),
			Cwd:          ws["cwd"],
			Title:        ws["name"],
			FirstTS:      ws["created_at"],
			LastTS:       ws["updated_at"],
		}
		f, err := os.Open(events)
		if err != nil {
			continue
		}
		s := copilotScanner(f)
		for s.Scan() {
			t.Lines++
			kind := copilotEventType(s.Bytes())
			if kind == "session.start" && t.Cwd == "" {
				var e struct {
					Data struct {
						Context struct {
							Cwd string `json:"cwd"`
						} `json:"context"`
					} `json:"data"`
				}
				json.Unmarshal(s.Bytes(), &e)
				t.Cwd = e.Data.Context.Cwd
			}
			if kind == "user.message" && t.FirstPrompt == "" {
				var e struct {
					Data struct {
						Content string `json:"content"`
					} `json:"data"`
				}
				json.Unmarshal(s.Bytes(), &e)
				t.FirstPrompt = e.Data.Content
			}
		}
		f.Close()
		if t.Cwd == "" || within(t.Cwd, n.analysisDir()) {
			continue
		}
		if len(roots) > 0 {
			match := false
			for _, r := range roots {
				if within(t.Cwd, r) {
					match = true
				}
			}
			if !match {
				continue
			}
		}
		if t.Title == "" {
			t.Title = strings.TrimSpace(firstLine(t.FirstPrompt))
		}
		out = append(out, t)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].LastTS > out[j].LastTS })
	return out, nil
}

func firstLine(s string) string {
	s, _, _ = strings.Cut(s, "\n")
	if len(s) > 80 {
		s = s[:80]
	}
	return s
}

func (n *Node) copilotHistoryRead(
	profile Profile,
	path string,
	fromLine, maxBytes int,
) (HistoryPage, error) {
	resolved, err := Resolve(path, []string{profile.configDir()}, false)
	if err != nil {
		return HistoryPage{}, err
	}
	if filepath.Base(resolved) != "events.jsonl" || n.checkSecretPath(path) != nil ||
		n.checkSecretPath(resolved) != nil {
		return HistoryPage{}, fmt.Errorf("transcript path denied")
	}
	f, err := os.Open(resolved)
	if err != nil {
		return HistoryPage{}, err
	}
	defer f.Close()
	ws := readWorkspaceYAML(filepath.Join(filepath.Dir(resolved), "workspace.yaml"))
	t := &copilotTranslator{
		echoUser:  true,
		sessionID: filepath.Base(filepath.Dir(resolved)),
		cwd:       ws["cwd"],
		initSent:  true,
	}
	page := HistoryPage{Events: []json.RawMessage{}, NextLine: fromLine}
	s := copilotScanner(f)
	line, size := 0, 0
	if off, ok := historyOffsets.get(resolved, fromLine); ok {
		if _, err := f.Seek(off, io.SeekStart); err == nil {
			line = fromLine
			s = copilotScanner(f)
		}
	}
	offset := int64(0)
	if line > 0 {
		offset, _ = f.Seek(0, io.SeekCurrent)
	}
	for s.Scan() {
		line++
		raw := s.Bytes()
		offset += int64(len(raw)) + 1
		if line <= fromLine {
			if k := copilotEventType(raw); k == "session.start" || k == "session.model_change" ||
				k == "session.tools_updated" {
				t.translate(raw)
			}
			continue
		}
		events := t.translate(raw)
		if fromLine == 0 && len(page.Events) == 0 && len(events) > 0 {
			page.Events = append(
				page.Events,
				proto.Raw(
					map[string]any{
						"type":      "system",
						"subtype":   "imported",
						"agent":     "copilot",
						"cwd":       t.cwd,
						"timestamp": ws["created_at"],
					},
				),
			)
		}
		batch := 0
		for _, e := range events {
			batch += len(e)
		}
		if batch > 0 && size+batch > maxBytes && size > 0 {
			return page, nil
		}
		page.NextLine = line
		historyOffsets.put(resolved, line, offset)
		for _, e := range events {
			page.Events = append(page.Events, e)
			size += len(e)
		}
	}
	if err := s.Err(); err != nil {
		return HistoryPage{}, err
	}
	page.EOF = true
	return page, nil
}

var historyOffsets = &offsetCache{m: map[string][2]int64{}}

type offsetCache struct {
	mu sync.Mutex
	m  map[string][2]int64
}

func (c *offsetCache) get(path string, line int) (int64, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	v, ok := c.m[path]
	return v[1], ok && line > 0 && v[0] == int64(line)
}
func (c *offsetCache) put(path string, line int, off int64) {
	c.mu.Lock()
	c.m[path] = [2]int64{int64(line), off}
	c.mu.Unlock()
}

var jsonObject = regexp.MustCompile(`(?s)\{.*\}`)

func extractJSON(text string) json.RawMessage {
	s := strings.TrimSpace(text)
	s = strings.TrimPrefix(s, "```json")
	s = strings.TrimPrefix(s, "```")
	s = strings.TrimSuffix(s, "```")
	s = strings.TrimSpace(s)
	if json.Valid([]byte(s)) && strings.HasPrefix(s, "{") {
		return json.RawMessage(s)
	}
	if m := jsonObject.FindString(s); m != "" && json.Valid([]byte(m)) {
		return json.RawMessage(m)
	}
	return nil
}

var copilotQuota = regexp.MustCompile(`(?i)(quota|rate limit|premium request|429|usage limit)`)

func (n *Node) copilotAnalyze(
	ctx context.Context,
	profile Profile,
	model, system, input string,
	schema json.RawMessage,
) (any, error) {
	if err := os.MkdirAll(n.analysisDir(), 0700); err != nil {
		return nil, err
	}
	run := func(prompt string) (string, int, error) {
		id := newUUID()
		defer os.RemoveAll(filepath.Join(profile.configDir(), "session-state", id))
		// The prompt goes in on stdin: Copilot CLI crashes (SIGILL) when -p carries a prompt
		// over ~128 KB, which large memory and digest prompts exceed.
		args := []string{
			"--output-format",
			"json",
			"--no-auto-update",
			"--session-id",
			id,
			"--available-tools",
			"",
			"--disable-builtin-mcps",
			"-C",
			n.analysisDir(),
		}
		if model != "" {
			args = append(args, "--model", copilotModel(model))
		}
		ctx, cancel := context.WithTimeout(ctx, 5*time.Minute)
		defer cancel()
		cmd := exec.CommandContext(ctx, Expand(profile.Bin), args...)
		cmd.Dir = n.analysisDir()
		cmd.Env = profile.environ()
		cmd.Stdin = strings.NewReader(prompt)
		release := markProcess(cmd)
		defer release()
		cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
		cmd.Cancel = func() error { return syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL) }
		cmd.WaitDelay = time.Second
		stderr := cappedOutput{limit: 64 << 10}
		cmd.Stderr = &stderr
		out, err := boundedOutput(cmd)
		t := &copilotTranslator{}
		var errs []string
		premium := 0
		s := copilotScanner(bytes.NewReader(out))
		for s.Scan() {
			for _, e := range t.translate(s.Bytes()) {
				var v struct {
					Type            string `json:"type"`
					Text            string `json:"text"`
					PremiumRequests int    `json:"premium_requests"`
				}
				json.Unmarshal(e, &v)
				if v.Type == "stderr" {
					errs = append(errs, v.Text)
				}
				if v.Type == "result" {
					premium = v.PremiumRequests
				}
			}
		}
		detail := strings.TrimSpace(strings.Join(errs, "; ") + " " + lastLines(stderr.String(), 6))
		if err != nil || t.lastText == "" {
			if copilotQuota.MatchString(detail) {
				return "", premium, fmt.Errorf("analysis: usage limit: %s", detail)
			}
			if detail != "" {
				return "", premium, fmt.Errorf("analysis: %s", detail)
			}
			if err != nil {
				return "", premium, fmt.Errorf("analysis process: %v", err)
			}
			return "", premium, fmt.Errorf("analysis returned no answer")
		}
		return t.lastText, premium, nil
	}
	prompt := system +
		"\n\nReturn ONLY one JSON object matching this JSON Schema, " +
		"with no prose and no code fences:\n" +
		string(schema) +
		"\n\n--- INPUT ---\n" + input
	text, premium, err := run(prompt)
	if err != nil {
		return nil, err
	}
	result := extractJSON(text)
	if result == nil {
		text, more, err := run(
			prompt + "\n\nYour previous answer was not valid JSON. Return ONLY the JSON object.",
		)
		premium += more
		if err != nil {
			return nil, err
		}
		if result = extractJSON(text); result == nil {
			return nil, fmt.Errorf("analysis did not return structured JSON")
		}
	}
	return map[string]any{"result": result, "cost_usd": 0, "premium_requests": premium}, nil
}

func copilotModel(m string) string {
	switch strings.ToLower(m) {
	case "sonnet":
		return "claude-sonnet-5.5"
	case "haiku":
		return "claude-haiku-5.5"
	case "opus":
		return "claude-opus-5.5"
	}
	return m
}

func lastLines(s string, n int) string {
	lines := strings.Split(strings.TrimSpace(s), "\n")
	if len(lines) > n {
		lines = lines[len(lines)-n:]
	}
	return strings.Join(lines, "\n")
}

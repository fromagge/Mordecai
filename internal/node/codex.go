package node

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"strings"
	"time"

	"github.com/example/switchboard/internal/proto"
)

func codexArgs(m proto.Message, prompt string, attachments []string, exe string) []string {
	args := []string{"exec"}
	if m.ResumeID != "" {
		args = append(args, "resume", m.ResumeID)
	}
	args = append(args, "--json", "--skip-git-repo-check")
	switch m.PermissionMode {
	case "plan":
		args = append(args, "--sandbox", "read-only")
	case "acceptEdits":
		args = append(args, "--sandbox", "workspace-write")
	default:
		args = append(args, "--dangerously-bypass-approvals-and-sandbox")
	}
	if m.Model != "" && !strings.HasPrefix(m.Model, "claude") && m.Model != "opus" &&
		m.Model != "sonnet" &&
		m.Model != "haiku" {
		args = append(args, "-m", m.Model)
	}
	if m.ResumeID == "" && m.Cwd != "" {
		args = append(args, "-C", m.Cwd)
	}
	if exe != "" && m.PermissionSocket != "" {
		cmd, _ := json.Marshal(exe)
		mcpArgs, _ := json.Marshal([]string{"mcp-permission", "--socket", m.PermissionSocket})
		args = append(
			args,
			"-c",
			"mcp_servers.switchboard.command="+string(cmd),
			"-c",
			"mcp_servers.switchboard.args="+string(mcpArgs),
			"-c",
			"mcp_servers.switchboard.tool_timeout_sec=900",
			"-c",
			`mcp_servers.switchboard.default_tools_approval_mode="approve"`,
		)
	}
	for _, a := range attachments {
		args = append(args, "-i", a)
	}
	return append(args, copilotPrompt(m, prompt))
}

func (r *processRunner) launchCodex(ctx context.Context, prompt string) error {
	attachments, cleanup, err := writeAttachments(r.start.Images)
	if err != nil {
		return err
	}
	r.cleanup = cleanup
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
	t := &codexTranslator{
		threadID: r.start.ResumeID,
		cwd:      r.start.Cwd,
		model:    r.start.Model,
		started:  time.Now(),
	}
	exe, _ := os.Executable()
	if err := r.run(ctx, codexArgs(r.start, prompt, attachments, exe), t); err != nil {
		return err
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.stdin.Close()
}

type codexTranslator struct {
	threadID string
	cwd      string
	model    string
	started  time.Time
	initSent bool
	lastText string
	turns    int
}

type codexItem struct {
	ID               string          `json:"id"`
	Type             string          `json:"type"`
	Text             string          `json:"text"`
	Command          string          `json:"command"`
	AggregatedOutput string          `json:"aggregated_output"`
	ExitCode         *int            `json:"exit_code"`
	Status           string          `json:"status"`
	Changes          json.RawMessage `json:"changes"`
	Server           string          `json:"server"`
	Tool             string          `json:"tool"`
	Arguments        json.RawMessage `json:"arguments"`
	Result           json.RawMessage `json:"result"`
	Error            json.RawMessage `json:"error"`
	Query            string          `json:"query"`
	Items            json.RawMessage `json:"items"`
	Message          string          `json:"message"`
	Prompt           string          `json:"prompt"`
	AgentsStates     map[string]struct {
		Status  string `json:"status"`
		Message string `json:"message"`
	} `json:"agents_states"`
}

func (t *codexTranslator) init() json.RawMessage {
	t.initSent = true
	return proto.Raw(
		map[string]any{
			"type":        "system",
			"subtype":     "init",
			"agent":       "codex",
			"session_id":  t.threadID,
			"cwd":         t.cwd,
			"model":       t.model,
			"tools":       []string{},
			"mcp_servers": []any{},
		},
	)
}

func (t *codexTranslator) translate(line []byte) []json.RawMessage {
	var e struct {
		Type     string          `json:"type"`
		ThreadID string          `json:"thread_id"`
		Item     codexItem       `json:"item"`
		Usage    json.RawMessage `json:"usage"`
		Message  string          `json:"message"`
		Error    struct {
			Message string `json:"message"`
		} `json:"error"`
	}
	if json.Unmarshal(line, &e) != nil {
		return []json.RawMessage{proto.Raw(map[string]any{"type": "text", "text": string(line)})}
	}
	out := []json.RawMessage{}
	// Codex sub-agents become the same "subagent" notes Claude and Copilot produce.
	subagent := func(event, description string) {
		out = append(
			out,
			proto.Raw(
				map[string]any{
					"type":        "system",
					"subtype":     "subagent",
					"event":       event,
					"description": description,
				},
			),
		)
	}
	assistant := func(block any) {
		out = append(
			out,
			proto.Raw(
				map[string]any{
					"type":    "assistant",
					"message": map[string]any{"role": "assistant", "content": []any{block}},
				},
			),
		)
	}
	toolResult := func(id, text string, isErr bool) {
		if len(text) > 16384 {
			text = text[:16384] + "\n[truncated by Mordecai]"
		}
		out = append(
			out,
			proto.Raw(
				map[string]any{
					"type": "user",
					"message": map[string]any{
						"role": "user",
						"content": []any{
							map[string]any{
								"type":        "tool_result",
								"tool_use_id": id,
								"content":     text,
								"is_error":    isErr,
							},
						},
					},
				},
			),
		)
	}
	switch e.Type {
	case "thread.started":
		if e.ThreadID != "" {
			t.threadID = e.ThreadID
		}
		out = append(out, t.init())
	case "turn.started":
		if !t.initSent {
			out = append(out, t.init())
		}
		t.turns++
	case "item.started":
		it := e.Item
		switch it.Type {
		case "collab_tool_call":
			if it.Tool == "spawn_agent" {
				subagent("started", it.Prompt)
			}
		case "command_execution":
			assistant(
				map[string]any{
					"type":  "tool_use",
					"id":    it.ID,
					"name":  "Bash",
					"input": map[string]string{"command": unwrapShell(it.Command)},
				},
			)
		case "mcp_tool_call":
			assistant(
				map[string]any{
					"type":  "tool_use",
					"id":    it.ID,
					"name":  "mcp__" + it.Server + "__" + it.Tool,
					"input": rawOrEmpty(it.Arguments),
				},
			)
		case "web_search":
			assistant(
				map[string]any{
					"type":  "tool_use",
					"id":    it.ID,
					"name":  "WebSearch",
					"input": map[string]string{"query": it.Query},
				},
			)
		}
	case "item.completed":
		it := e.Item
		switch it.Type {
		case "collab_tool_call":
			if it.Tool != "wait" {
				break
			}
			for _, st := range it.AgentsStates {
				switch st.Status {
				case "completed":
					subagent("completed", st.Message)
				case "errored":
					subagent("failed", st.Message)
				}
			}
		case "agent_message":
			t.lastText = it.Text
			assistant(map[string]any{"type": "text", "text": it.Text})
		case "reasoning":
			if strings.TrimSpace(it.Text) != "" {
				assistant(map[string]any{"type": "thinking", "thinking": it.Text})
			}
		case "command_execution":
			failed := it.ExitCode != nil && *it.ExitCode != 0
			toolResult(it.ID, it.AggregatedOutput, failed || it.Status == "failed")
		case "file_change":
			assistant(
				map[string]any{
					"type":  "tool_use",
					"id":    it.ID,
					"name":  "ApplyPatch",
					"input": map[string]any{"changes": rawOrEmpty(it.Changes)},
				},
			)
			toolResult(it.ID, "applied", it.Status == "failed")
		case "mcp_tool_call":
			text := codexMCPResultText(it.Result)
			if len(it.Error) > 0 && string(it.Error) != "null" {
				text = string(it.Error)
			}
			toolResult(it.ID, text, it.Status == "failed")
		case "web_search":
			toolResult(it.ID, "searched", false)
		case "todo_list":
			assistant(
				map[string]any{
					"type":  "tool_use",
					"id":    it.ID,
					"name":  "TodoWrite",
					"input": map[string]any{"todos": rawOrEmpty(it.Items)},
				},
			)
			toolResult(it.ID, "updated", false)
		case "error":
			out = append(out, proto.Raw(map[string]any{"type": "stderr", "text": it.Message}))
		}
	case "turn.completed":
		var u struct {
			Input  int `json:"input_tokens"`
			Cached int `json:"cached_input_tokens"`
			Output int `json:"output_tokens"`
		}
		json.Unmarshal(e.Usage, &u)
		out = append(
			out,
			t.result(
				false,
				t.lastText,
				map[string]int{
					"input_tokens":            u.Input,
					"cache_read_input_tokens": u.Cached,
					"output_tokens":           u.Output,
				},
			),
		)
	case "turn.failed", "error":
		msg := firstNonEmpty(e.Error.Message, e.Message)
		out = append(out, proto.Raw(map[string]any{"type": "stderr", "text": msg}))
		if e.Type == "turn.failed" {
			out = append(out, t.result(true, msg, nil))
		}
	}
	return out
}

func (t *codexTranslator) result(isErr bool, text string, usage map[string]int) json.RawMessage {
	subtype := "success"
	if isErr {
		subtype = "error"
	}
	r := map[string]any{
		"type":           "result",
		"subtype":        subtype,
		"is_error":       isErr,
		"session_id":     t.threadID,
		"result":         text,
		"num_turns":      t.turns,
		"duration_ms":    int(time.Since(t.started).Milliseconds()),
		"total_cost_usd": nil,
		"agent":          "codex",
	}
	if usage != nil {
		r["usage"] = usage
	}
	t.lastText, t.turns = "", 0
	return proto.Raw(r)
}

func unwrapShell(cmd string) string {
	for _, p := range []string{"/bin/bash -lc ", "bash -lc ", "/bin/zsh -lc ", "/bin/sh -c "} {
		if rest, ok := strings.CutPrefix(cmd, p); ok {
			if len(rest) >= 2 && (rest[0] == '\'' || rest[0] == '"') &&
				rest[len(rest)-1] == rest[0] {
				return rest[1 : len(rest)-1]
			}
			return rest
		}
	}
	return cmd
}

func rawOrEmpty(r json.RawMessage) any {
	if len(r) == 0 || string(r) == "null" {
		return map[string]any{}
	}
	return r
}

// codexMCPResultText keeps a tool result's text for the chat log; inline
// images (slack_download_files screenshots) become a placeholder, not base64.
func codexMCPResultText(raw json.RawMessage) string {
	var r struct {
		Content []struct {
			Type     string `json:"type"`
			Text     string `json:"text"`
			MimeType string `json:"mimeType"`
		} `json:"content"`
	}
	if json.Unmarshal(raw, &r) != nil || len(r.Content) == 0 {
		return string(raw)
	}
	images, parts := 0, []string{}
	for _, c := range r.Content {
		switch c.Type {
		case "text":
			parts = append(parts, c.Text)
		case "image":
			images++
		default:
			return string(raw)
		}
	}
	if images > 0 {
		parts = append(parts, fmt.Sprintf("[%d image(s) shown to the agent]", images))
	}
	return strings.Join(parts, "\n")
}

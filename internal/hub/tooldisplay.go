package hub

import (
	"bytes"
	"encoding/json"
	"net/url"
	"path/filepath"
	"strings"
)

type ToolDisplay struct {
	Service string `json:"service"`
	Title   string `json:"title"`
	Detail  string `json:"detail,omitempty"`
	Server  string `json:"server,omitempty"`
	Muted   bool   `json:"muted,omitempty"`
}

func annotateTools(event json.RawMessage) json.RawMessage {
	if !bytes.Contains(event, []byte(`"tool_use"`)) {
		return event
	}
	var e map[string]any
	if json.Unmarshal(event, &e) != nil || e["type"] != "assistant" {
		return event
	}
	msg, _ := e["message"].(map[string]any)
	blocks, _ := msg["content"].([]any)
	changed := false
	for _, b := range blocks {
		block, _ := b.(map[string]any)
		if block == nil || block["type"] != "tool_use" {
			continue
		}
		name, _ := block["name"].(string)
		input, _ := block["input"].(map[string]any)
		block["display"] = toolDisplay(name, input)
		changed = true
	}
	if !changed {
		return event
	}
	out, err := json.Marshal(e)
	if err != nil {
		return event
	}
	return out
}

var serviceOf = []struct{ match, service, label string }{
	{"atlassian", "jira", "Jira"}, {"jira", "jira", "Jira"}, {"slack", "slack", "Slack"},
	{"github", "github", "GitHub"}, {"switchboard", "switchboard", "Switchboard"},
	{"gmail", "gmail", "Gmail"}, {"drive", "drive", "Google Drive"}, {"notion", "notion", "Notion"},
	{"figma", "figma", "Figma"}, {"linear", "linear", "Linear"}, {"asana", "asana", "Asana"},
	{"docs", "docs", "Docs"}, {"confluence", "jira", "Confluence"},
}

func str(m map[string]any, keys ...string) string {
	for _, k := range keys {
		if v, ok := m[k].(string); ok && strings.TrimSpace(v) != "" {
			return firstLineOf(v)
		}
	}
	return ""
}

func firstLineOf(s string) string {
	s = strings.TrimSpace(s)
	if i := strings.IndexByte(s, '\n'); i >= 0 {
		s = s[:i] + " …"
	}
	if len(s) > 160 {
		s = s[:160] + "…"
	}
	return s
}

func humanize(tool string) string {
	tool = strings.NewReplacer("_", " ", "-", " ").Replace(tool)
	if tool == "" {
		return tool
	}
	return strings.ToUpper(tool[:1]) + tool[1:]
}

func toolDisplay(name string, input map[string]any) ToolDisplay {
	if input == nil {
		input = map[string]any{}
	}
	original, _ := input["__copilot_tool"].(string)
	switch name {
	case "Bash":
		return ToolDisplay{Service: "shell", Title: "Ran command", Detail: str(input, "command")}
	case "Read":
		return ToolDisplay{Service: "file", Title: "Read", Detail: str(input, "file_path")}
	case "Edit", "MultiEdit":
		return ToolDisplay{Service: "edit", Title: "Edited", Detail: str(input, "file_path")}
	case "Write":
		return ToolDisplay{Service: "edit", Title: "Wrote", Detail: str(input, "file_path")}
	case "ApplyPatch":
		return ToolDisplay{Service: "edit", Title: "Patched files"}
	case "Grep", "Glob":
		return ToolDisplay{
			Service: "search",
			Title:   "Searched code",
			Detail:  str(input, "pattern", "query"),
		}
	case "WebFetch":
		d := str(input, "url")
		if u, err := url.Parse(d); err == nil && u.Host != "" {
			d = u.Host + u.Path
		}
		return ToolDisplay{Service: "web", Title: "Fetched", Detail: d}
	case "WebSearch":
		return ToolDisplay{Service: "web", Title: "Searched the web", Detail: str(input, "query")}
	case "Task", "Agent":
		return ToolDisplay{
			Service: "agent",
			Title:   "Sub-agent",
			Detail:  str(input, "description", "prompt"),
		}
	case "TodoWrite":
		return ToolDisplay{Service: "plan", Title: "Updated plan"}
	case "AskUser", "AskUserQuestion":
		return ToolDisplay{Service: "agent", Title: "Asked you", Detail: str(input, "question")}
	case "ToolSearch", "tool_search_tool":
		return ToolDisplay{
			Service: "mcp",
			Title:   "Loaded tools",
			Detail:  str(input, "query", "pattern"),
			Muted:   true,
		}
	}
	server, tool := "", name
	if rest, ok := strings.CutPrefix(name, "mcp__"); ok {
		server, tool, _ = strings.Cut(rest, "__")
	} else if original != "" {
		if s, t, ok := strings.Cut(name, "-"); ok {
			server, tool = s, t
		}
	}
	if server == "" {
		return ToolDisplay{Service: "tool", Title: humanize(name), Detail: genericDetail(input)}
	}
	d := ToolDisplay{
		Service: "mcp",
		Server:  server,
		Title:   humanize(tool),
		Detail:  genericDetail(input),
	}
	lower := strings.ToLower(server)
	for _, s := range serviceOf {
		if strings.Contains(lower, s.match) {
			d.Service = s.service
			t := strings.TrimPrefix(
				strings.TrimPrefix(strings.ToLower(tool), s.service+"_"),
				s.service+" ",
			)
			d.Title = s.label + " · " + humanize(t)
			break
		}
	}
	if d.Service == "switchboard" && (tool == "approve") {
		d.Muted = true
	}
	return d
}

func genericDetail(input map[string]any) string {
	if d := str(
		input,
		"path",
		"key",
		"issueKey",
		"issue_key",
		"jql",
		"query",
		"q",
		"channel",
		"url",
		"chat_id",
		"text",
		"scope",
		"name",
		"id",
	); d != "" {
		if strings.HasPrefix(d, "/rest/") {
			return strings.TrimPrefix(filepath.Clean(d), "/rest/api/3/")
		}
		return d
	}
	return ""
}

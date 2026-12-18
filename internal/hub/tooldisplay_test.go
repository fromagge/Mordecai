package hub

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestToolDisplay(t *testing.T) {
	cases := []struct {
		name  string
		input map[string]any
		want  ToolDisplay
	}{
		{
			"Bash",
			map[string]any{"command": "git status\ngit log"},
			ToolDisplay{Service: "shell", Title: "Ran command", Detail: "git status …"},
		},
		{
			"atlassian-jira_get",
			map[string]any{
				"__copilot_tool": "atlassian-jira_get",
				"path":           "/rest/api/3/issue/PROJ-23536",
			},
			ToolDisplay{
				Service: "jira",
				Server:  "atlassian",
				Title:   "Jira · Get",
				Detail:  "issue/PROJ-23536",
			},
		},
		{
			"mcp__claude_ai_Slack__slack_search",
			map[string]any{"query": "PR"},
			ToolDisplay{
				Service: "slack",
				Server:  "claude_ai_Slack",
				Title:   "Slack · Search",
				Detail:  "PR",
			},
		},
		{
			"tool_search_tool",
			map[string]any{"pattern": "atlassian"},
			ToolDisplay{Service: "mcp", Title: "Loaded tools", Detail: "atlassian", Muted: true},
		},
		{
			"switchboard-related_chats",
			map[string]any{"__copilot_tool": "switchboard-related_chats", "scope": "project"},
			ToolDisplay{
				Service: "switchboard",
				Server:  "switchboard",
				Title:   "Switchboard · Related chats",
				Detail:  "project",
			},
		},
	}
	for _, c := range cases {
		if got := toolDisplay(c.name, c.input); got != c.want {
			t.Errorf("%s: %+v, want %+v", c.name, got, c.want)
		}
	}
	ev := annotateTools(
		json.RawMessage(
			`{"type":"assistant","message":{"content":[{"type":"text","text":"x"},` +
				`{"type":"tool_use","id":"1","name":"Read","input":{"file_path":"/a.go"}}]}}`,
		),
	)
	if !strings.Contains(
		string(ev),
		`"display":{"service":"file","title":"Read","detail":"/a.go"}`,
	) {
		t.Fatal(string(ev))
	}
	if string(annotateTools(json.RawMessage(`{"type":"result"}`))) != `{"type":"result"}` {
		t.Fatal("non-tool events must pass through unchanged")
	}
}

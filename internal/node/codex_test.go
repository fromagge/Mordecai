package node

import (
	"bufio"
	"encoding/json"
	"os"
	"strings"
	"testing"

	"github.com/example/switchboard/internal/proto"
)

func TestCodexTranslatorRealTurn(t *testing.T) {
	f, err := os.Open("testdata/codex_turn.jsonl")
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	tr := &codexTranslator{cwd: "/repo"}
	var events []map[string]any
	s := bufio.NewScanner(f)
	for s.Scan() {
		for _, e := range tr.translate(s.Bytes()) {
			var m map[string]any
			json.Unmarshal(e, &m)
			events = append(events, m)
		}
	}
	if events[0]["type"] != "system" ||
		events[0]["session_id"] != "01a165b0-5911-7c33-a209-47f3128e4059" {
		t.Fatalf("init = %v", events[0])
	}
	var bash, result map[string]any
	for _, e := range events {
		if e["type"] == "assistant" {
			block := e["message"].(map[string]any)["content"].([]any)[0].(map[string]any)
			if block["type"] == "tool_use" {
				bash = block
			}
		}
		if e["type"] == "result" {
			result = e
		}
	}
	if bash == nil || bash["name"] != "Bash" ||
		bash["input"].(map[string]any)["command"] != "git log -1 --oneline" {
		t.Fatalf("bash tool_use = %v", bash)
	}
	if result == nil || result["is_error"] != false ||
		!strings.Contains(result["result"].(string), "aea323e") ||
		result["agent"] != "codex" {
		t.Fatalf("result = %v", result)
	}
}

func TestCodexArgs(t *testing.T) {
	first := codexArgs(
		proto.Message{
			Cwd:              "/r",
			Model:            "opus",
			SystemAppend:     "ctx",
			PermissionSocket: "/s/perm.sock",
		},
		"do it",
		nil,
		"/bin/switchboard-node",
	)
	joined := strings.Join(first, " ")
	if !strings.HasPrefix(joined, "exec --json") || !strings.Contains(joined, "-C /r") ||
		strings.Contains(joined, "-m opus") ||
		!strings.Contains(first[len(first)-1], "<switchboard-context>") ||
		!strings.Contains(joined, `-c mcp_servers.switchboard.command="/bin/switchboard-node"`) ||
		!strings.Contains(
			joined,
			`-c mcp_servers.switchboard.args=["mcp-permission","--socket","/s/perm.sock"]`,
		) ||
		!strings.Contains(joined, `default_tools_approval_mode="approve"`) {
		t.Fatalf("first turn args %q", joined)
	}
	next := codexArgs(
		proto.Message{ResumeID: "tid", Model: "gpt-6.1-sol", PermissionMode: "plan"},
		"more",
		[]string{"/tmp/a.png"},
		"/bin/switchboard-node",
	)
	joined = strings.Join(next, " ")
	if !strings.HasPrefix(joined, "exec resume tid --json") ||
		!strings.Contains(joined, "--sandbox read-only") ||
		!strings.Contains(joined, "-m gpt-6.1-sol") ||
		!strings.Contains(joined, "-i /tmp/a.png") ||
		next[len(next)-1] != "more" ||
		strings.Contains(joined, "mcp_servers") {
		t.Fatalf("resume args %q", joined)
	}
}

func TestCodexTranslatorSubagents(t *testing.T) {
	tr := &codexTranslator{initSent: true}
	lines := []string{
		`{"type":"item.started","item":{"type":"collab_tool_call","tool":"spawn_agent",` +
			`"prompt":"Check the tests"}}`,
		`{"type":"item.completed","item":{"type":"collab_tool_call","tool":"wait",` +
			`"agents_states":{"a":{"status":"completed","message":"All green"}}}}`,
	}
	var got []string
	for _, l := range lines {
		for _, e := range tr.translate([]byte(l)) {
			var m map[string]any
			json.Unmarshal(e, &m)
			got = append(got, m["subtype"].(string)+":"+m["event"].(string)+":"+
				m["description"].(string))
		}
	}
	want := "subagent:started:Check the tests,subagent:completed:All green"
	if strings.Join(got, ",") != want {
		t.Fatalf("got %v", got)
	}
}

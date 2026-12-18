package node

import (
	"bufio"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/example/switchboard/internal/proto"
)

func translateFile(t *testing.T, tr *copilotTranslator, path string) []map[string]any {
	t.Helper()
	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	out := []map[string]any{}
	s := bufio.NewScanner(f)
	s.Buffer(make([]byte, 64*1024), 16<<20)
	for s.Scan() {
		for _, e := range tr.translate(s.Bytes()) {
			var v map[string]any
			json.Unmarshal(e, &v)
			out = append(out, v)
		}
	}
	return out
}

func TestCopilotTranslatorRealTurn(t *testing.T) {
	events := translateFile(
		t,
		&copilotTranslator{sessionID: "11111111-2222-4333-8444-555555555555", cwd: "/tmp/sbtest"},
		"testdata/copilot_turn.jsonl",
	)
	var types []string
	for _, e := range events {
		types = append(types, e["type"].(string))
	}
	joined := strings.Join(types, ",")
	if !strings.HasPrefix(
		joined,
		"system,assistant,tool_output_delta,user,stream_delta,assistant,result",
	) {
		t.Fatalf("event order: %s", joined)
	}
	init := events[0]
	if init["subtype"] != "init" || init["session_id"] != "11111111-2222-4333-8444-555555555555" ||
		init["model"] != "claude-sonnet-5.5" {
		t.Fatalf("init: %v", init)
	}
	tool := events[1]["message"].(map[string]any)["content"].([]any)[0].(map[string]any)
	input := tool["input"].(map[string]any)
	if tool["type"] != "tool_use" || tool["name"] != "Bash" ||
		input["command"] != "echo hi-from-switchboard" ||
		input["__copilot_tool"] != "bash" {
		t.Fatalf("tool_use: %v", tool)
	}
	result := events[3]["message"].(map[string]any)["content"].([]any)[0].(map[string]any)
	if result["tool_use_id"] != tool["id"] ||
		!strings.Contains(result["content"].(string), "hi-from-switchboard") ||
		result["is_error"] != false {
		t.Fatalf("tool_result: %v", result)
	}
	final := events[len(events)-1]
	if final["type"] != "result" || final["result"] != "SB_OK" ||
		final["premium_requests"].(float64) != 1 ||
		final["is_error"] != false {
		t.Fatalf("result: %v", final)
	}
}

func TestCopilotToolMapping(t *testing.T) {
	cases := []struct {
		name, args, want string
		check            map[string]any
	}{
		{
			"view",
			`{"path":"/a.go","view_range":[10,20]}`,
			"Read",
			map[string]any{"file_path": "/a.go", "offset": 10.0, "limit": 11.0},
		},
		{
			"edit",
			`{"path":"/a.go","old_str":"x","new_str":"y"}`,
			"Edit",
			map[string]any{"file_path": "/a.go", "old_string": "x", "new_string": "y"},
		},
		{
			"create",
			`{"path":"/b.go","file_text":"package b"}`,
			"Write",
			map[string]any{"file_path": "/b.go", "content": "package b"},
		},
		{
			"rg",
			`{"pattern":"TODO","paths":["src"]}`,
			"Grep",
			map[string]any{"pattern": "TODO", "path": "src"},
		},
		{
			"apply_patch",
			`"*** Begin Patch"`,
			"ApplyPatch",
			map[string]any{"patch": "*** Begin Patch"},
		},
		{
			"atlassian-jira_get",
			`{"path":"/rest/api/3/issue/X-1"}`,
			"atlassian-jira_get",
			map[string]any{"path": "/rest/api/3/issue/X-1"},
		},
	}
	for _, c := range cases {
		name, input := mapCopilotTool(c.name, json.RawMessage(c.args))
		m := input.(map[string]any)
		if name != c.want || m["__copilot_tool"] != c.name {
			t.Fatalf("%s → %s %v", c.name, name, m)
		}
		for k, v := range c.check {
			if m[k] != v {
				t.Fatalf("%s: %s = %v, want %v", c.name, k, m[k], v)
			}
		}
	}
}

func TestCopilotArgsFirstTurnAndResume(t *testing.T) {
	p := Profile{Bin: "copilot", DenyTools: []string{"shell(git push)"}}
	m := proto.Message{Cwd: "/w", Model: "claude-sonnet-5.5", SystemAppend: "ROLE"}
	first := copilotArgs(
		p,
		m,
		"sid",
		copilotPrompt(m, "hi"),
		[]string{"/tmp/a.png"},
		`{"mcpServers":{}}`,
	)
	joined := strings.Join(first, " ")
	for _, want := range []string{
		"--session-id sid",
		"--output-format json",
		"-C /w",
		"--model claude-sonnet-5.5",
		"--allow-all-tools",
		"--deny-tool shell(git push)",
		"--attachment /tmp/a.png",
		"--additional-mcp-config",
		"<switchboard-context>\nROLE\n</switchboard-context>\n\nhi",
	} {
		if !strings.Contains(joined, want) {
			t.Fatalf("missing %q in %q", want, joined)
		}
	}
	m.ResumeID = "sid"
	resumed := strings.Join(copilotArgs(p, m, "sid", copilotPrompt(m, "again"), nil, ""), " ")
	if !strings.Contains(resumed, "--resume sid") || strings.Contains(resumed, "--session-id") ||
		strings.Contains(resumed, "switchboard-context") {
		t.Fatalf("resume args: %q", resumed)
	}
}

func TestCopilotHistoryImport(t *testing.T) {
	home := t.TempDir()
	dir := filepath.Join(home, "session-state", "bd64fe80-dad6-401c-a1ee-294de0074915")
	os.MkdirAll(dir, 0700)
	os.WriteFile(
		filepath.Join(dir, "workspace.yaml"),
		[]byte(
			"id: bd64fe80\ncwd: /Users/me/projects/delta\nname: Fix the PDF\n"+
				"created_at: 2026-10-20T16:42:32.156Z\nupdated_at: 2026-10-21T19:02:56.637Z\n",
		),
		0600,
	)
	lines := []string{
		`{"type":"session.start","data":{"sessionId":"bd64fe80-dad6-401c-a1ee-294de0074915",` +
			`"context":{"cwd":"/Users/me/projects/delta"}},"timestamp":"2026-10-20T16:42:32.172Z"}`,
		`{"type":"model.messages_snapshot","data":{"messages":[]}}`,
		`{"type":"user.message","data":{"content":"fix the pdf"},"timestamp":"2026-10-20T16:43:00Z"}`,
		`{"type":"assistant.message","data":{"messageId":"m1","model":"claude-sonnet-5.5",` +
			`"content":"Done.","toolRequests":[]},"timestamp":"2026-10-20T16:44:00Z"}`,
	}
	os.WriteFile(filepath.Join(dir, "events.jsonl"), []byte(strings.Join(lines, "\n")+"\n"), 0600)
	n := &Node{
		Config: Config{
			Agents: []Profile{
				{Name: "copilot", Kind: "copilot", Env: map[string]string{"COPILOT_HOME": home}},
			},
		},
	}
	v, err := n.knowledgeRPC(
		context.Background(),
		"history.list",
		proto.Raw(map[string]any{"agent": "copilot", "roots": []string{"/Users/me/projects"}}),
	)
	if err != nil {
		t.Fatal(err)
	}
	var listing struct{ Transcripts []Transcript }
	json.Unmarshal(proto.Raw(v), &listing)
	if len(listing.Transcripts) != 1 || listing.Transcripts[0].Title != "Fix the PDF" ||
		listing.Transcripts[0].FirstPrompt != "fix the pdf" ||
		listing.Transcripts[0].Cwd != "/Users/me/projects/delta" {
		t.Fatalf("listing: %s", proto.Raw(v))
	}
	page, err := n.knowledgeRPC(
		context.Background(),
		"history.read",
		proto.Raw(map[string]any{"agent": "copilot", "path": listing.Transcripts[0].Path}),
	)
	if err != nil {
		t.Fatal(err)
	}
	raw := string(proto.Raw(page))
	for _, want := range []string{
		`"subtype":"imported"`,
		`"text":"fix the pdf"`,
		`"text":"Done."`,
		`"eof":true`,
	} {
		if !strings.Contains(raw, want) {
			t.Fatalf("missing %s in %s", want, raw)
		}
	}
}

func TestJiraCredentialsFromCopilotMCPConfig(t *testing.T) {
	path := filepath.Join(t.TempDir(), "mcp-config.json")
	os.WriteFile(
		path,
		[]byte(
			`{"mcpServers":{"atlassian":{"type":"stdio","env":{"ATLASSIAN_SITE_NAME":"acmelive",`+
				`"ATLASSIAN_USER_EMAIL":"me@delta.com","ATLASSIAN_API_TOKEN":"tok"}}}}`,
		),
		0600,
	)
	c := &JiraConfig{MCPConfigFile: path}
	if err := c.validate(); err != nil {
		t.Fatal(err)
	}
	if c.BaseURL != "https://acmelive.atlassian.net" {
		t.Fatalf("base url %q", c.BaseURL)
	}
	if email, token, err := c.credentials(); err != nil || email != "me@delta.com" || token != "tok" {
		t.Fatalf("credentials %q %q %v", email, token, err)
	}
	os.Chmod(path, 0644)
	if _, _, err := c.credentials(); err == nil || strings.Contains(err.Error(), "tok") {
		t.Fatalf("expected mode error without token, got %v", err)
	}
	n := &Node{Config: Config{Jira: c}}
	if n.checkSecretPath(path) == nil {
		t.Fatal("MCP config must be denied to fs RPCs")
	}
}

func TestSlackClient(t *testing.T) {
	var posted string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		r.ParseForm()
		if r.Header.Get("Authorization") != "Bearer xoxc-1" ||
			r.Header.Get("Cookie") != "d=cookie" {
			w.Write([]byte(`{"ok":false,"error":"invalid_auth"}`))
			return
		}
		switch filepath.Base(r.URL.Path) {
		case "users.conversations":
			w.Write(
				[]byte(
					`{"ok":true,"channels":[{"id":"C1","name":"eng","is_channel":true},{"id":"D1",` +
						`"is_im":true,"user":"U1"}]}`,
				),
			)
		case "users.info":
			w.Write(
				[]byte(
					`{"ok":true,"user":{"id":"U1","name":"ana","real_name":"Ana Diaz",` +
						`"profile":{"display_name":"Ana"}}}`,
				),
			)
		case "conversations.history":
			w.Write(
				[]byte(
					`{"ok":true,"messages":[{"ts":"1.000100","user":"U1","text":"hi <@U1>","reply_count":2,` +
						`"reactions":[{"name":"eyes","count":1}]}]}`,
				),
			)
		case "auth.test":
			w.Write([]byte(`{"ok":true,"user_id":"U9"}`))
		case "search.messages":
			if r.Form.Get("query") != "<@U9>" {
				w.Write([]byte(`{"ok":false,"error":"bad_query"}`))
				return
			}
			w.Write(
				[]byte(
					`{"ok":true,"messages":{"matches":[{"ts":"3.0","user":"U1","text":"<@U9> can you check?",` +
						`"channel":{"id":"C1","name":"gamma-pod"},` +
						`"permalink":"https://x/archives/C1/p3000000"}]}}`,
				),
			)
		case "chat.postMessage":
			posted = r.Form.Get(
				"channel",
			) + ":" + r.Form.Get(
				"text",
			) + ":" + r.Form.Get(
				"thread_ts",
			)
			w.Write([]byte(`{"ok":true,"ts":"2.0","channel":"C1"}`))
		default:
			w.Write([]byte(`{"ok":false,"error":"unknown_method"}`))
		}
	}))
	defer srv.Close()
	env := filepath.Join(t.TempDir(), ".env")
	os.WriteFile(env, []byte("SLACK_TOKEN=\"xoxc-1\"\nSLACK_D_COOKIE=cookie\n"), 0600)
	n := &Node{Config: Config{Slack: &SlackConfig{EnvFile: env, APIBase: srv.URL}}}
	ctx := context.Background()
	v, err := n.slackRPC(ctx, "slack.channels", nil)
	if err != nil || !strings.Contains(string(proto.Raw(v)), `"name":"Ana"`) ||
		!strings.Contains(string(proto.Raw(v)), `"kind":"im"`) {
		t.Fatalf("channels %s %v", proto.Raw(v), err)
	}
	v, err = n.slackRPC(ctx, "slack.history", proto.Raw(map[string]string{"channel": "C1"}))
	if err != nil || !strings.Contains(string(proto.Raw(v)), `"text":"hi @Ana"`) ||
		!strings.Contains(string(proto.Raw(v)), `"user_name":"Ana"`) {
		t.Fatalf("history %s %v", proto.Raw(v), err)
	}
	v, err = n.slackRPC(ctx, "slack.mentions", nil)
	if err != nil || !strings.Contains(string(proto.Raw(v)), `"channel_name":"gamma-pod"`) {
		t.Fatalf("mentions %s %v", proto.Raw(v), err)
	}
	if _, err = n.slackRPC(
		ctx,
		"slack.post",
		proto.Raw(map[string]string{"channel": "C1", "text": "ok", "thread_ts": "1.000100"}),
	); err != nil ||
		posted != "C1:ok:1.000100" {
		t.Fatalf("post %q %v", posted, err)
	}
	os.WriteFile(env, []byte("SLACK_TOKEN=xoxc-bad\nSLACK_D_COOKIE=cookie\n"), 0600)
	if _, err = n.slackRPC(
		ctx,
		"slack.history",
		proto.Raw(map[string]string{"channel": "C1"}),
	); err == nil ||
		!strings.Contains(err.Error(), "expired") ||
		strings.Contains(err.Error(), "xoxc") {
		t.Fatalf("auth error %v", err)
	}
	if n.checkSecretPath(env) == nil {
		t.Fatal("Slack env must be denied")
	}
}

func TestSlackEnterpriseChannelFallback(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch filepath.Base(r.URL.Path) {
		case "users.conversations":
			w.Write([]byte(`{"ok":false,"error":"enterprise_is_restricted"}`))
		case "client.userBoot":
			w.Write(
				[]byte(
					`{"ok":true,"starred":["C2"],"channels":[{"id":"C1","name":"general","is_channel":true},` +
						`{"id":"C2","name":"pdf-team","is_private":true},{"id":"C3","name":"old",` +
						`"is_archived":true}],"ims":[{"id":"D1","is_im":true,"user":"U1"}]}`,
				),
			)
		case "client.counts":
			w.Write(
				[]byte(
					`{"ok":true,"channels":[{"id":"C2","has_unreads":true,"mention_count":2,"latest":"9.0"},` +
						`{"id":"C1","latest":"1.0"}],"ims":[{"id":"D1","has_unreads":true,"latest":"5.0"}]}`,
				),
			)
		case "users.info":
			w.Write([]byte(`{"ok":true,"user":{"id":"U1","name":"ana","real_name":"Ana Diaz"}}`))
		}
	}))
	defer srv.Close()
	env := filepath.Join(t.TempDir(), ".env")
	os.WriteFile(env, []byte("SLACK_TOKEN=xoxc-1\n"), 0600)
	n := &Node{Config: Config{Slack: &SlackConfig{EnvFile: env, APIBase: srv.URL}}}
	v, err := n.slackRPC(context.Background(), "slack.channels", nil)
	if err != nil {
		t.Fatal(err)
	}
	var r struct {
		Channels []struct {
			ID, Name, Kind string
			Unread         bool
			Mentions       int
			Starred        bool
		}
	}
	json.Unmarshal(proto.Raw(v), &r)
	if len(r.Channels) != 3 || r.Channels[0].ID != "C2" || r.Channels[0].Kind != "private" ||
		!r.Channels[0].Starred ||
		r.Channels[0].Mentions != 2 ||
		r.Channels[1].Name != "Ana Diaz" ||
		!r.Channels[1].Unread {
		t.Fatalf("channels: %s", proto.Raw(v))
	}
}

func TestMergePathKeepsOrderAndDedupes(t *testing.T) {
	if got := mergePath(
		"/usr/bin:/bin",
		"/opt/homebrew/bin:/usr/bin:/Users/me/.nvm/versions/node/v22/bin",
	); got != "/usr/bin:/bin:/opt/homebrew/bin:/Users/me/.nvm/versions/node/v22/bin" {
		t.Fatal(got)
	}
}

func TestCopilotHistoryPagingMatchesFullRead(t *testing.T) {
	home := t.TempDir()
	dir := filepath.Join(home, "session-state", "abc")
	os.MkdirAll(dir, 0700)
	var lines []string
	for i := 0; i < 40; i++ {
		lines = append(
			lines,
			`{"type":"user.message","data":{"content":"q`+strings.Repeat("x", i)+`"}}`,
			`{"type":"assistant.message","data":{"messageId":"m","content":"a`+strings.Repeat(
				"y",
				i,
			)+`","toolRequests":[]}}`,
		)
	}
	os.WriteFile(filepath.Join(dir, "events.jsonl"), []byte(strings.Join(lines, "\n")+"\n"), 0600)
	n := &Node{}
	p := Profile{Name: "c", Kind: "copilot", Env: map[string]string{"COPILOT_HOME": home}}
	full, err := n.copilotHistoryRead(p, filepath.Join(dir, "events.jsonl"), 0, 4<<20)
	if err != nil {
		t.Fatal(err)
	}
	var paged []json.RawMessage
	from := 0
	for i := 0; ; i++ {
		page, err := n.copilotHistoryRead(p, filepath.Join(dir, "events.jsonl"), from, 600)
		if err != nil || i > 100 {
			t.Fatal(err, i)
		}
		paged = append(paged, page.Events...)
		from = page.NextLine
		if page.EOF {
			break
		}
	}
	if len(paged) != len(full.Events) ||
		string(paged[len(paged)-1]) != string(full.Events[len(full.Events)-1]) {
		t.Fatalf("paged %d events, full %d", len(paged), len(full.Events))
	}
}

func TestSlackListRecords(t *testing.T) {
	var route string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		r.ParseForm()
		switch filepath.Base(r.URL.Path) {
		case "files.info":
			w.Write(
				[]byte(
					`{"ok":true,"file":{"title":"PR List","list_metadata":{"schema":[{"key":"name",` +
						`"name":"Name","type":"text"},{"key":"C1","name":"Dev Status","type":"select",` +
						`"options":{"choices":[{"value":"Opt1","label":"Ready for Reviews","color":"green"}]}},` +
						`{"key":"C2","name":"PO Approved","type":"checkbox"},{"key":"C3","name":"Github PR URL",` +
						`"type":"link"},{"key":"C4","name":"Author","type":"user"}]}}}`,
				),
			)
		case "lists.records.list":
			route = r.Form.Get("slack_route")
			w.Write(
				[]byte(
					`{"ok":true,"records":[{"id":"Rec1","date_created":5,"updated_timestamp":"1792608962.000",` +
						`"fields":[{"key":"name","text":"PROJ-23498"},{"key":"C1","select":["Opt1"]},{"key":"C2",` +
						`"checkbox":true},{"key":"C3","link":[{"originalUrl":"https://github.com/x/pull/1"}]},` +
						`{"key":"C4","user":["U1"]}]}]}`,
				),
			)
		case "users.info":
			w.Write([]byte(`{"ok":true,"user":{"id":"U1","name":"gg","real_name":"Alex"}}`))
		}
	}))
	defer srv.Close()
	env := filepath.Join(t.TempDir(), ".env")
	os.WriteFile(env, []byte("SLACK_TOKEN=xoxc-1\nSLACK_TEAM=T1\n"), 0600)
	n := &Node{Config: Config{Slack: &SlackConfig{EnvFile: env, APIBase: srv.URL}}}
	v, err := n.slackRPC(
		context.Background(),
		"slack.list",
		proto.Raw(map[string]string{"channel": "F09G544GZUY"}),
	)
	if err != nil {
		t.Fatal(err)
	}
	raw := string(proto.Raw(v))
	for _, want := range []string{
		`"Name":"PROJ-23498"`,
		`"label":"Ready for Reviews"`,
		`"PO Approved":true`,
		`"url":"https://github.com/x/pull/1"`,
		`"Author":[{"id":"U1","image_48":"","real_name":"Alex"}]`,
	} {
		if !strings.Contains(raw, want) {
			t.Fatalf("missing %s in %s", want, raw)
		}
	}
	if route != "T1:T1" {
		t.Fatalf("lists.records.list must go through the web route, got %q", route)
	}
	if _, err := n.slackRPC(
		context.Background(), "slack.list", proto.Raw(map[string]string{"channel": "../x"}),
	); err == nil {
		t.Fatal("bad list id accepted")
	}
}

func TestParseMCPList(t *testing.T) {
	out := "Checking MCP server health…\n\n" +
		"claude.ai Gmail: https://gmailmcp.googleapis.com/mcp/v1 - ✔ Connected\n" +
		"claude.ai Notion: https://mcp.notion.com/mcp - ! Needs authentication\n" +
		"rea: /usr/bin/rea serve - ✗ Failed to connect\n"
	got := parseMCPList(out)
	if len(got) != 3 || got[0].Name != "Gmail" || got[0].Status != "connected" ||
		got[0].Source != "claude.ai" ||
		got[1].Status != "needs_auth" ||
		got[2].Name != "rea" ||
		got[2].Status != "failed" {
		t.Fatalf("%+v", got)
	}
}

func TestPasteImage(t *testing.T) {
	v, err := pasteImage(
		proto.Raw(map[string]string{"media_type": "image/png", "data_b64": "iVBORw0KGgo="}),
	)
	if err != nil {
		t.Fatal(err)
	}
	path := v.(map[string]string)["path"]
	defer os.Remove(path)
	if b, err := os.ReadFile(path); err != nil || len(b) != 8 || filepath.Ext(path) != ".png" {
		t.Fatalf("%s %v", path, err)
	}
	if _, err := pasteImage(
		proto.Raw(map[string]string{"media_type": "text/html", "data_b64": "eA=="}),
	); err == nil {
		t.Fatal("non-image accepted")
	}
}

package node

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/example/switchboard/internal/proto"
)

func TestHistoryConversionPagingAndContainment(t *testing.T) {
	dir := t.TempDir()
	config := filepath.Join(dir, "profile")
	projects := filepath.Join(config, "projects", "repo")
	os.MkdirAll(projects, 0700)
	n := &Node{
		Config: Config{
			DataDir: filepath.Join(dir, "data"),
			Agents: []Profile{
				{Name: "team", Kind: "claude", Env: map[string]string{"CLAUDE_CONFIG_DIR": config}},
			},
		},
	}
	events := []any{
		map[string]any{
			"type":      "user",
			"cwd":       dir,
			"gitBranch": "main",
			"timestamp": "2026-10-20T10:00:00Z",
			"message":   map[string]any{"role": "user", "content": "Fix MP-123"},
		},
		map[string]any{"type": "attachment", "message": map[string]any{"content": "ignore"}},
		map[string]any{
			"type":    "user",
			"isMeta":  true,
			"message": map[string]any{"content": "ignore meta"},
		},
		map[string]any{
			"type":        "assistant",
			"isSidechain": true,
			"message":     map[string]any{"content": "ignore sidechain"},
		},
		map[string]any{
			"type":      "assistant",
			"timestamp": "2026-10-20T10:01:00Z",
			"message": map[string]any{
				"id":      "same",
				"content": []any{map[string]any{"type": "text", "text": "hello"}},
			},
		},
		map[string]any{
			"type":      "assistant",
			"timestamp": "2026-10-20T10:02:00Z",
			"message": map[string]any{
				"id": "same",
				"content": []any{
					map[string]any{
						"type":  "tool_use",
						"name":  "Read",
						"input": map[string]string{"file_path": "main.go"},
					},
				},
			},
		},
		map[string]any{
			"type": "user",
			"message": map[string]any{
				"content": []any{
					map[string]any{"type": "tool_result", "content": strings.Repeat("x", 20000)},
					map[string]any{
						"type":   "image",
						"source": map[string]string{"data": "secret image"},
					},
				},
			},
		},
		map[string]any{
			"type":    "ai-title",
			"aiTitle": "First title",
		}, map[string]any{"type": "ai-title", "aiTitle": "Last title"},
	}
	path := filepath.Join(projects, "cli-id.jsonl")
	f, err := os.Create(path)
	if err != nil {
		t.Fatal(err)
	}
	for _, v := range events {
		json.NewEncoder(f).Encode(v)
	}
	f.Close()
	nested := filepath.Join(projects, "subagents")
	os.MkdirAll(nested, 0700)
	os.WriteFile(filepath.Join(nested, "hidden.jsonl"), []byte("{}\n"), 0600)
	scratch := filepath.Join(projects, "analysis.jsonl")
	os.WriteFile(
		scratch,
		proto.Raw(
			map[string]any{
				"type":    "user",
				"cwd":     n.analysisDir(),
				"message": map[string]string{"content": "skip analysis"},
			},
		),
		0600,
	)
	v, err := n.knowledgeRPC(
		context.Background(),
		"history.list",
		proto.Raw(map[string]any{"agent": "team"}),
	)
	if err != nil {
		t.Fatal(err)
	}
	var listing struct {
		Transcripts []Transcript `json:"transcripts"`
	}
	json.Unmarshal(proto.Raw(v), &listing)
	if len(listing.Transcripts) != 1 {
		t.Fatalf("listing: %s", proto.Raw(v))
	}
	entry := listing.Transcripts[0]
	if entry.Title != "Last title" || entry.FirstPrompt != "Fix MP-123" ||
		entry.Lines != len(events) ||
		entry.CLISessionID != "cli-id" {
		t.Fatalf("entry: %+v", entry)
	}
	read := func(from, max int) HistoryPage {
		t.Helper()
		v, e := n.knowledgeRPC(
			context.Background(),
			"history.read",
			proto.Raw(
				map[string]any{"agent": "team", "path": path, "from_line": from, "max_bytes": max},
			),
		)
		if e != nil {
			t.Fatal(e)
		}
		var page HistoryPage
		json.Unmarshal(proto.Raw(v), &page)
		return page
	}
	first := read(0, 500)
	if first.EOF || first.NextLine < 1 {
		t.Fatalf("page: %+v", first)
	}
	all := first.Events
	cursor := first.NextLine
	for i := 0; i < 10; i++ {
		page := read(cursor, 4<<20)
		all = append(all, page.Events...)
		cursor = page.NextLine
		if page.EOF {
			break
		}
	}
	if cursor != len(events) || len(all) != 5 {
		t.Fatalf("cursor %d events %s", cursor, proto.Raw(all))
	}
	if strings.Count(string(proto.Raw(all)), `"subtype":"imported"`) != 1 {
		t.Fatal("synthetic event duplicated")
	}
	if strings.Contains(string(proto.Raw(all)), "secret image") ||
		!strings.Contains(string(proto.Raw(all)), "truncated by Switchboard") {
		t.Fatal("attachment/truncation failure")
	}
	appendFile, err := os.OpenFile(path, os.O_APPEND|os.O_WRONLY, 0600)
	if err != nil {
		t.Fatal(err)
	}
	json.NewEncoder(appendFile).
		Encode(map[string]any{
			"type":      "user",
			"timestamp": "later",
			"message":   map[string]string{"content": "next"},
		})
	appendFile.Close()
	page := read(cursor, 4<<20)
	if !page.EOF || len(page.Events) != 1 || page.NextLine != cursor+1 {
		t.Fatalf("incremental: %+v", page)
	}
	outside := filepath.Join(dir, "outside.jsonl")
	os.WriteFile(outside, []byte("{}\n"), 0600)
	alias := filepath.Join(projects, "alias.jsonl")
	os.Symlink(outside, alias)
	for _, p := range []string{outside, alias} {
		if _, err = n.knowledgeRPC(
			context.Background(), "history.read", proto.Raw(map[string]string{"agent": "team", "path": p}),
		); err == nil {
			t.Fatal("outside config allowed")
		}
	}
}
func TestAnalyzeFakeBinary(t *testing.T) {
	dir := t.TempDir()
	bin := filepath.Join(dir, "claude")
	args := filepath.Join(dir, "args")
	input := filepath.Join(dir, "input")
	cwd := filepath.Join(dir, "cwd")
	script := `#!/bin/sh
printf '%s\n' "$@" > "$ARGS"
pwd > "$CWD"
cat > "$INPUT"
printf '%s\n' '{"structured_output":{"one_line":"concrete result"},"total_cost_usd":0.12}'
`
	os.WriteFile(bin, []byte(script), 0700)
	n := &Node{
		Config: Config{
			DataDir: dir,
			Agents: []Profile{
				{
					Name: "team",
					Kind: "claude",
					Bin:  bin,
					Env:  map[string]string{"ARGS": args, "INPUT": input, "CWD": cwd},
				},
			},
		},
	}
	v, err := n.rpc(
		context.Background(),
		"analyze",
		proto.Raw(
			map[string]any{
				"agent":       "team",
				"model":       "sonnet",
				"system":      "system instruction",
				"input":       "input evidence",
				"json_schema": map[string]any{"type": "object"},
			},
		),
	)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(proto.Raw(v)), `"cost_usd":0.12`) {
		t.Fatal(v)
	}
	a, _ := os.ReadFile(args)
	for _, want := range []string{
		"--no-session-persistence\n",
		"--tools\n\n",
		"--strict-mcp-config\n",
		"--json-schema\n",
		"--model\nsonnet",
		"--system-prompt\nsystem instruction",
	} {
		if !strings.Contains(string(a), want) {
			t.Fatalf("missing %q in %s", want, a)
		}
	}
	b, _ := os.ReadFile(input)
	if string(b) != "input evidence" {
		t.Fatal(string(b))
	}
	b, _ = os.ReadFile(cwd)
	if strings.TrimSpace(string(b)) != n.analysisDir() {
		t.Fatal(string(b))
	}
	for _, tc := range []struct {
		output string
		bad    bool
	}{
		{`{"result":"{\"ok\":true}"}`, false},
		{`{"result":"not json"}`, true},
		{`{"is_error":true,"result":"failed"}`, true},
	} {
		os.WriteFile(
			bin,
			[]byte("#!/bin/sh\ncat >/dev/null\nprintf '%s\\n' '"+tc.output+"'\n"),
			0700,
		)
		_, err = n.rpc(
			context.Background(),
			"analyze",
			proto.Raw(
				map[string]any{"agent": "team", "json_schema": map[string]string{"type": "object"}},
			),
		)
		if (err != nil) != tc.bad {
			t.Fatalf("%s: %v", tc.output, err)
		}
	}
}

func TestKnowledgeMCPBridge(t *testing.T) {
	bridge, err := newPermissionBridge(func(json.RawMessage) {})
	if err != nil {
		t.Fatal(err)
	}
	defer bridge.Close()
	calls := make(chan string, 1)
	bridge.hub = func(method string, params json.RawMessage) (any, error) {
		if method == "slack_enabled" || method == "web_enabled" {
			return false, nil
		}
		calls <- method
		if method != "related_chats" || !strings.Contains(string(params), "workstream") {
			t.Fatalf("call %s %s", method, params)
		}
		return []map[string]string{{"title": "Other tab"}}, nil
	}
	input := `{"jsonrpc":"2.0","id":1,"method":"tools/list"}` + "\n" +
		`{"jsonrpc":"2.0","id":2,"method":"tools/call",` +
		`"params":{"name":"related_chats","arguments":{"scope":"workstream"}}}` + "\n"
	var output strings.Builder
	if err = ServePermissionMCP(strings.NewReader(input), &output, bridge.path); err != nil {
		t.Fatal(err)
	}
	if len(calls) != 1 || !strings.Contains(output.String(), "Other tab") {
		t.Fatal(output.String())
	}
	for _, name := range []string{
		"approve",
		"remember",
		"read_memory",
		"search_memory",
		"related_chats",
		"read_chat",
		"search_chats",
		"share_note",
		"workstream_digest",
		"ticket_digest",
		"add_todo",
		"list_todos",
		"complete_todo",
		"list_tools",
		"get_tool",
		"save_tool",
	} {
		if !strings.Contains(output.String(), `"name":"`+name+`"`) {
			t.Fatalf("missing tool %s", name)
		}
	}
}

func TestHistoryListsRepositoriesWithoutChats(t *testing.T) {
	root := t.TempDir()
	config := filepath.Join(root, "profile")
	os.MkdirAll(filepath.Join(config, "projects"), 0700)
	repos := filepath.Join(root, "repos")
	os.MkdirAll(filepath.Join(repos, "newstore-catalog-service", ".git"), 0700)
	os.MkdirAll(filepath.Join(repos, "aptos-orders-api", ".git"), 0700)
	os.MkdirAll(filepath.Join(repos, "secret-project", ".git"), 0700)
	os.MkdirAll(filepath.Join(repos, ".hidden", ".git"), 0700)
	os.MkdirAll(filepath.Join(repos, "Desktop"), 0700)
	os.WriteFile(filepath.Join(repos, "file"), []byte("x"), 0600)
	os.Symlink(root, filepath.Join(repos, "outside"))
	n := &Node{
		Config: Config{
			AllowedRoots: []string{repos},
			Agents: []Profile{
				{Name: "team", Kind: "claude", Env: map[string]string{"CLAUDE_CONFIG_DIR": config}},
			},
		},
	}
	v, err := n.knowledgeRPC(
		context.Background(),
		"history.list",
		proto.Raw(map[string]any{"agent": "team", "roots": []string{repos}}),
	)
	if err != nil {
		t.Fatal(err)
	}
	var listing struct {
		Repos       []string
		Transcripts []Transcript
	}
	json.Unmarshal(proto.Raw(v), &listing)
	if len(listing.Transcripts) != 0 || len(listing.Repos) != 2 ||
		filepath.Base(listing.Repos[0]) != "aptos-orders-api" ||
		filepath.Base(listing.Repos[1]) != "newstore-catalog-service" {
		t.Fatalf("listing: %s", proto.Raw(v))
	}
}

func TestAnalyzeReturnsCLIErrorDetails(t *testing.T) {
	dir := t.TempDir()
	bin := filepath.Join(dir, "claude")
	n := &Node{
		Config: Config{DataDir: dir, Agents: []Profile{{Name: "team", Kind: "claude", Bin: bin}}},
	}
	for _, tc := range []struct{ script, want string }{
		{
			`printf '%s\n' '{"is_error":true,"result":"Session limit resets 1:30pm ` +
				`(America/Panama)"}'; exit 1`,
			"Session limit resets 1:30pm (America/Panama)",
		},
		{`printf '%s\n' '{"result":"usage limit"}'; exit 1`, "usage limit"},
		{`printf '%s\n' '{"is_error":true,"result":"rate limit"}'`, "rate limit"},
		{`echo 'stderr diagnostic' >&2; exit 1`, "stderr diagnostic"},
	} {
		if err := os.WriteFile(
			bin, []byte("#!/bin/sh\ncat >/dev/null\n"+tc.script+"\n"), 0700,
		); err != nil {
			t.Fatal(err)
		}
		_, err := n.rpc(
			context.Background(),
			"analyze",
			proto.Raw(
				map[string]any{"agent": "team", "json_schema": map[string]string{"type": "object"}},
			),
		)
		if err == nil || !strings.Contains(err.Error(), tc.want) {
			t.Fatalf("wanted %q, got %v", tc.want, err)
		}
	}
}

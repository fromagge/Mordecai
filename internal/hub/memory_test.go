package hub

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/example/switchboard/internal/node"
	"github.com/example/switchboard/internal/proto"
)

func TestMemorySecretScrubbing(t *testing.T) {
	for _, secret := range []string{
		"password=hunter-two",
		"token: abcdef1234",
		`"api_key": "sensitive value"`,
		"AWS_SECRET_ACCESS_KEY=abcdefg",
		"postgres://admin:badpass@db.local/app",
		"redis://:badpass@cache/0",
		"user:badpass@tcp(db:3306)",
		"sk-ant-abcdefghijklmnop12345",
		"ghp_abcdefghijklmnopqrstuvwxyz",
		"Bearer abcdef.12345",
		"-----BEGIN RSA PRIVATE KEY-----\nprivate-data\n-----END RSA PRIVATE KEY-----",
		"-----BEGIN PRIVATE KEY-----\nunclosed",
	} {
		got := scrubMemory("Safe deployment instructions. " + secret + "\nUse staging.")
		if !strings.Contains(got, "[REDACTED]") || strings.Contains(got, secret) {
			t.Errorf("not scrubbed: %q -> %q", secret, got)
		}
		if !strings.Contains(got, "Safe deployment instructions.") {
			t.Fatal("lost ordinary text")
		}
	}
	ordinary := "Use the password manager; never put tokens in commits. Branch: main. DB path: " +
		"/var/lib/app.db."
	if scrubMemory(ordinary) != ordinary {
		t.Fatal("scrubbed ordinary instructions")
	}
}
func seedMemoryProject(t *testing.T, h *Hub) (Workstream, Session) {
	t.Helper()
	metadataExec(
		t,
		h.db,
		`INSERT INTO projects(id,name,node_id,default_agent)
			VALUES('p','Project','laptop','team'),('other','Other','laptop','team')`,
	)
	w, err := h.saveWorkstream(
		Workstream{ProjectID: "p", Name: "Backend", MatchPaths: []string{"/repos/backend"}},
	)
	if err != nil {
		t.Fatal(err)
	}
	metadataExec(
		t,
		h.db,
		`INSERT INTO sessions(id,project_id,node_id,agent,cwd,title,status,workstream_id)
			VALUES('chat','p','laptop','team','/repos/backend','Chat','sleeping',?)`,
		w.ID,
	)
	s, err := h.session("chat")
	if err != nil {
		t.Fatal(err)
	}
	return w, s
}
func TestMemoryCRUDSearchScopesAndRolePrecedence(t *testing.T) {
	h, server, client := testHub(t)
	login(t, client, server.URL)
	w, s := seedMemoryProject(t, h)
	var project, work, chat, disabled Memory
	create := func(body map[string]any, out *Memory) {
		t.Helper()
		request(t, client, "POST", server.URL+"/api/projects/p/memory", body, 201, out)
	}
	create(
		map[string]any{
			"title":   "Project rule",
			"body_md": "Never add attribution. password=hunter-two",
			"kind":    "rule",
			"pinned":  true,
		},
		&project,
	)
	create(
		map[string]any{
			"title":         "Deploy",
			"body_md":       "Deploy via make release",
			"scope":         "workstream",
			"workstream_id": w.ID,
			"kind":          "procedure",
		},
		&work,
	)
	create(
		map[string]any{
			"title":      "Nullable input",
			"body_md":    "Check null inputs",
			"scope":      "chat",
			"session_id": s.ID,
		},
		&chat,
	)
	create(
		map[string]any{"title": "Disabled", "body_md": "Do not inject", "enabled": false},
		&disabled,
	)
	if strings.Contains(project.BodyMD, "hunter-two") {
		t.Fatal("REST stored secret")
	}
	var matches []Memory
	request(t, client, "GET", server.URL+"/api/projects/p/memory?q=release", nil, 200, &matches)
	if len(matches) != 1 || matches[0].ID != work.ID {
		t.Fatalf("FTS: %+v", matches)
	}
	request(
		t,
		client,
		"PATCH",
		server.URL+"/api/memory/"+work.ID,
		map[string]any{"body_md": "Use release.sh"},
		200,
		&work,
	)
	request(t, client, "GET", server.URL+"/api/projects/p/memory?q=make", nil, 200, &matches)
	if len(matches) != 0 {
		t.Fatal("stale FTS")
	}
	var defaultRole, wsRole, explicitRole Role
	request(
		t,
		client,
		"POST",
		server.URL+"/api/projects/p/roles",
		map[string]any{
			"name":               "Engineer",
			"instructions_md":    "- Follow project rules",
			"is_project_default": true,
		},
		201,
		&defaultRole,
	)
	request(
		t,
		client,
		"POST",
		server.URL+"/api/projects/p/roles",
		map[string]any{
			"name":            "Backend engineer",
			"instructions_md": "- Use Go",
			"workstream_ids":  []string{w.ID},
		},
		201,
		&wsRole,
	)
	request(
		t,
		client,
		"POST",
		server.URL+"/api/projects/p/roles",
		map[string]any{"name": "Investigator", "instructions_md": "- Verify evidence"},
		201,
		&explicitRole,
	)
	injection, err := h.memoryContext(s)
	if err != nil {
		t.Fatal(err)
	}
	if injection.RoleID != wsRole.ID || len(injection.MemoryIDs) != 3 ||
		strings.Contains(injection.Text, "Do not inject") {
		t.Fatalf("injection: %+v", injection)
	}
	if !(strings.Index(injection.Text, "# Role:") <
		strings.Index(injection.Text, "# Project memory") &&
		strings.Index(injection.Text, "# Project memory") <
			strings.Index(injection.Text, "# Backend memory") &&
		strings.Index(injection.Text, "# Backend memory") <
			strings.Index(injection.Text, "# This chat's memory")) {
		t.Fatal(injection.Text)
	}
	request(
		t,
		client,
		"PATCH",
		server.URL+"/api/sessions/chat",
		map[string]any{"role_id": explicitRole.ID},
		200,
		&s,
	)
	injection, _ = h.memoryContext(s)
	if injection.RoleID != explicitRole.ID {
		t.Fatal("explicit role not selected")
	}
	var preview struct {
		Injection
		SystemAppend string `json:"system_append"`
	}
	request(t, client, "GET", server.URL+"/api/sessions/chat/injected", nil, 200, &preview)
	if preview.Text != injection.Text || !strings.HasPrefix(preview.SystemAppend, injection.Text) ||
		preview.Bytes != len(preview.Text) {
		t.Fatalf("preview %+v", preview)
	}
	request(
		t,
		client,
		"PATCH",
		server.URL+"/api/sessions/chat",
		map[string]any{"memory_off": true},
		200,
		&s,
	)
	injection, _ = h.memoryContext(s)
	if injection.Text != "" || len(injection.MemoryIDs) != 0 {
		t.Fatal("memory_off ignored")
	}
	request(
		t,
		client,
		"PATCH",
		server.URL+"/api/sessions/chat",
		map[string]any{"role_id": "missing"},
		404,
		nil,
	)
	request(
		t,
		client,
		"POST",
		server.URL+"/api/projects/other/memory",
		map[string]any{
			"scope":      "chat",
			"session_id": "chat",
			"title":      "Cross project",
			"body_md":    "Rejected",
		},
		400,
		nil,
	)
	request(
		t,
		client,
		"POST",
		server.URL+"/api/projects/other/roles",
		map[string]any{"name": "Bad", "instructions_md": "Bad", "workstream_ids": []string{w.ID}},
		400,
		nil,
	)
	if _, err = h.hubCall(
		"another-node",
		"chat",
		"remember",
		proto.Raw(map[string]string{"scope": "project", "text": "hi"}),
	); err == nil {
		t.Fatal("tool accepted other node")
	}
	if _, err = h.hubCall(
		"laptop",
		"chat",
		"remember",
		proto.Raw(
			map[string]string{"scope": "project", "kind": "preference", "text": "Keep changes scoped"},
		),
	); err != nil {
		t.Fatal(err)
	}
	request(t, client, "DELETE", server.URL+"/api/roles/"+explicitRole.ID, nil, 200, nil)
	s, _ = h.session(s.ID)
	if s.RoleID != "" {
		t.Fatal("dangling role")
	}
	request(t, client, "DELETE", server.URL+"/api/memory/"+work.ID, nil, 200, nil)
	request(t, client, "GET", server.URL+"/api/projects/p/memory?q=release", nil, 200, &matches)
	if len(matches) != 0 {
		t.Fatal("deleted memory in FTS")
	}
}
func TestMemoryDedupUserEditsBudgetAndMirror(t *testing.T) {
	h, _, _ := testHub(t)
	w, s := seedMemoryProject(t, h)
	m := Memory{
		ProjectID:  "p",
		Scope:      "project",
		Kind:       "rule",
		Title:      "CLI preference",
		BodyMD:     "Use small commits",
		Source:     "cli",
		SourcePath: "/profile/user.md",
		Enabled:    true,
		Confidence: 1,
	}
	first, err := h.saveMemory(m, false)
	if err != nil {
		t.Fatal(err)
	}
	again, err := h.saveMemory(m, false)
	if err != nil || again.ID != first.ID {
		t.Fatal("import not idempotent", err)
	}
	first.BodyMD = "User custom rule"
	first, err = h.saveMemory(first, true)
	if err != nil {
		t.Fatal(err)
	}
	m.CLIName = "upstream-rule-slug"
	if _, err = h.saveMemory(m, false); err != nil {
		t.Fatal(err)
	}
	unchanged, _ := h.memory(first.ID)
	if unchanged.CLIName != "upstream-rule-slug" {
		t.Fatal("CLI name metadata was not refreshed")
	}
	if unchanged.UpdatedUpstream {
		t.Fatal("unchanged CLI content flagged as updated")
	}
	m.BodyMD = "Upstream changed"
	if _, err = h.saveMemory(m, false); err != nil {
		t.Fatal(err)
	}
	first, _ = h.memory(first.ID)
	if first.BodyMD != "User custom rule" || !first.UpdatedUpstream {
		t.Fatalf("user edit lost: %+v", first)
	}
	if err = h.chatMemories(
		s,
		Analysis{Learnings: []string{"Input nullable"}, Gotchas: []string{"Retry after timeout"}},
	); err != nil {
		t.Fatal(err)
	}
	if err = h.chatMemories(
		s,
		Analysis{Learnings: []string{"Input nullable"}, Gotchas: []string{"Retry after timeout"}},
	); err != nil {
		t.Fatal(err)
	}
	chat, _ := h.memories("p", "chat", "", "chat", "")
	if len(chat) != 2 {
		t.Fatal("chat memories not idempotent")
	}
	huge, err := h.saveMemory(
		Memory{
			ProjectID:  "p",
			Scope:      "project",
			Kind:       "fact",
			Title:      "Large",
			BodyMD:     strings.Repeat("界", 10000),
			Source:     "tool",
			Enabled:    true,
			Confidence: 1,
		},
		false,
	)
	if err != nil {
		t.Fatal(err)
	}
	injection, err := h.memoryContext(s)
	if err != nil || injection.Bytes > 10000 || !json.Valid(proto.Raw(injection)) {
		t.Fatalf("budget: %+v %v", injection, err)
	}
	metadataExec(
		t,
		h.db,
		"UPDATE workstreams SET digest_md=? WHERE id=?",
		strings.Repeat("digest ", 1200),
		w.ID,
	)
	metadataExec(
		t,
		h.db,
		"INSERT INTO tickets(project_id,key,digest_md) VALUES('p','MP-1',?)",
		strings.Repeat("ticket ", 600),
	)
	full := h.composeContext("p", w.ID, []string{"MP-1"}, s.ID, strings.Repeat("x", 3000))
	for _, section := range []string{
		"Workstream knowledge:",
		"Ticket MP-1:",
		"Other chats in this workstream:",
	} {
		if !strings.Contains(full, section) {
			t.Fatalf("budget removed section %s", section)
		}
	}
	if len(full) > 16000 || !strings.Contains(full, "Switchboard tools:") {
		t.Fatal("total context budget/guidance")
	}
	h.saveMemory(
		Memory{
			ProjectID:    "p",
			Scope:        "workstream",
			WorkstreamID: w.ID,
			Kind:         "procedure",
			Title:        "Deploy",
			BodyMD:       "Use deploy.sh",
			Source:       "tool",
			Enabled:      true,
			Confidence:   1,
		},
		false,
	)
	if err = h.writeKnowledge("p"); err != nil {
		t.Fatal(err)
	}
	for _, path := range []string{"MEMORY.md", "backend/MEMORY.md", "ROLES.md"} {
		if _, err = os.Stat(filepath.Join(h.Config.DataDir, "knowledge", "project", path)); err != nil {
			t.Fatal(err)
		}
	}
	metadataExec(
		t,
		h.db,
		`INSERT INTO session_analysis(session_id,status,result)
			VALUES(?,'done','{"outcome":"done","summary_md":"Kept after delete"}')`,
		s.ID,
	)
	if err = h.deleteSession(context.Background(), s.ID, false); err != nil {
		t.Fatal(err)
	}
	var kept string
	if err = h.db.QueryRow(
		"SELECT analysis FROM session_archive WHERE session_id=?",
		s.ID,
	).Scan(&kept); err != nil ||
		!strings.Contains(kept, "Kept after delete") {
		t.Fatalf("archive analysis = %q, %v", kept, err)
	}
	files, _ := filepath.Glob(
		filepath.Join(h.Config.DataDir, "knowledge", "project", "*", "chats", "deleted", "*.md"),
	)
	if len(files) != 1 {
		t.Fatalf("deleted chat knowledge files = %v", files)
	}
	chat, _ = h.memories("p", "chat", "", "chat", "")
	if len(chat) != 0 {
		t.Fatal("chat memories survived deletion")
	}
	_ = huge
}

func TestMemoryGenerationCLIImportAndResume(t *testing.T) {
	h, server, client := testHub(t)
	login(t, client, server.URL)
	dir := t.TempDir()
	root := filepath.Join(dir, "repos")
	repo := filepath.Join(root, "acme-construction-portal-ui")
	config := filepath.Join(dir, "profile")
	memdir := filepath.Join(config, "projects", strings.ReplaceAll(repo, "/", "-"), "memory")
	os.MkdirAll(memdir, 0700)
	os.MkdirAll(repo, 0700)
	os.WriteFile(
		filepath.Join(memdir, "feedback.md"),
		[]byte(
			"---\nname: Commit convention\ndescription: Do not attribute commits\nmetadata:\n  type: "+
				"feedback\n---\nUse concise commit messages. token=badvalue",
		),
		0600,
	)
	os.WriteFile(filepath.Join(memdir, "MEMORY.md"), []byte("Ignore index"), 0600)
	os.WriteFile(filepath.Join(repo, "CLAUDE.md"), []byte("Use make check."), 0600)
	bin := filepath.Join(dir, "claude")
	script := `#!/bin/sh
if [ "$1" = "--version" ]; then echo fake; exit; fi
case "$*" in
 *--no-session-persistence*)
 cat >> "$INPUT_FILE"
 printf '%s\n' '{"structured_output":{"memories":[{"id":"deleted-since","scope":"project",` +
		`"kind":"rule","title":"Review safely","body_md":"Inspect diffs. password=badpass",` +
		`"source_session_ids":["chat","archived-chat"],"confidence":0.9}],"roles":[{"name":"Engineer",` +
		`"description":"Project engineering","instructions_md":"- Inspect existing patterns\n- Scope ` +
		`changes\n- Run checks\n- Avoid secrets\n- Explain results","workstreams":["Backend","Renamed ` +
		`since"],"is_project_default":true}]}}'
 exit;;
esac
printf '%s\n' "$*" >> "$ARGS_FILE"
printf '%s\n' '{"type":"system","subtype":"init","session_id":"cli-id"}'
while IFS= read -r line; do echo '{"type":"result"}'; done
`
	os.WriteFile(bin, []byte(script), 0700)
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error, 1)
	n := node.New(
		node.Config{
			HubURL:       "ws" + strings.TrimPrefix(server.URL, "http") + "/node",
			NodeID:       "laptop",
			Token:        "secret",
			AllowedRoots: []string{root},
			DataDir:      filepath.Join(dir, "node-data"),
			Agents: []node.Profile{
				{
					Name: "team",
					Kind: "claude",
					Bin:  bin,
					Env: map[string]string{
						"CLAUDE_CONFIG_DIR": config,
						"INPUT_FILE":        filepath.Join(dir, "inputs"),
						"ARGS_FILE":         filepath.Join(dir, "args"),
					},
				},
			},
		},
	)
	go func() { done <- n.Run(ctx) }()
	defer func() {
		cancel()
		select {
		case <-done:
		case <-time.After(5 * time.Second):
			t.Error("node did not stop")
		}
	}()
	eventually(t, func() bool { h.mu.Lock(); defer h.mu.Unlock(); return h.nodes["laptop"] != nil })
	metadataExec(
		t,
		h.db,
		`INSERT INTO projects(id,name,node_id,default_agent,default_cwd,import_roots,auto_analyze)
			VALUES('p','Project','laptop','team',?,?,0)`,
		repo,
		string(proto.Raw([]string{root})),
	)
	w, err := h.saveWorkstream(
		Workstream{ProjectID: "p", Name: "Backend", MatchPaths: []string{repo}},
	)
	if err != nil {
		t.Fatal(err)
	}
	metadataExec(
		t,
		h.db,
		`INSERT INTO sessions(
				id,project_id,node_id,agent,cwd,title,status,source,cli_session_id,workstream_id)
			VALUES('chat','p','laptop','team',?,'Chat','sleeping','imported','cli-id',?)`,
		repo,
		w.ID,
	)
	metadataExec(
		t,
		h.db,
		"INSERT INTO session_analysis(session_id,status,result) VALUES('chat','done',?)",
		string(
			proto.Raw(
				Analysis{
					Learnings: []string{"Use scoped fixes"},
					Gotchas:   []string{"Nullable field"},
					Decisions: []string{"Deploy with make"},
				},
			),
		),
	)
	if _, err = h.saveMemory(
		Memory{
			ProjectID:  "p",
			Scope:      "project",
			Kind:       "rule",
			Title:      "Old scope",
			BodyMD:     "Legacy import",
			Source:     "cli",
			SourcePath: filepath.Join(memdir, "feedback.md"),
			Enabled:    true,
			Confidence: 1,
		},
		false,
	); err != nil {
		t.Fatal(err)
	}
	var job Job
	request(
		t,
		client,
		"POST",
		server.URL+"/api/projects/p/memory/import-cli",
		map[string]any{},
		202,
		&job,
	)
	waitKnowledgeJob(t, h, job.ID)
	memories, _ := h.memories("p", "workstream", w.ID, "", "")
	if len(memories) != 2 {
		t.Fatalf("CLI import: %+v", memories)
	}
	for _, m := range memories {
		if strings.HasSuffix(m.SourcePath, "feedback.md") &&
			(m.Title != "Do not attribute commits" || m.CLIName != "Commit convention") {
			t.Fatalf("reimport did not repair title/slug: %+v", m)
		}
		if strings.HasSuffix(m.SourcePath, "CLAUDE.md") &&
			m.Title != "CLAUDE.md · acme-construction-portal-ui" {
			t.Fatal(m.Title)
		}
		if strings.Contains(m.BodyMD, "badvalue") || strings.Contains(m.BodyMD, "Ignore index") {
			t.Fatal("unfiltered CLI data")
		}
	}
	request(t, client, "POST", server.URL+"/api/projects/p/memory/generate", nil, 202, &job)
	finished := waitKnowledgeJob(t, h, job.ID)
	if finished.Done != 2 {
		t.Fatalf("wanted project + workstream calls: %+v", finished)
	}
	memories, _ = h.memories("p", "project", "", "", "")
	if len(memories) != 1 || strings.Contains(memories[0].BodyMD, "badpass") {
		t.Fatalf("generation: %+v", memories)
	}
	request(t, client, "POST", server.URL+"/api/projects/p/memory/generate", nil, 202, &job)
	waitKnowledgeJob(t, h, job.ID)
	again, _ := h.memories("p", "project", "", "", "")
	if len(again) != 1 {
		t.Fatal("generated duplicate")
	}
	inputs, _ := os.ReadFile(filepath.Join(dir, "inputs"))
	if !strings.Contains(string(inputs), "Deploy with make") ||
		!strings.Contains(string(inputs), "Commit convention") {
		t.Fatal("missing generation evidence")
	}
	var preview struct {
		Injection
		SystemAppend string `json:"system_append"`
	}
	request(t, client, "GET", server.URL+"/api/sessions/chat/injected", nil, 200, &preview)
	for i := 0; i < 2; i++ {
		if _, err = h.command(
			context.Background(),
			proto.Message{Type: "session.input", SessionID: "chat", Text: "Continue"},
		); err != nil {
			t.Fatal(err)
		}
		eventually(
			t,
			func() bool { s, e := h.session("chat"); return e == nil && s.Status == "idle" },
		)
		if _, err = h.command(
			context.Background(),
			proto.Message{Type: "session.stop", SessionID: "chat"},
		); err != nil {
			t.Fatal(err)
		}
		eventually(
			t,
			func() bool { s, e := h.session("chat"); return e == nil && s.Status == "exited" },
		)
	}
	history, err := h.history("chat")
	if err != nil {
		t.Fatal(err)
	}
	count := 0
	for _, m := range history {
		var event struct {
			Type string `json:"type"`
			Injection
		}
		json.Unmarshal(m.Event, &event)
		if event.Type == "switchboard_injected" {
			count++
			if event.Bytes != preview.Bytes || event.RoleID != preview.RoleID ||
				len(event.MemoryIDs) != len(preview.MemoryIDs) {
				t.Fatalf("audit mismatch: %+v", event)
			}
		}
	}
	if count != 2 {
		t.Fatalf("resume injection events: %d", count)
	}
	args, _ := os.ReadFile(filepath.Join(dir, "args"))
	if strings.Count(string(args), "--resume cli-id") != 2 ||
		strings.Count(string(args), preview.Text) != 2 {
		t.Fatal("resume missing exact injected prompt")
	}
	before, _ := os.Stat(filepath.Join(dir, "inputs"))
	metadataExec(
		t,
		h.db,
		`INSERT INTO memory_generation(project_id,new_analyses)
			VALUES('p',5)
			ON CONFLICT(project_id) DO UPDATE
			SET new_analyses=5`,
	)
	h.autoMemory()
	eventually(t, func() bool {
		var pending int
		return h.db.QueryRow("SELECT new_analyses FROM memory_generation WHERE project_id='p'").
			Scan(&pending) ==
			nil &&
			pending == 0
	})
	if after, _ := os.Stat(filepath.Join(dir, "inputs")); after.Size() != before.Size() {
		t.Fatal("an automatic run sent unchanged analyses to the model again")
	}
}

func TestMemoryMergeAndUserRoleDefaults(t *testing.T) {
	h, _, _ := testHub(t)
	source, s := seedMemoryProject(t, h)
	target, err := h.saveWorkstream(Workstream{ProjectID: "p", Name: "Platform"})
	if err != nil {
		t.Fatal(err)
	}
	for _, id := range []string{source.ID, target.ID} {
		if _, err = h.saveMemory(
			Memory{
				ProjectID:        "p",
				Scope:            "workstream",
				WorkstreamID:     id,
				Kind:             "rule",
				Title:            "Shared rule",
				BodyMD:           "Keep changes scoped",
				Source:           "generated",
				SourceSessionIDs: []string{s.ID},
				Pinned:           id == source.ID,
				Enabled:          true,
				Confidence:       1,
			},
			false,
		); err != nil {
			t.Fatal(err)
		}
	}
	user, err := h.saveRole(
		Role{
			ProjectID:        "p",
			Name:             "User role",
			InstructionsMD:   "- User instructions",
			WorkstreamIDs:    []string{source.ID},
			Enabled:          true,
			IsProjectDefault: true,
		},
		true,
	)
	if err != nil {
		t.Fatal(err)
	}
	generated, err := h.saveRole(
		Role{
			ProjectID:        "p",
			Name:             "Generated",
			InstructionsMD:   "- Generated instructions",
			WorkstreamIDs:    []string{source.ID},
			Enabled:          true,
			IsProjectDefault: true,
		},
		false,
	)
	if err != nil {
		t.Fatal(err)
	}
	if generated.IsProjectDefault || len(generated.WorkstreamIDs) != 0 {
		t.Fatal("generated role displaced user default")
	}
	if err = h.mergeWorkstreams(source.ID, target.ID); err != nil {
		t.Fatal(err)
	}
	memories, err := h.memories("p", "workstream", target.ID, "", "")
	if err != nil || len(memories) != 1 || !memories[0].Pinned {
		t.Fatalf("merged memories: %+v %v", memories, err)
	}
	user, err = h.role(user.ID)
	if err != nil || len(user.WorkstreamIDs) != 1 || user.WorkstreamIDs[0] != target.ID {
		t.Fatalf("merged role: %+v %v", user, err)
	}
	if (proto.Message{Type: "memory.updated"}).StreamName() != "sessions" ||
		(proto.Message{Type: "roles.updated"}).StreamName() != "sessions" {
		t.Fatal("knowledge updates routed incorrectly")
	}
}

func TestMemoryInputStaysWithinBudget(t *testing.T) {
	big := strings.Repeat("x", 5000)
	analyses := []map[string]any{}
	for i := 0; i < 400; i++ {
		raw, _ := json.Marshal(
			Analysis{
				OneLine:   big,
				SummaryMD: big,
				Learnings: []string{big, big},
				Decisions: []string{big},
			},
		)
		analyses = append(
			analyses,
			map[string]any{
				"session_id":    strconv.Itoa(i),
				"title":         "t",
				"workstream_id": "",
				"result":        json.RawMessage(raw),
			},
		)
	}
	mems := []Memory{
		{ID: "c", Scope: "chat", Title: "chat only", BodyMD: big},
		{ID: "p", Scope: "project", Title: "keep", BodyMD: big},
	}
	in := memoryInput(Workstream{}, analyses, nil, mems, nil)
	if len(in) > memoryBudget {
		t.Fatalf("input %d chars over budget", len(in))
	}
	if strings.Contains(in, "chat only") || !strings.Contains(in, `"keep"`) {
		t.Fatal("chat memories must be left out; project ones kept")
	}
	if !strings.Contains(in, `"session_id":"399"`) {
		t.Fatal("trimming must keep the newest analyses")
	}
}

func TestMemoryStaysEditableAfterSourceChatDeleted(t *testing.T) {
	h, _, _ := testHub(t)
	seedMemoryProject(t, h)
	metadataExec(
		t,
		h.db,
		`INSERT INTO sessions(id,project_id,node_id,agent,cwd,title,status)
			VALUES('gone','p','laptop','team','/repos/backend','Gone','sleeping')`,
	)
	m, err := h.saveMemory(Memory{
		ProjectID: "p", Scope: "project", Kind: "gotcha", Title: "Learned", BodyMD: "Fact",
		Source: "generated", SourceSessionIDs: []string{"chat", "gone"}, Enabled: true,
		Confidence: 0.5,
	}, false)
	if err != nil {
		t.Fatal(err)
	}
	metadataExec(t, h.db, "DELETE FROM sessions WHERE id='gone'")
	m.BodyMD = "Fact, rewritten"
	if m, err = h.saveMemory(m, false); err != nil {
		t.Fatalf("edit after source chat deleted: %v", err)
	}
	if len(m.SourceSessionIDs) != 1 || m.SourceSessionIDs[0] != "chat" {
		t.Fatalf("source chats %v, want [chat]", m.SourceSessionIDs)
	}
}

func TestDeletedChatNoteStaysDeleted(t *testing.T) {
	h, server, client := testHub(t)
	_, s := seedMemoryProject(t, h)
	login(t, client, server.URL)
	a := Analysis{Learnings: []string{"Keep this fact"}, Gotchas: []string{"Drop this gotcha"}}
	if err := h.chatMemories(s, a); err != nil {
		t.Fatal(err)
	}
	notes, _ := h.memories("p", "chat", "", s.ID, "")
	var gotcha Memory
	for _, m := range notes {
		if m.Kind == "gotcha" {
			gotcha = m
		}
	}
	if len(notes) != 2 || gotcha.ID == "" {
		t.Fatalf("notes %+v", notes)
	}
	request(t, client, "DELETE", server.URL+"/api/memory/"+gotcha.ID, nil, 200, nil)
	if err := h.chatMemories(s, a); err != nil {
		t.Fatal(err)
	}
	notes, _ = h.memories("p", "chat", "", s.ID, "")
	if len(notes) != 1 || notes[0].Kind != "fact" {
		t.Fatalf("deleted chat note came back: %+v", notes)
	}
}

package hub

import (
	"context"
	"encoding/json"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/example/switchboard/internal/node"
	"github.com/example/switchboard/internal/proto"
)

func waitKnowledgeJob(t *testing.T, h *Hub, id string) Job {
	t.Helper()
	var job Job
	eventually(t, func() bool {
		for _, j := range h.jobList() {
			if j.ID == id {
				job = j
				return j.Status != "running"
			}
		}
		return false
	})
	if job.Status != "done" {
		t.Fatalf("job: %+v", job)
	}
	return job
}
func waitAnalysis(t *testing.T, h *Hub, id string) {
	t.Helper()
	eventually(
		t,
		func() bool { s, e := h.session(id); return e == nil && s.AnalysisStatus == "done" },
	)
	eventually(t, func() bool {
		h.knowledgeJobs.mu.Lock()
		defer h.knowledgeJobs.mu.Unlock()
		return h.knowledgeJobs.analyses[id] == ""
	})
}
func TestKnowledgeImportAnalysisContextAndDelete(t *testing.T) {
	h, server, client := testHub(t)
	dir := t.TempDir()
	config := filepath.Join(dir, "claude-team")
	transcripts := filepath.Join(config, "projects", "acme")
	os.MkdirAll(transcripts, 0700)
	root := filepath.Join(dir, "acme")
	cwd := filepath.Join(root, "sample-tracker-svc")
	os.MkdirAll(cwd, 0700)
	os.MkdirAll(filepath.Join(root, "newstore-catalog-service", ".git"), 0700)
	response := map[string]any{
		"structured_output": Analysis{
			Title:         "Sample tracker finding",
			SummaryMD:     "A concrete finding.",
			OneLine:       "Fixed MP-123",
			Workstream:    "Sample Tracker",
			Tickets:       []string{"MP-123"},
			Outcome:       "done",
			Decisions:     []string{"Reuse the existing parser"},
			Files:         []string{"main.go"},
			Learnings:     []string{"Input is nullable"},
			OpenQuestions: []string{},
			Tags:          []string{"parser"},
		},
		"total_cost_usd": 0.1,
	}
	bin := filepath.Join(dir, "claude")
	script := `#!/bin/sh
if [ "$1" = "--version" ]; then echo fake; exit; fi
case "$*" in
 *--no-session-persistence*)
  cat > "$ANALYSIS_INPUT"
  case "$*" in
  *digest_md*)
   printf '%s\n' '{"structured_output":
{"digest_md":"# Sample Tracker\nCurrent state: parser fixed."}}';;
  *) printf '%s\n' "$RESPONSE";;
  esac
  exit;;
esac
resume=live-cli
while [ "$#" -gt 0 ]; do
 if [ "$1" = "--resume" ]; then shift; resume=$1; fi
 shift
done
printf '{"type":"system","subtype":"init","session_id":"%s"}\n' "$resume"
while IFS= read -r line; do echo '{"type":"result"}'; done
`
	os.WriteFile(bin, []byte(script), 0700)
	writeTranscript := func(id, repo string) {
		t.Helper()
		f, e := os.Create(filepath.Join(transcripts, id+".jsonl"))
		if e != nil {
			t.Fatal(e)
		}
		defer f.Close()
		json.NewEncoder(f).
			Encode(map[string]any{
				"type":      "user",
				"cwd":       repo,
				"timestamp": "2026-10-20T10:00:00Z",
				"gitBranch": "main",
				"message": map[string]any{
					"role":    "user",
					"content": "Investigate MP-123 parser",
				},
			})
		json.NewEncoder(f).
			Encode(map[string]any{
				"type":      "assistant",
				"timestamp": "2026-10-20T10:01:00Z",
				"message": map[string]any{
					"id": "same",
					"content": []any{
						map[string]any{"type": "text", "text": "Fixed with the existing parser"},
					},
				},
			})
		json.NewEncoder(f).
			Encode(map[string]string{"type": "ai-title", "aiTitle": "Original title"})
	}
	writeTranscript("import-cli", cwd)
	writeTranscript("live-cli", cwd)
	writeTranscript("other-repo", filepath.Join(dir, "outside"))
	writeTranscript("ui-cli", filepath.Join(root, "sample-tracker-ui"))
	writeTranscript("scratch", filepath.Join(dir, "node-data", "analysis"))
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error, 1)
	n := node.New(
		node.Config{
			HubURL:       "ws" + strings.TrimPrefix(server.URL, "http") + "/node",
			NodeID:       "laptop",
			Token:        "secret",
			DataDir:      filepath.Join(dir, "node-data"),
			AllowedRoots: []string{root},
			Agents: []node.Profile{
				{
					Name: "team",
					Kind: "claude",
					Bin:  bin,
					Env: map[string]string{
						"CLAUDE_CONFIG_DIR": config,
						"RESPONSE":          string(proto.Raw(response)),
						"ANALYSIS_INPUT":    filepath.Join(dir, "analysis-input"),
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
			t.Error("node didn't stop")
		}
	}()
	eventually(t, func() bool { h.mu.Lock(); defer h.mu.Unlock(); return h.nodes["laptop"] != nil })
	login(t, client, server.URL)
	var p Project
	request(
		t,
		client,
		"POST",
		server.URL+"/api/projects",
		map[string]any{
			"name":          "Acme",
			"node_id":       "laptop",
			"default_agent": "team",
			"default_cwd":   root,
		},
		201,
		&p,
	)
	metadataExec(
		t,
		h.db,
		`INSERT INTO sessions(id,project_id,node_id,agent,cwd,title,cli_session_id,status)
		VALUES('hub-live',?,'laptop','team',?,'Live','live-cli','sleeping')`,
		p.ID,
		cwd,
	)
	var job Job
	request(
		t,
		client,
		"POST",
		server.URL+"/api/projects/"+p.ID+"/import",
		map[string]string{},
		202,
		&job,
	)
	waitKnowledgeJob(t, h, job.ID)
	var importedID string
	if err := h.db.QueryRow("SELECT id FROM sessions WHERE cli_session_id='import-cli'").
		Scan(&importedID); err != nil {
		t.Fatal(err)
	}
	waitAnalysis(t, h, importedID)
	sessions, err := h.sessionList(p.ID, "")
	if err != nil {
		t.Fatal(err)
	}
	if len(sessions) != 3 {
		t.Fatalf("sessions: %+v", sessions)
	}
	for _, s := range sessions {
		if s.Source == "imported" {
			waitAnalysis(t, h, s.ID)
		}
	}
	ws, err := h.workstreams(p.ID)
	if err != nil || len(ws) != 1 || ws[0].Name != "Sample Tracker" || len(ws[0].MatchPaths) != 2 {
		t.Fatalf("workstreams: %+v %v", ws, err)
	}
	s, err := h.session(importedID)
	if err != nil || s.Summary != "Fixed MP-123" || s.WorkstreamID != ws[0].ID ||
		s.CreatedAt != "2026-10-20T10:00:00Z" ||
		s.UpdatedAt != "2026-10-20T10:01:00Z" {
		t.Fatalf("session: %+v %v", s, err)
	}
	input, _ := os.ReadFile(filepath.Join(dir, "analysis-input"))
	if !strings.Contains(string(input), "Investigate MP-123") ||
		!strings.Contains(string(input), "Sample Tracker") ||
		!strings.Contains(string(input), "NewStore") ||
		!strings.Contains(string(input), "newstore-catalog-service") {
		t.Fatal(string(input))
	}
	paths, err := filepath.Glob(
		filepath.Join(h.Config.DataDir, "knowledge", "acme", "sample-tracker", "chats", "*.md"),
	)
	if err != nil || len(paths) != 2 {
		t.Fatalf("files %v %v", paths, err)
	}
	request(t, client, "POST", server.URL+"/api/projects/"+p.ID+"/digest", nil, 202, &job)
	waitKnowledgeJob(t, h, job.ID)
	digest, e := os.ReadFile(
		filepath.Join(h.Config.DataDir, "knowledge", "acme", "sample-tracker", "README.md"),
	)
	if e != nil || !strings.Contains(string(digest), "parser fixed") {
		t.Fatalf("digest: %s %v", digest, e)
	}
	if _, e = os.Stat(
		filepath.Join(
			h.Config.DataDir,
			"knowledge",
			"acme",
			"sample-tracker",
			"tickets",
			"MP-123.md",
		),
	); e != nil {
		t.Fatal(e)
	}
	before, _ := h.eventPage(importedID, 0, 0, 5000)
	f, e := os.OpenFile(
		filepath.Join(transcripts, "import-cli.jsonl"),
		os.O_APPEND|os.O_WRONLY,
		0600,
	)
	if e != nil {
		t.Fatal(e)
	}
	json.NewEncoder(f).
		Encode(map[string]any{
			"type":      "user",
			"timestamp": "2026-10-21T11:00:00Z",
			"message":   map[string]string{"content": "One more finding MP-124"},
		})
	f.Close()
	request(
		t,
		client,
		"POST",
		server.URL+"/api/projects/"+p.ID+"/import",
		map[string]string{},
		202,
		&job,
	)
	waitKnowledgeJob(t, h, job.ID)
	waitAnalysis(t, h, importedID)
	s, _ = h.session(importedID)
	if s.UpdatedAt != "2026-10-21T11:00:00Z" {
		t.Fatalf("incremental timestamp: %s", s.UpdatedAt)
	}
	after, _ := h.eventPage(importedID, 0, 0, 5000)
	if len(after) != len(before)+1 {
		t.Fatalf("incremental %d -> %d", len(before), len(after))
	}
	request(
		t,
		client,
		"PATCH",
		server.URL+"/api/sessions/"+importedID,
		map[string]any{
			"title":         "Manual title",
			"workstream_id": "",
			"ticket_keys":   []string{"MP-999"},
		},
		200,
		nil,
	)
	request(t, client, "POST", server.URL+"/api/sessions/"+importedID+"/analyze", nil, 202, &job)
	waitKnowledgeJob(t, h, job.ID)
	waitAnalysis(t, h, importedID)
	s, _ = h.session(importedID)
	if s.Title != "Manual title" || s.WorkstreamID != "" || string(s.TicketKeys) != `["MP-999"]` {
		t.Fatalf("locks: %+v", s)
	}
	paths, _ = filepath.Glob(
		filepath.Join(h.Config.DataDir, "knowledge", "acme", "unsorted", "chats", "*.md"),
	)
	if len(paths) != 1 {
		t.Fatalf("move files: %v", paths)
	}
	var note Note
	request(
		t,
		client,
		"POST",
		server.URL+"/api/projects/"+p.ID+"/board",
		map[string]any{"target_session_id": importedID, "body_md": "Use the parser finding"},
		201,
		&note,
	)
	if _, e = h.command(
		context.Background(),
		proto.Message{Type: "session.input", SessionID: importedID, Text: "Resume this"},
	); e != nil {
		t.Fatal(e)
	}
	eventually(t, func() bool { s, _ := h.session(importedID); return s.Status == "idle" })
	if _, e = h.command(
		context.Background(),
		proto.Message{Type: "session.input", SessionID: importedID, Text: "Continue"},
	); e != nil {
		t.Fatal(e)
	}
	eventually(t, func() bool {
		var count int
		h.db.QueryRow(
			`SELECT count(*)
			FROM session_events
			WHERE session_id=?
			AND json_extract(json,'$.type')='switchboard_context'`,
			importedID,
		).
			Scan(&count)
		return count == 1
	})
	events, _ := h.eventPage(importedID, 0, 0, 5000)
	contexts, users := 0, 0
	for _, event := range events {
		if strings.Contains(string(event.Event), `"type":"switchboard_context"`) {
			contexts++
		}
		if strings.Contains(string(event.Event), "Use the parser finding") &&
			strings.Contains(string(event.Event), `"type":"user"`) {
			users++
		}
	}
	if contexts != 1 || users != 1 {
		t.Fatalf("context=%d user=%d", contexts, users)
	}
	request(t, client, "DELETE", server.URL+"/api/sessions/"+importedID, nil, 200, nil)
	request(
		t,
		client,
		"POST",
		server.URL+"/api/projects/"+p.ID+"/import",
		map[string]string{},
		202,
		&job,
	)
	waitKnowledgeJob(t, h, job.ID)
	var count int
	h.db.QueryRow("SELECT count(*) FROM sessions WHERE cli_session_id='import-cli' AND delete_pending=0").
		Scan(&count)
	if count != 0 {
		t.Fatal("tombstoned chat resurrected")
	}
	paths, _ = filepath.Glob(
		filepath.Join(h.Config.DataDir, "knowledge", "acme", "unsorted", "chats", "*.md"),
	)
	if len(paths) != 0 {
		t.Fatal("stale chat export")
	}
}
func TestKnowledgeScopesBulkAndNotes(t *testing.T) {
	h, server, client := testHub(t)
	login(t, client, server.URL)
	for _, p := range []string{"a", "b"} {
		metadataExec(t, h.db, "INSERT INTO projects(id,name,node_id) VALUES(?,?,'laptop')", p, p)
	}
	for _, s := range []struct{ id, project, node string }{
		{"one", "a", "laptop"},
		{"two", "a", "laptop"},
		{"foreign", "b", "laptop"},
		{"other-node", "a", "another"},
	} {
		metadataExec(
			t,
			h.db,
			`INSERT INTO sessions(id,project_id,node_id,agent,cwd,title,status)
			VALUES(?,?,?,'claude','/tmp',?,'sleeping')`,
			s.id,
			s.project,
			s.node,
			s.id,
		)
		metadataExec(
			t,
			h.db,
			"INSERT INTO session_events(session_id,seq,json) VALUES(?,1,?)",
			s.id,
			`{"type":"user","message":{"content":"unique evidence"}}`,
		)
	}
	w, err := h.saveWorkstream(Workstream{ProjectID: "a", Name: "Area"})
	if err != nil {
		t.Fatal(err)
	}
	metadataExec(t, h.db, "UPDATE sessions SET workstream_id=? WHERE project_id='a'", w.ID)
	for _, tc := range []struct {
		node, session, method string
		params                any
	}{
		{"laptop", "one", "read_chat", map[string]string{"chat_id": "foreign"}},
		{"laptop", "other-node", "related_chats", map[string]string{"scope": "project"}},
		{"laptop", "one", "share_note", map[string]string{"text": "x", "to_chat_id": "foreign"}},
	} {
		if _, e := h.hubCall(tc.node, tc.session, tc.method, proto.Raw(tc.params)); e == nil {
			t.Fatalf("scope allowed: %+v", tc)
		}
	}
	result, err := h.hubCall(
		"laptop",
		"one",
		"search_chats",
		proto.Raw(map[string]string{"q": "unique evidence"}),
	)
	if err != nil {
		t.Fatal(err)
	}
	for _, hit := range result.([]SearchResult) {
		if hit.ProjectID != "a" {
			t.Fatal("search leaked other project")
		}
	}
	own, _ := h.addNote(
		Note{ProjectID: "a", WorkstreamID: w.ID, AuthorSessionID: "one", BodyMD: "self"},
	)
	_ = own
	h.addNote(Note{ProjectID: "a", WorkstreamID: w.ID, AuthorSessionID: "two", BodyMD: "shared"})
	h.addNote(Note{ProjectID: "b", BodyMD: "foreign"})
	h.addNote(Note{ProjectID: "a", TargetSessionID: "two", BodyMD: "target other"})
	s, _ := h.session("one")
	text, notes, err := h.injectNotes(s, "next")
	if err != nil || !strings.Contains(text, "shared") || strings.Contains(text, "self") ||
		strings.Contains(text, "foreign") ||
		strings.Contains(text, "target other") {
		t.Fatalf("notes: %s %s %v", text, notes, err)
	}
	again, notes, err := h.injectNotes(s, "next")
	if err != nil || again != "next" || len(notes) > 0 {
		t.Fatal("notes delivered twice")
	}
	if !strings.HasPrefix(own.ExpiresAt, time.Now().UTC().AddDate(0, 0, 14).Format("2006-01-02")) {
		t.Fatalf("default expiry: %q", own.ExpiresAt)
	}
	old, _ := h.addNote(Note{ProjectID: "a", AuthorSessionID: "two", BodyMD: "stale", Days: 1})
	kept, _ := h.addNote(Note{ProjectID: "a", AuthorSessionID: "two", BodyMD: "legacy"})
	h.db.Exec("UPDATE board_notes SET expires_at='2000-01-01T00:00:00Z' WHERE id=?", old.ID)
	h.db.Exec("UPDATE board_notes SET expires_at='' WHERE id=?", kept.ID)
	text, _, _ = h.injectNotes(s, "next")
	if strings.Contains(text, "stale") || !strings.Contains(text, "legacy") {
		t.Fatalf("expired note injected: %s", text)
	}
	if err = h.pruneNotes(); err != nil {
		t.Fatal(err)
	}
	var left int
	h.db.QueryRow("SELECT COUNT(*) FROM board_notes WHERE id IN (?,?)", old.ID, kept.ID).Scan(&left)
	if left != 1 {
		t.Fatalf("prune left %d notes", left)
	}
	var bulk struct {
		OK     int   `json:"ok"`
		Failed []any `json:"failed"`
	}
	request(
		t,
		client,
		"POST",
		server.URL+"/api/sessions/bulk",
		map[string]any{"ids": []string{"one", "two", "missing"}, "action": "archive"},
		200,
		&bulk,
	)
	if bulk.OK != 2 || len(bulk.Failed) != 1 {
		t.Fatal(bulk)
	}
	request(t, client, "DELETE", server.URL+"/api/workstreams/"+w.ID, nil, 200, nil)
	s, _ = h.session("one")
	if s.WorkstreamID != "" {
		t.Fatal("workstream delete did not unsort")
	}
	subscriber := &peer{
		send: make(chan proto.Message, 100),
		subs: map[string]bool{"sessions": true},
	}
	h.mu.Lock()
	h.browsers[subscriber] = true
	h.mu.Unlock()
	defer func() { h.mu.Lock(); delete(h.browsers, subscriber); h.mu.Unlock() }()
	request(
		t,
		client,
		"POST",
		server.URL+"/api/sessions/bulk",
		map[string]any{"ids": []string{"one", "two"}, "action": "delete"},
		200,
		&bulk,
	)
	if bulk.OK != 2 {
		t.Fatal(bulk)
	}
	deleted := 0
	for len(subscriber.send) > 0 {
		m := <-subscriber.send
		if m.Type == "session.deleted" {
			deleted++
		}
	}
	if deleted != 2 {
		t.Fatalf("deleted messages %d", deleted)
	}
	p := &peer{send: make(chan proto.Message, 10)}
	h.mu.Lock()
	h.nodes["laptop"] = p
	err = h.nodeMessage(
		"laptop",
		p,
		proto.Message{
			Type:      "hub.call",
			ID:        "req",
			SessionID: "foreign",
			Method:    "read_chat",
			Params:    proto.Raw(map[string]string{"chat_id": "other-node"}),
		},
	)
	h.mu.Unlock()
	if err != nil {
		t.Fatal(err)
	}
	select {
	case reply := <-p.send:
		if reply.OK || reply.ID != "req" {
			t.Fatal(reply)
		}
	case <-time.After(time.Second):
		t.Fatal("hub.call deadlock")
	}
	h.mu.Lock()
	delete(h.nodes, "laptop")
	h.mu.Unlock()
	rec := httptest.NewRecorder()
	h.Handler().ServeHTTP(rec, httptest.NewRequest("GET", "/api/jobs", nil))
	if rec.Code != 401 {
		t.Fatal(rec.Code)
	}
}

func TestAnalysisQueueConcurrencyAndQuietPeriod(t *testing.T) {
	h, _, _ := testHub(t)
	metadataExec(
		t,
		h.db,
		`INSERT INTO projects(id,name,node_id,default_agent,auto_analyze)
		VALUES('p','Project','laptop','claude',1)`,
	)
	for _, id := range []string{"a", "b", "c", "quiet"} {
		metadataExec(
			t,
			h.db,
			`INSERT INTO sessions(id,project_id,node_id,agent,cwd,title,status)
			VALUES(?,'p','laptop','claude','/tmp',?,'idle')`,
			id,
			id,
		)
		metadataExec(
			t,
			h.db,
			"INSERT INTO session_events(session_id,seq,json) VALUES(?,0,?)",
			id,
			`{"type":"text","text":"evidence"}`,
		)
	}
	p := &peer{
		send:    make(chan proto.Message, 100),
		pending: map[string]chan proto.Message{},
		done:    make(chan struct{}),
	}
	h.mu.Lock()
	h.nodes["laptop"] = p
	h.mu.Unlock()
	defer func() { h.mu.Lock(); delete(h.nodes, "laptop"); h.mu.Unlock() }()
	started := make(chan proto.Message, 10)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go func() {
		for {
			select {
			case m := <-p.send:
				if m.Type == "rpc" && m.Method == "analyze" {
					started <- m
				}
			case <-ctx.Done():
				return
			}
		}
	}()
	jobs := []Job{}
	for _, id := range []string{"a", "b", "c"} {
		j, e := h.queueAnalysis(id)
		if e != nil {
			t.Fatal(e)
		}
		jobs = append(jobs, j)
	}
	take := func() proto.Message {
		t.Helper()
		select {
		case m := <-started:
			return m
		case <-time.After(time.Second):
			t.Fatal("analysis did not start")
			return proto.Message{}
		}
	}
	if len(h.jobList()) != 1 || jobs[0].ID != jobs[1].ID || jobs[1].ID != jobs[2].ID {
		t.Fatal("analysis jobs were not coalesced")
	}
	if got := h.jobList()[0]; got.Total != 3 || got.Done != 0 {
		t.Fatalf("analysis progress: %+v", got)
	}
	first, second := take(), take()
	select {
	case <-started:
		t.Fatal("more than two concurrent analyses")
	case <-time.After(30 * time.Millisecond):
	}
	answer := func(m proto.Message) {
		t.Helper()
		h.mu.Lock()
		defer h.mu.Unlock()
		analysis := Analysis{
			Title:      "Analyzed",
			Workstream: "Unsorted",
			Outcome:    "question",
			Tickets:    []string{},
		}
		reply := proto.Message{
			Type:   "reply",
			ID:     m.ID,
			OK:     true,
			Result: proto.Raw(map[string]any{"result": analysis}),
		}
		if e := h.nodeMessage("laptop", p, reply); e != nil {
			t.Fatal(e)
		}
	}
	answer(first)
	third := take()
	answer(second)
	answer(third)
	for _, j := range jobs {
		waitKnowledgeJob(t, h, j.ID)
	}
	if got := waitKnowledgeJob(t, h, jobs[0].ID); got.Done != 3 || got.Total != 3 {
		t.Fatalf("analysis completion: %+v", got)
	}
	for i := 1; i <= 9; i++ {
		metadataExec(
			t,
			h.db,
			"INSERT INTO session_events(session_id,seq,json) VALUES('quiet',?,?)",
			i,
			`{"type":"text","text":"evidence"}`,
		)
	}
	metadataExec(
		t,
		h.db,
		"UPDATE sessions SET updated_at=? WHERE id='quiet'",
		time.Now().Add(-analysisQuiet-time.Minute).UTC().Format(time.RFC3339),
	)
	h.autoAnalyze()
	select {
	case <-started:
		t.Fatal("analyzed fewer than ten new events")
	case <-time.After(20 * time.Millisecond):
	}
	metadataExec(
		t,
		h.db,
		"INSERT INTO session_events(session_id,seq,json) VALUES('quiet',10,?)",
		`{"type":"text","text":"evidence"}`,
	)
	h.autoAnalyze()
	select {
	case <-started:
		t.Fatal("ignored quiet period")
	case <-time.After(20 * time.Millisecond):
	}
	metadataExec(
		t,
		h.db,
		"UPDATE sessions SET updated_at=? WHERE id='quiet'",
		time.Now().Add(-analysisQuiet-time.Minute).UTC().Format(time.RFC3339),
	)
	h.autoAnalyze()
	quiet := take()
	answer(quiet)
	waitAnalysis(t, h, "quiet")
}

func TestFailedInputRetainsNotesAndImageDeleteSharesHashes(t *testing.T) {
	h, _, _ := testHub(t)
	metadataExec(t, h.db, "INSERT INTO projects(id,name,node_id) VALUES('p','Project','laptop')")
	for _, id := range []string{"a", "b"} {
		metadataExec(
			t,
			h.db,
			`INSERT INTO sessions(id,project_id,node_id,agent,cwd,title,status)
			VALUES(?,'p','laptop','claude','/tmp',?,'sleeping')`,
			id,
			id,
		)
	}
	note, err := h.addNote(Note{ProjectID: "p", TargetSessionID: "a", BodyMD: "Pending finding"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err = h.command(
		context.Background(),
		proto.Message{Type: "session.input", SessionID: "a", Text: "Try offline"},
	); err == nil {
		t.Fatal("offline input unexpectedly succeeded")
	}
	s, _ := h.session("a")
	if s.LastNoteSeen >= note.ID {
		t.Fatal("failed input consumed notes")
	}
	raw, err := h.storeEventImages(
		json.RawMessage(
			`{"type":"user","message":{"content":[{"type":"image","source":{"type":"base64",` +
				`"media_type":"image/png","data":"aGVsbG8="}}]}}`,
		),
	)
	if err != nil {
		t.Fatal(err)
	}
	var hash string
	if err = h.db.QueryRow("SELECT id FROM images").Scan(&hash); err != nil {
		t.Fatal(err)
	}
	for _, id := range []string{"a", "b"} {
		metadataExec(
			t,
			h.db,
			"INSERT INTO session_events(session_id,seq,json) VALUES(?,1,?)",
			id,
			string(raw),
		)
	}
	if err = h.deleteSession(context.Background(), "a", false); err != nil {
		t.Fatal(err)
	}
	if _, err = os.Stat(filepath.Join(h.Config.DataDir, "images", hash)); err != nil {
		t.Fatal("shared image removed", err)
	}
	if err = h.deleteSession(context.Background(), "b", false); err != nil {
		t.Fatal(err)
	}
	if _, err = os.Stat(filepath.Join(h.Config.DataDir, "images", hash)); err != nil {
		t.Fatal("archived chat's image removed", err)
	}
	events, err := h.archivedEvents("b")
	if err != nil || len(events) != 1 || !strings.Contains(string(events[0]), hash) {
		t.Fatalf("archived events = %s, %v", events, err)
	}
	metadataExec(t, h.db, "DELETE FROM session_archive")
	if err = h.cleanupImages(); err != nil {
		t.Fatal(err)
	}
	if _, err = os.Stat(filepath.Join(h.Config.DataDir, "images", hash)); !os.IsNotExist(err) {
		t.Fatal("orphan image retained", err)
	}
}

func TestKnowledgeClassificationAndPromptLimits(t *testing.T) {
	h, _, _ := testHub(t)
	root := t.TempDir()
	metadataExec(
		t,
		h.db,
		`INSERT INTO projects(id,name,node_id,default_cwd,import_roots)
		VALUES('p','Project','laptop',?,?)`,
		root,
		string(proto.Raw([]string{root})),
	)
	w, err := h.saveWorkstream(
		Workstream{
			ProjectID:  "p",
			Name:       "Sample Tracker",
			MatchPaths: []string{"sample-tracker-*"},
			Keywords:   []string{"parser"},
		},
	)
	if err != nil {
		t.Fatal(err)
	}
	p, _ := h.project("p")
	for _, cwd := range []string{
		filepath.Join(root, "sample-tracker-svc", "internal"),
		filepath.Join(root, "sample-tracker-ui"),
	} {
		id, keys, e := h.classify(p, "", nil, cwd, "MP-123", false)
		if e != nil || id != w.ID || len(keys) != 1 {
			t.Fatalf("classification %s %s %v %v", cwd, id, keys, e)
		}
	}
	if !matchesPath(
		filepath.Join(root, "**", "portal-*"),
		filepath.Join(root, ".worktrees", "branch", "portal-ui", "src"),
	) {
		t.Fatal("recursive path glob")
	}
	id, _, err := h.classify(
		p,
		"",
		nil,
		filepath.Join(root, ".worktrees", "branch"),
		"The parser",
		true,
	)
	if err != nil || id != w.ID {
		t.Fatalf("worktree keywords %s %v", id, err)
	}
	id, _, err = h.classify(p, "", nil, root, "Unrelated", true)
	if err != nil || id != "" {
		t.Fatalf("root should be Unsorted: %s %v", id, err)
	}
	metadataExec(
		t,
		h.db,
		"UPDATE workstreams SET digest_md=? WHERE id=?",
		strings.Repeat("W", 9000),
		w.ID,
	)
	metadataExec(
		t,
		h.db,
		"INSERT INTO tickets(project_id,key,digest_md) VALUES('p','MP-123',?)",
		strings.Repeat("T", 9000),
	)
	prompt := h.composeContext("p", w.ID, []string{"MP-123"}, "", strings.Repeat("N", 9000))
	if len(prompt) > 16000 || !strings.Contains(prompt, "Switchboard tools:") ||
		!strings.Contains(prompt, "Ticket MP-123") ||
		!strings.Contains(prompt, "Workstream knowledge") {
		t.Fatalf("prompt %d bytes", len(prompt))
	}
}

func TestTranscriptInputSendsOnlyNewEventsWithLeadIn(t *testing.T) {
	if got := transcriptInput("all", "", "all", ""); !strings.Contains(got, "Transcript:\nall") ||
		strings.Contains(got, "Previous analysis") {
		t.Fatalf("first analysis: %q", got)
	}
	earlier := strings.Repeat("x", 5000) + "lead"
	got := transcriptInput(earlier+"new", earlier, "new", `{"title":"Before"}`)
	if !strings.Contains(got, `Previous analysis:`+"\n"+`{"title":"Before"}`) ||
		!strings.Contains(got, "New transcript since then:\nnew") ||
		!strings.HasSuffix(strings.Split(got, "\nNew transcript")[0], "lead") ||
		len(got) > 4200 {
		t.Fatalf("re-analysis: %d %q", len(got), got[:120])
	}
	if got := transcriptInput("old", "old", " ", "{}"); !strings.Contains(got, "Transcript:\nold") {
		t.Fatalf("nothing new: %q", got)
	}
}

func TestDeleteParentDeletesChildChats(t *testing.T) {
	h, _, _ := testHub(t)
	metadataExec(t, h.db, "INSERT INTO projects(id,name,node_id) VALUES('p','Project','laptop')")
	for _, r := range [][3]string{
		{"root", "", ""}, {"kid", "root", "handoff"}, {"task", "root", "task"},
		{"grandkid", "kid", "handoff"}, {"other", "", ""},
	} {
		metadataExec(
			t,
			h.db,
			`INSERT INTO sessions(id,project_id,node_id,agent,cwd,title,status,parent_id,spawn)
			VALUES(?,'p','laptop','claude','/tmp',?,'sleeping',?,?)`,
			r[0], r[0], r[1], r[2],
		)
	}
	if err := h.deleteSession(context.Background(), "root", true); err != nil {
		t.Fatal(err)
	}
	var ids []string
	rows, _ := h.records("SELECT id FROM sessions")
	for _, r := range rows {
		ids = append(ids, r["id"].(string))
	}
	if len(ids) != 1 || ids[0] != "other" {
		t.Fatalf("left = %v, want only other", ids)
	}
}

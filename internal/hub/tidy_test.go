package hub

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/example/switchboard/internal/proto"
)

func TestTidyEmptyDeletesSilentChats(t *testing.T) {
	h, _, _ := testHub(t)
	metadataExec(t, h.db, "INSERT INTO projects(id,name,node_id) VALUES('p','Project','laptop')")
	old := time.Now().Add(-time.Hour).UTC().Format(time.RFC3339)
	for _, id := range []string{"empty", "talked", "fresh"} {
		metadataExec(
			t,
			h.db,
			`INSERT INTO sessions(id,project_id,node_id,agent,cwd,title,status,cli_session_id)
			VALUES(?,'p','laptop','copilot','/tmp','Empty transcript: nothing','sleeping',
				'0cdf4d72-4d39-4a6c-8a9d-eccb983f260f')`,
			id,
		)
		metadataExec(
			t,
			h.db,
			"INSERT INTO session_events(session_id,seq,json) VALUES(?,1,?)",
			id,
			`{"type":"stderr","text":"Aborted: user_initiated"}`,
		)
	}
	metadataExec(
		t,
		h.db,
		"INSERT INTO session_events(session_id,seq,json) VALUES('talked',2,?)",
		`{"type":"user","message":{"content":"hi"}}`,
	)
	metadataExec(t, h.db, "UPDATE sessions SET updated_at=? WHERE id IN ('empty','talked')", old)
	h.tidyEmpty()
	if _, err := h.session("empty"); err == nil {
		t.Fatal("empty chat kept")
	}
	for _, id := range []string{"talked", "fresh"} {
		if _, err := h.session(id); err != nil {
			t.Fatalf("%s removed: %v", id, err)
		}
	}
	var queued int
	h.db.QueryRow("SELECT count(*) FROM node_cleanup WHERE method='history.delete'").Scan(&queued)
	if queued != 1 {
		t.Fatalf("laptop removals queued = %d", queued)
	}
}

func TestDeleteAnalyzesFirstThenRemovesEverywhere(t *testing.T) {
	h, _, _ := testHub(t)
	metadataExec(
		t,
		h.db,
		"INSERT INTO projects(id,name,node_id,default_agent) VALUES('p','Project','laptop','claude')",
	)
	metadataExec(
		t,
		h.db,
		`INSERT INTO sessions(id,project_id,node_id,agent,cwd,title,status,cli_session_id)
		VALUES('chat','p','laptop','claude','/repos','Chat','sleeping',
			'0cdf4d72-4d39-4a6c-8a9d-eccb983f260f')`,
	)
	metadataExec(
		t,
		h.db,
		"INSERT INTO session_events(session_id,seq,json) VALUES('chat',1,?)",
		`{"type":"text","text":"fixed the parser"}`,
	)
	peer := &peer{
		send:    make(chan proto.Message, 100),
		pending: map[string]chan proto.Message{},
		done:    make(chan struct{}),
	}
	h.mu.Lock()
	h.nodes["laptop"] = peer
	h.mu.Unlock()
	defer func() { h.mu.Lock(); delete(h.nodes, "laptop"); h.mu.Unlock() }()
	take := func(method string) proto.Message {
		t.Helper()
		for {
			select {
			case m := <-peer.send:
				if m.Method == method {
					return m
				}
			case <-time.After(2 * time.Second):
				t.Fatalf("%s RPC not sent", method)
			}
		}
	}
	answer := func(m proto.Message, result any) {
		h.mu.Lock()
		defer h.mu.Unlock()
		if err := h.nodeMessage("laptop", peer, proto.Message{
			Type:   "reply",
			ID:     m.ID,
			OK:     true,
			Result: proto.Raw(result),
		}); err != nil {
			t.Fatal(err)
		}
	}
	if err := h.deleteSession(context.Background(), "chat", false); err != nil {
		t.Fatal(err)
	}
	if list, _ := h.sessionList("p", ""); len(list) != 0 {
		t.Fatal("pending delete still listed")
	}
	analyze := take("analyze")
	answer(
		analyze,
		map[string]any{
			"result": map[string]any{
				"title":          "Parser fix",
				"summary_md":     "Fixed the parser",
				"one_line":       "Parser",
				"workstream":     "Unsorted",
				"tickets":        []string{},
				"primary_ticket": nil,
				"outcome":        "done",
				"decisions":      []string{},
				"files":          []string{},
				"gotchas":        []string{},
				"learnings":      []string{"Parser needs X"},
				"open_questions": []string{},
				"tags":           []string{},
			},
		},
	)
	// The transcript stays on the node for the restore window; the week passes here.
	eventually(t, func() bool {
		_, err := h.session("chat")
		return err != nil
	})
	metadataExec(t, h.db, "UPDATE node_cleanup SET next_try=''")
	go h.drainNodeCleanup()
	del := take("history.delete")
	if !strings.Contains(string(del.Params), "0cdf4d72") {
		t.Fatalf("history.delete params %s", del.Params)
	}
	answer(del, map[string]any{"removed": []string{"x"}})
	deadline := time.Now().Add(2 * time.Second)
	for {
		var n int
		h.db.QueryRow("SELECT count(*) FROM node_cleanup").Scan(&n)
		if _, err := h.session("chat"); err != nil && n == 0 {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("delete did not finish")
		}
		time.Sleep(10 * time.Millisecond)
	}
	var kept string
	if err := h.db.QueryRow(
		"SELECT analysis FROM session_archive WHERE session_id='chat'",
	).Scan(&kept); err != nil ||
		!strings.Contains(kept, "Parser needs X") {
		t.Fatalf("archived analysis %q %v", kept, err)
	}
}

func TestSweepPendingDeletesPreservesRunningAndQueuedAnalysis(t *testing.T) {
	h, _, _ := testHub(t)
	metadataExec(t, h.db, "INSERT INTO projects(id,name,node_id) VALUES('p','P','laptop')")
	for _, id := range []string{"done", "error", "missing", "running", "queued", "visible"} {
		metadataExec(
			t,
			h.db,
			`INSERT INTO sessions(id,project_id,node_id,agent,cwd,title,status,delete_pending)
			VALUES(?,'p','laptop','claude','/r','Chat','sleeping',?)`,
			id,
			id != "visible",
		)
		if id != "missing" {
			status := id
			if id == "queued" || id == "visible" {
				status = "done"
			}
			metadataExec(
				t,
				h.db,
				"INSERT INTO session_analysis(session_id,status) VALUES(?,?)",
				id,
				status,
			)
		}
	}
	h.knowledgeJobs.mu.Lock()
	h.knowledgeJobs.analyses["queued"] = "job"
	h.knowledgeJobs.mu.Unlock()
	h.sweepPendingDeletes()
	for _, id := range []string{"done", "error", "missing"} {
		if _, err := h.session(id); err == nil {
			t.Fatalf("%s was not deleted", id)
		}
	}
	for _, id := range []string{"running", "queued", "visible"} {
		if _, err := h.session(id); err != nil {
			t.Fatalf("%s deleted: %v", id, err)
		}
	}
}

func TestWorktreeCleanupDoesNotRunAtStartup(t *testing.T) {
	h, _, _ := testHub(t)
	metadataExec(
		t,
		h.db,
		"INSERT INTO projects(id,name,node_id,import_roots) VALUES('p','P','laptop','[\"/repo\"]')",
	)
	metadataExec(
		t,
		h.db,
		`INSERT INTO sessions(id,project_id,node_id,agent,cwd,title,status)
		VALUES('s','p','laptop','claude','/repo/active','Chat','running')`,
	)
	sent := recordingLaptop(t, h)
	h.autoCleanupWorktrees()
	if len(sent()) != 0 || h.lastWorktreeCleanup.IsZero() {
		t.Fatal("cleanup must defer the first run")
	}
	h.lastWorktreeCleanup = time.Now().Add(-7 * time.Hour)
	h.autoCleanupWorktrees()
	var cleanup *proto.Message
	for _, m := range sent() {
		if m.Method == "git.worktree_cleanup" {
			m := m
			cleanup = &m
		}
	}
	if cleanup == nil || !strings.Contains(string(cleanup.Params), "/repo/active") {
		t.Fatalf("cleanup=%+v", cleanup)
	}
	before := len(sent())
	h.autoCleanupWorktrees()
	if len(sent()) != before {
		t.Fatal("cleanup ran twice within six hours")
	}
}

func TestIncinerateSkipsAnalysisAndForgetsTheChat(t *testing.T) {
	h, _, _ := testHub(t)
	_, s := seedMemoryProject(t, h)
	metadataExec(t, h.db, "UPDATE sessions SET cli_session_id='cli-1' WHERE id='chat'")
	metadataExec(
		t,
		h.db,
		`INSERT INTO sessions(id,project_id,node_id,agent,cwd,title,status)
		VALUES('other','p','laptop','team','/repos/backend','Other','sleeping')`,
	)
	metadataExec(
		t,
		h.db,
		`INSERT INTO session_events(session_id,seq,json)
		VALUES('chat',1,
			'{"type":"user","message":{"content":"try this"}}')`,
	)
	// The node is online, so a normal delete would queue a final analysis.
	h.mu.Lock()
	h.nodes["laptop"] = &peer{
		send:    make(chan proto.Message, 10),
		pending: map[string]chan proto.Message{},
		done:    make(chan struct{}),
	}
	h.mu.Unlock()
	defer func() { h.mu.Lock(); delete(h.nodes, "laptop"); h.mu.Unlock() }()
	save := func(m Memory) Memory {
		m.ProjectID, m.Kind, m.BodyMD, m.Enabled, m.Confidence = "p", "fact", m.Title, true, 1
		out, err := h.saveMemory(m, false)
		if err != nil {
			t.Fatal(err)
		}
		return out
	}
	onlyChat := save(
		Memory{
			Scope:            "project",
			Title:            "from the test chat",
			Source:           "tool",
			SourceSessionIDs: []string{"chat"},
		},
	)
	chatScoped := save(
		Memory{Scope: "chat", SessionID: "chat", Title: "chat scoped", Source: "generated"},
	)
	shared := save(
		Memory{
			Scope:            "project",
			Title:            "also seen elsewhere",
			Source:           "generated",
			SourceSessionIDs: []string{"chat", "other"},
		},
	)
	pinned := save(
		Memory{
			Scope:            "project",
			Title:            "pinned by the user",
			Source:           "generated",
			SourceSessionIDs: []string{"chat"},
			Pinned:           true,
		},
	)
	metadataExec(
		t,
		h.db,
		`INSERT INTO board_notes(project_id,author_session_id,body_md)
		VALUES('p','chat','test note'),('p','other','real note')`,
	)
	metadataExec(
		t,
		h.db,
		`INSERT INTO todos(project_id,session_id,title)
		VALUES('p','chat','test todo'),('p','other','real todo')`,
	)
	if err := h.deleteSession(context.Background(), s.ID, true); err != nil {
		t.Fatal(err)
	}
	count := func(q string, args ...any) (n int) {
		h.db.QueryRow(q, args...).Scan(&n)
		return n
	}
	if count("SELECT COUNT(*) FROM sessions WHERE id='chat'") != 0 ||
		count("SELECT COUNT(*) FROM session_archive") != 0 ||
		count("SELECT COUNT(*) FROM session_analysis") != 0 {
		t.Fatal("incinerated chat was kept, archived or analyzed")
	}
	if count("SELECT COUNT(*) FROM deleted_cli_sessions WHERE cli_session_id='cli-1'") != 1 ||
		count("SELECT COUNT(*) FROM node_cleanup WHERE method='history.delete'") != 1 {
		t.Fatal("incinerated chat could be re-imported or its transcript kept on the node")
	}
	for id, want := range map[string]int{
		onlyChat.ID:   0,
		chatScoped.ID: 0,
		shared.ID:     1,
		pinned.ID:     1,
	} {
		if count("SELECT COUNT(*) FROM memories WHERE id=?", id) != want {
			t.Fatalf("memory %s: want %d", id, want)
		}
	}
	var sources string
	h.db.QueryRow("SELECT source_session_ids FROM memories WHERE id=?", shared.ID).Scan(&sources)
	if sources != `["other"]` {
		t.Fatalf("shared memory sources: %s", sources)
	}
	if count("SELECT COUNT(*) FROM board_notes") != 1 || count("SELECT COUNT(*) FROM todos") != 1 {
		t.Fatal("test chat's notes or todos kept, or others' removed")
	}
}

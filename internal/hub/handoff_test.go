package hub

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/example/switchboard/internal/proto"
)

func handoffFixture(t *testing.T) (*Hub, func() []proto.Message) {
	t.Helper()
	h, _, _ := testHub(t)
	metadataExec(t, h.db, "INSERT INTO nodes(id,agents) VALUES('laptop',?)",
		`[{"name":"claude-team","kind":"claude"}]`)
	metadataExec(t, h.db,
		`INSERT INTO projects(id,name,node_id,default_agent) VALUES('p','Acme','laptop','claude-team')`)
	metadataExec(t, h.db, `INSERT INTO workstreams(id,project_id,name,slug,digest_md) VALUES('w','p','Export','export','Digest one')`)
	metadataExec(t, h.db,
		`INSERT INTO sessions(id,project_id,node_id,agent,cwd,title,status,cli_session_id,model,
		permission_mode,workstream_id,ticket_keys) VALUES('s','p','laptop','claude-team','/repo',
		'Export job','idle','sid-1','opus','acceptEdits','w','["ABC-1"]')`)
	return h, recordingLaptop(t, h)
}

func lastStart(sent []proto.Message, session string) *proto.Message {
	var out *proto.Message
	for _, m := range sent {
		if m.Type == "session.start" && m.SessionID == session {
			m := m
			out = &m
		}
	}
	return out
}

func TestResumedChatKeepsItsSystemPrompt(t *testing.T) {
	h, sent := handoffFixture(t)
	metadataExec(t, h.db,
		`INSERT INTO sessions(id,project_id,node_id,agent,cwd,title,status,workstream_id,summary)
		VALUES('o','p','laptop','claude-team','/repo','Other chat','running','w','first summary')`)
	s, _ := h.session("s")
	// First start without a CLI session computes and stores.
	s.CLISessionID = ""
	if err := h.startSession(context.Background(), s, "hello"); err != nil {
		t.Fatal(err)
	}
	first := lastStart(sent(), "s")
	if first == nil || !strings.Contains(first.SystemAppend, "first summary") {
		t.Fatalf("first start: %+v", first)
	}
	stored, _ := h.session("s")
	if stored.ContextAppend != first.SystemAppend {
		t.Fatal("system prompt not stored")
	}
	// The workstream moves on; a resumed start still sends the same bytes.
	metadataExec(t, h.db, "UPDATE sessions SET summary='changed', status='idle' WHERE id='o'")
	metadataExec(t, h.db, "UPDATE workstreams SET digest_md='Digest two' WHERE id='w'")
	s, _ = h.session("s")
	s.CLISessionID = "sid-1"
	if err := h.startSession(context.Background(), s, "again"); err != nil {
		t.Fatal(err)
	}
	second := lastStart(sent(), "s")
	if second.SystemAppend != first.SystemAppend || second.ResumeID != "sid-1" {
		t.Fatalf("resumed prompt changed:\n%q\n%q", first.SystemAppend, second.SystemAppend)
	}
	// With the CLI session dropped the prompt is built again.
	metadataExec(t, h.db, "UPDATE sessions SET cli_session_id='',context_append='' WHERE id='s'")
	s, _ = h.session("s")
	if err := h.startSession(context.Background(), s, "fresh"); err != nil {
		t.Fatal(err)
	}
	third := lastStart(sent(), "s")
	if third.SystemAppend == first.SystemAppend || !strings.Contains(third.SystemAppend, "Digest two") {
		t.Fatalf("fresh prompt not rebuilt: %q", third.SystemAppend)
	}
	// Switching agent clears the stored prompt so the new handoff block takes effect.
	metadataExec(t, h.db, "UPDATE nodes SET agents=?",
		`[{"name":"claude-team","kind":"claude"},{"name":"codex","kind":"codex"}]`)
	metadataExec(t, h.db, "UPDATE sessions SET status='sleeping',cli_session_id='sid-2' WHERE id='s'")
	if _, _, err := h.patchSessionRow("s",
		map[string]json.RawMessage{"agent": json.RawMessage(`"codex"`)}); err != nil {
		t.Fatal(err)
	}
	if s, _ = h.session("s"); s.ContextAppend != "" {
		t.Fatal("agent switch kept the stored system prompt")
	}
}

func TestContextTokensFollowTheLatestCall(t *testing.T) {
	h, _ := handoffFixture(t)
	p := &peer{send: make(chan proto.Message, 10), snapshot: map[string]int64{}}
	h.mu.Lock()
	h.nodeMessage("laptop", p, proto.Message{
		Type: "session.event", SessionID: "s", Seq: 1,
		Event: json.RawMessage(`{"type":"assistant","message":{"usage":{"input_tokens":5,` +
			`"cache_read_input_tokens":1000,"cache_creation_input_tokens":200,"output_tokens":9}}}`),
	})
	h.mu.Unlock()
	if s, _ := h.session("s"); s.ContextTokens != 1205 {
		t.Fatalf("context tokens = %d", s.ContextTokens)
	}
}

func TestHandoffToolStartsAChild(t *testing.T) {
	h, sent := handoffFixture(t)
	s, _ := h.session("s")
	out, err := h.hubCall("laptop", "s", "handoff", json.RawMessage(
		`{"title":"Export job, part 2","brief_md":"Goal: finish export.\n- [ ] tests"}`))
	if err != nil {
		t.Fatal(err)
	}
	id := out.(map[string]string)["chat_id"]
	child, err := h.session(id)
	if err != nil {
		t.Fatal(err)
	}
	if child.ParentID != "s" || child.Title != "Export job, part 2" ||
		child.ProjectID != s.ProjectID || child.Agent != s.Agent || child.Model != "opus" ||
		child.Cwd != "/repo" || child.PermissionMode != "acceptEdits" ||
		child.WorkstreamID != "w" || string(child.TicketKeys) != `["ABC-1"]` {
		t.Fatalf("child = %+v", child)
	}
	start := lastStart(sent(), id)
	if start == nil || !strings.HasPrefix(start.Prompt, `Continued from the chat "Export job". Handoff note:`) ||
		!strings.Contains(start.Prompt, "Goal: finish export.") || start.ResumeID != "" {
		t.Fatalf("start = %+v", start)
	}
	if _, err = h.hubCall("laptop", "s", "handoff", json.RawMessage(`{"title":"x"}`)); err == nil {
		t.Fatal("empty note accepted")
	}
}

func TestHandoffEndpoint(t *testing.T) {
	h, sent := handoffFixture(t)
	post := func(id string) *httptest.ResponseRecorder {
		w := httptest.NewRecorder()
		h.api(w, httptest.NewRequest(http.MethodPost, "/api/sessions/"+id+"/handoff", nil))
		return w
	}
	metadataExec(t, h.db, "UPDATE sessions SET status='running' WHERE id='s'")
	if w := post("s"); w.Code != 409 || !strings.Contains(w.Body.String(), "busy") {
		t.Fatalf("mid-turn: %d %s", w.Code, w.Body)
	}
	metadataExec(t, h.db, "UPDATE sessions SET status='idle' WHERE id='s'")
	if w := post("s"); w.Code != 200 {
		t.Fatalf("idle: %d %s", w.Code, w.Body)
	}
	var found bool
	for _, m := range sent() {
		if m.Type == "session.input" && m.SessionID == "s" &&
			strings.Contains(m.Text, "call the switchboard `handoff` tool") {
			found = true
		}
	}
	if !found {
		t.Fatalf("handoff turn not sent: %+v", sent())
	}
	if w := post("missing"); w.Code != 404 {
		t.Fatalf("missing chat: %d", w.Code)
	}
}

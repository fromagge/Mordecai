package hub

import (
	"context"
	"encoding/json"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/example/switchboard/internal/proto"
)

func recordingLaptop(t *testing.T, h *Hub) func() []proto.Message {
	t.Helper()
	p := &peer{
		send:    make(chan proto.Message, 100),
		pending: map[string]chan proto.Message{},
		done:    make(chan struct{}),
	}
	h.mu.Lock()
	h.nodes["laptop"] = p
	h.mu.Unlock()
	var mu sync.Mutex
	var got []proto.Message
	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(func() { cancel(); h.mu.Lock(); delete(h.nodes, "laptop"); h.mu.Unlock() })
	go func() {
		for {
			select {
			case m := <-p.send:
				mu.Lock()
				got = append(got, m)
				mu.Unlock()
				h.mu.Lock()
				h.nodeMessage(
					"laptop",
					p,
					proto.Message{
						Type:   "reply",
						ID:     m.ID,
						OK:     true,
						Result: proto.Raw(map[string]any{}),
					},
				)
				h.mu.Unlock()
			case <-ctx.Done():
				return
			}
		}
	}()
	return func() []proto.Message {
		mu.Lock()
		defer mu.Unlock()
		return append([]proto.Message(nil), got...)
	}
}

func TestLimitFallsBackToCodexAndReturns(t *testing.T) {
	h, _, _ := testHub(t)
	metadataExec(
		t,
		h.db,
		"INSERT INTO nodes(id,agents) VALUES('laptop',?)",
		`[{"name":"claude-team","kind":"claude"},{"name":"codex","kind":"codex"}]`,
	)
	metadataExec(
		t,
		h.db,
		`INSERT INTO projects(id,name,node_id,default_agent,fallback_agent)
		VALUES('p','Acme','laptop','claude-team','codex')`,
	)
	metadataExec(
		t,
		h.db,
		`INSERT INTO sessions(id,project_id,node_id,agent,cwd,title,status,cli_session_id)
		VALUES('s','p','laptop','claude-team','/repo','Chat','idle','claude-sid')`,
	)
	metadataExec(
		t,
		h.db,
		"INSERT INTO session_events(session_id,seq,json) VALUES('s',1,?)",
		`{"type":"user","message":{"role":"user","content":[{"type":"text","text":"Fix the sample `+
			`export"}]}}`,
	)
	metadataExec(
		t,
		h.db,
		"INSERT INTO session_events(session_id,seq,json) VALUES('s',2,?)",
		`{"type":"result","is_error":true,"result":"You've hit your session limit · resets 11:30pm `+
			`(UTC)"}`,
	)
	sent := recordingLaptop(t, h)

	h.maybeFallback(
		"s",
		[]byte(
			`{"type":"result","is_error":true,"result":"You've hit your session limit · resets `+
				`11:30pm (UTC)"}`,
		),
	)
	s, _ := h.session("s")
	if s.Agent != "codex" || s.CLISessionID != "" {
		t.Fatalf("after fallback: agent=%q cli=%q", s.Agent, s.CLISessionID)
	}
	var start *proto.Message
	for _, m := range sent() {
		if m.Type == "session.start" {
			m := m
			start = &m
		}
	}
	if start == nil || start.Agent != "codex" || start.ResumeID != "" ||
		!strings.Contains(start.Prompt, "Fix the sample export") ||
		!strings.Contains(start.SystemAppend, "<handoff>") {
		t.Fatalf("fallback start = %+v", start)
	}
	m := proto.Message{Type: "session.input", SessionID: "s", Text: "continue"}
	h.maybeReturnToPrimary(context.Background(), &m)
	if s, _ = h.session("s"); s.Agent != "codex" {
		t.Fatal("returned before the reset")
	}
	metadataExec(
		t,
		h.db,
		"INSERT INTO session_events(session_id,seq,json) VALUES('s',3,?)",
		`{"type":"assistant","message":{"content":[{"type":"text","text":"Exported samples via the `+
			`new endpoint"}]}}`,
	)
	metadataExec(
		t,
		h.db,
		"UPDATE sessions SET fallback_until=?",
		time.Now().Add(-time.Minute).UTC().Format(time.RFC3339),
	)
	h.maybeReturnToPrimary(context.Background(), &m)
	s, _ = h.session("s")
	if s.Agent != "claude-team" || s.CLISessionID != "claude-sid" {
		t.Fatalf("after return: agent=%q cli=%q", s.Agent, s.CLISessionID)
	}
	if !strings.Contains(m.Text, "Exported samples via the new endpoint") ||
		!strings.HasSuffix(m.Text, "continue") {
		t.Fatalf("return message %q", m.Text)
	}
	h.maybeFallback(
		"s",
		[]byte(`{"type":"result","agent":"codex","result":"usage limit reached, resets 3pm"}`),
	)
	if s, _ = h.session("s"); s.Agent != "claude-team" {
		t.Fatal("codex limit switched agents")
	}
}

func TestFallbackLastUserTextSkipsToolResultsAndRespectsCursor(t *testing.T) {
	h, _, _ := testHub(t)
	metadataExec(t, h.db, "INSERT INTO projects(id,name,node_id) VALUES('p','P','laptop')")
	metadataExec(
		t,
		h.db,
		`INSERT INTO sessions(id,project_id,node_id,agent,cwd,title,status)
		VALUES('s','p','laptop','claude','/r','Chat','idle')`,
	)
	for i, event := range []string{
		`{"type":"user","message":{"content":"old request"}}`,
		`{"type":"user","message":{"content":[{"type":"text","text":"new request"},{"type":"text",` +
			`"text":"second line"}]}}`,
		`{"type":"user","message":{"content":[{"type":"tool_result","content":"tool output"}]}}`,
		`{"type":"assistant","message":{"content":[{"type":"text","text":"completed work"}]}}`,
	} {
		metadataExec(
			t,
			h.db,
			"INSERT INTO session_events(session_id,seq,json) VALUES('s',?,?)",
			i+1,
			event,
		)
	}
	if got := h.lastUserText("s"); got != "new request\nsecond line" {
		t.Fatalf("request=%q", got)
	}
	got := h.recentTranscript("s", 3, 24000)
	if !strings.Contains(got, "completed work") || strings.Contains(got, "old request") ||
		strings.Contains(got, "new request") {
		t.Fatalf("cursor transcript=%q", got)
	}
	got = h.recentTranscript("s", 0, 10)
	if !strings.HasPrefix(got, "[… earlier conversation omitted …]\n") {
		t.Fatalf("unbounded transcript=%q", got)
	}
}

func TestCopilotQuotaFallsBackToClaudeUntilNextMonth(t *testing.T) {
	h, _, _ := testHub(t)
	metadataExec(
		t,
		h.db,
		"INSERT INTO nodes(id,agents) VALUES('laptop',?)",
		`[{"name":"copilot","kind":"copilot"},{"name":"claude","kind":"claude"}]`,
	)
	metadataExec(
		t,
		h.db,
		`INSERT INTO projects(id,name,node_id,default_agent,default_model,fallback_agent)
		VALUES('p','Delta','laptop','copilot','claude-opus-5.5','claude')`,
	)
	metadataExec(
		t,
		h.db,
		`INSERT INTO sessions(id,project_id,node_id,agent,model,cwd,title,status)
		VALUES('s','p','laptop','copilot','claude-opus-5.5','/repo','Chat','idle')`,
	)
	metadataExec(
		t,
		h.db,
		"INSERT INTO session_events(session_id,seq,json) VALUES('s',1,?)",
		`{"type":"user","message":{"role":"user","content":[{"type":"text","text":"Fix the tours `+
			`page"}]}}`,
	)
	sent := recordingLaptop(t, h)

	quota := `{"type":"result","is_error":true,"agent":"copilot",` +
		`"result":"You have exceeded your monthly quota"}`
	h.maybeFallback("s", []byte(quota))
	s, _ := h.session("s")
	if s.Agent != "claude" || s.Model != "opus" {
		t.Fatalf("after fallback: agent=%q model=%q", s.Agent, s.Model)
	}
	until, paused := h.pausedUntil("laptop", "copilot")
	if !paused || until.Day() != 1 || !until.After(time.Now()) {
		t.Fatalf("copilot pause: %v %v", until, paused)
	}
	var started bool
	for _, m := range sent() {
		if m.Type == "session.start" && m.Agent == "claude" &&
			strings.Contains(m.Prompt, "Copilot hit its usage limit") &&
			strings.Contains(m.Prompt, "Fix the tours page") {
			started = true
		}
	}
	if !started {
		t.Fatalf("no claude start: %+v", sent())
	}

	p, _ := h.project("p")
	agent, model, _, ok := h.backup(p, "copilot", "claude-opus-5.5")
	if !ok || agent != "claude" || model != "opus" {
		t.Fatalf("new chats: %q %q %v", agent, model, ok)
	}
	metadataExec(
		t,
		h.db,
		"UPDATE usage_pauses SET retry_at=? WHERE agent='copilot'",
		time.Now().Add(-time.Minute).UTC().Format(time.RFC3339),
	)
	if _, _, _, ok := h.backup(p, "copilot", "claude-opus-5.5"); ok {
		t.Fatal("still on backup after Copilot reset")
	}
	body := []byte(`{"model":"claude-opus-5.5"}`)
	if agent, _, ok := h.analysisBackup("laptop", "copilot", body); ok {
		t.Fatalf("analysis still on backup: %q", agent)
	}
}

func TestUserSwitchesAChatToAnotherAgent(t *testing.T) {
	h, _, _ := testHub(t)
	metadataExec(
		t,
		h.db,
		"INSERT INTO nodes(id,agents) VALUES('laptop',?)",
		`[{"name":"claude-team","kind":"claude"},{"name":"codex","kind":"codex"}]`,
	)
	metadataExec(
		t,
		h.db,
		`INSERT INTO projects(id,name,node_id,default_agent)
		VALUES('p','Acme','laptop','claude-team')`,
	)
	metadataExec(
		t,
		h.db,
		"INSERT INTO sessions(id,project_id,node_id,agent,cwd,title,status,cli_session_id,model,"+
			"system_append) VALUES('s','p','laptop','claude-team','/repo','Chat','sleeping',"+
			"'claude-sid','opus','Be brief.\n\n<handoff>\nold handoff\n</handoff>')",
	)
	metadataExec(
		t,
		h.db,
		"INSERT INTO session_events(session_id,seq,json) VALUES('s',1,?)",
		`{"type":"user","message":{"role":"user","content":[{"type":"text","text":"Build the `+
			`reconciliation job"}]}}`,
	)
	metadataExec(
		t,
		h.db,
		"INSERT INTO session_events(session_id,seq,json) VALUES('s',2,?)",
		`{"type":"assistant","message":{"content":[{"type":"text","text":"Started on the job `+
			`scaffold"}]}}`,
	)

	if _, _, err := h.patchSessionRow(
		"s",
		map[string]json.RawMessage{"agent": json.RawMessage(`"gemini"`)},
	); err == nil {
		t.Fatal("switched to an agent the machine doesn't have")
	}
	s, _, err := h.patchSessionRow(
		"s",
		map[string]json.RawMessage{"agent": json.RawMessage(`"codex"`)},
	)
	if err != nil {
		t.Fatal(err)
	}
	if s.Agent != "codex" || s.CLISessionID != "" || s.Model != "" || s.Status != "sleeping" {
		t.Fatalf("after switch: %+v", s)
	}
	if strings.Count(s.SystemAppend, "<handoff>") != 1 ||
		strings.Contains(s.SystemAppend, "old handoff") ||
		!strings.Contains(s.SystemAppend, "Build the reconciliation job") ||
		!strings.HasPrefix(s.SystemAppend, "Be brief.") {
		t.Fatalf("handoff: %q", s.SystemAppend)
	}
	metadataExec(t, h.db, "UPDATE sessions SET status='running' WHERE id='s'")
	if _, _, err = h.patchSessionRow(
		"s",
		map[string]json.RawMessage{"agent": json.RawMessage(`"claude-team"`)},
	); err == nil {
		t.Fatal("switched agents in the middle of a turn")
	}
}

func TestAnalysisAgent(t *testing.T) {
	h, _, _ := testHub(t)
	metadataExec(
		t,
		h.db,
		"INSERT INTO nodes(id,agents) VALUES('box',?)",
		`[{"name":"claude-team","kind":"claude"},{"name":"codex","kind":"codex"},{"name":"copilot",`+
			`"kind":"copilot"}]`,
	)
	for _, c := range []struct{ agent, fallback, want string }{
		{"codex", "claude-team", "claude-team"},
		{"copilot", "claude-team", "copilot"},
		{"claude-team", "codex", "claude-team"},
		{"codex", "codex", "codex"},
	} {
		if got := h.analysisAgent("box", c.agent, c.fallback); got != c.want {
			t.Errorf("%s with default %s: %s", c.agent, c.fallback, got)
		}
	}
}

func TestNormalReplyMentioningLimitsIsNotALimit(t *testing.T) {
	h, _, _ := testHub(t)
	metadataExec(
		t,
		h.db,
		"INSERT INTO nodes(id,agents) VALUES('laptop',?)",
		`[{"name":"claude","kind":"claude"},{"name":"codex","kind":"codex"}]`,
	)
	metadataExec(
		t,
		h.db,
		`INSERT INTO projects(id,name,node_id,default_agent,fallback_agent)
		VALUES('p','Beta','laptop','claude','codex')`,
	)
	metadataExec(
		t,
		h.db,
		`INSERT INTO sessions(id,project_id,node_id,agent,cwd,title,status)
		VALUES('s','p','laptop','claude','/repo','Chat','idle')`,
	)
	h.maybeFallback(
		"s",
		[]byte(
			`{"type":"result","is_error":false,"result":"I added retries for the rate limit; the `+
				`counter resets 11pm (UTC) each day."}`,
		),
	)
	if _, paused := h.pausedUntil("laptop", "claude"); paused {
		t.Fatal("a normal reply paused the agent")
	}
	if s, _ := h.session("s"); s.Agent != "claude" {
		t.Fatalf("switched to %s", s.Agent)
	}
}

func TestAnalysisWaitsInsteadOfFallingBackToCodex(t *testing.T) {
	h, _, _ := testHub(t)
	metadataExec(
		t,
		h.db,
		"INSERT INTO nodes(id,agents) VALUES('box',?)",
		`[{"name":"claude-team","kind":"claude"},{"name":"codex","kind":"codex"}]`,
	)
	metadataExec(
		t,
		h.db,
		`INSERT INTO projects(id,name,node_id,default_agent,default_model,fallback_agent)
		VALUES('p','Acme','box','claude-team','opus','codex')`,
	)
	metadataExec(
		t,
		h.db,
		"INSERT INTO usage_pauses(node_id,agent,retry_at,message) VALUES('box','claude-team',?,'limit')",
		time.Now().Add(time.Hour).UTC().Format(time.RFC3339),
	)
	if agent, _, ok := h.analysisBackup(
		"box",
		"claude-team",
		json.RawMessage(`{"model":"sonnet"}`),
	); ok {
		t.Fatalf("analysis moved to %s", agent)
	}
}

// Changing an idle chat's model or agent stops its agent process through a node call, which takes
// the hub lock: done while the lock was held, it deadlocked the hub (every page load hung).
func TestChangingAnIdleChatsModelDoesNotDeadlock(t *testing.T) {
	h, _, _ := testHub(t)
	metadataExec(
		t,
		h.db,
		"INSERT INTO nodes(id,agents) VALUES('laptop',?)",
		`[{"name":"claude-team","kind":"claude"},{"name":"codex","kind":"codex"}]`,
	)
	metadataExec(
		t,
		h.db,
		`INSERT INTO projects(id,name,node_id,default_agent)
		VALUES('p','Acme','laptop','claude-team')`,
	)
	metadataExec(
		t,
		h.db,
		`INSERT INTO sessions(id,project_id,node_id,agent,cwd,title,status,model)
		VALUES('s','p','laptop','claude-team','/repo','Chat','idle','opus')`,
	)
	for _, body := range []map[string]json.RawMessage{
		{"model": json.RawMessage(`"sonnet"`)},
		{"agent": json.RawMessage(`"codex"`)},
	} {
		done := make(chan error, 1)
		go func() { _, err := h.patchSession("s", body); done <- err }()
		select {
		case err := <-done:
			if err != nil {
				t.Fatal(err)
			}
		case <-time.After(5 * time.Second):
			t.Fatalf("patch %v hung", body)
		}
		if !h.mu.TryLock() {
			t.Fatal("hub lock still held after the patch")
		}
		h.mu.Unlock()
		metadataExec(t, h.db, "UPDATE sessions SET status='idle' WHERE id='s'")
	}
}

func TestCopilotAnsweringAgainLiftsItsPause(t *testing.T) {
	h, _, _ := testHub(t)
	metadataExec(
		t,
		h.db,
		"INSERT INTO nodes(id,agents) VALUES('laptop',?)",
		`[{"name":"copilot","kind":"copilot"},{"name":"claude","kind":"claude"}]`,
	)
	metadataExec(
		t,
		h.db,
		`INSERT INTO projects(id,name,node_id,default_agent,default_model,fallback_agent)
		VALUES('p','Delta','laptop','copilot','claude-opus-5.5','claude')`,
	)
	for _, id := range []string{"s", "s2"} {
		metadataExec(
			t,
			h.db,
			`INSERT INTO sessions(id,project_id,node_id,agent,model,cwd,title,status)
			VALUES(?,'p','laptop','copilot','claude-opus-5.5','/repo','Chat','idle')`,
			id,
		)
	}
	metadataExec(
		t,
		h.db,
		"INSERT INTO session_events(session_id,seq,json) VALUES('s',1,?)",
		`{"type":"user","message":{"role":"user","content":"Fix the tours page"}}`,
	)
	recordingLaptop(t, h)
	h.maybeFallback("s", []byte(`{"type":"result","is_error":true,"agent":"copilot",`+
		`"result":"You have exceeded your monthly quota"}`))
	if s, _ := h.session("s"); s.Agent != "claude" {
		t.Fatalf("no fallback: %q", s.Agent)
	}

	// The quota is renewed and the other Copilot chat gets an answer through.
	h.maybeFallback("s2", []byte(`{"type":"result","agent":"copilot","result":"Done."}`))
	if _, paused := h.pausedUntil("laptop", "copilot"); paused {
		t.Fatal("copilot still paused after a good reply")
	}
	p, _ := h.project("p")
	if _, _, _, ok := h.backup(p, "copilot", "claude-opus-5.5"); ok {
		t.Fatal("new chats still go to the fallback")
	}
	m := proto.Message{Type: "session.input", SessionID: "s", Text: "continue"}
	h.maybeReturnToPrimary(context.Background(), &m)
	if s, _ := h.session("s"); s.Agent != "copilot" {
		t.Fatalf("covered chat stayed on %q", s.Agent)
	}
}

package hub

import (
	"bytes"
	"encoding/json"
	"net/http/httptest"
	"testing"
	"time"
)

func TestOverviewMetrics(t *testing.T) {
	h := metadataHub(t)
	now := time.Now().UTC()
	local := now.In(userZone)
	day := time.Date(local.Year(), local.Month(), local.Day(), 12, 0, 0, 0, userZone)
	metadataExec(
		t,
		h.db,
		`UPDATE sessions SET created_at=?,updated_at=?,ticket_keys='["TEST-1"]' WHERE id='s'`,
		day.Format(time.RFC3339),
		day.Format(time.RFC3339),
	)
	metadataExec(
		t,
		h.db,
		`INSERT INTO nodes(id,agents) VALUES('laptop','[{"name":"claude","kind":"claude"}]')`,
	)
	events := []string{
		`{"type":"result","total_cost_usd":4}`,
		`{"type":"user","message":{"content":"hello"}}`,
		`{"type":"user","message":{"content":[{"type":"tool_result","content":"done"}]}}`,
		`{"type":"result","total_cost_usd":7,"usage":{"input_tokens":100,"output_tokens":20}}`,
		`{"type":"result","total_cost_usd":1,"usage":{"input_tokens":50},"error":"usage_limit"}`,
	}
	for i, e := range events {
		stamp := day.Unix()
		if i == 0 {
			stamp = day.AddDate(0, 0, -20).Unix()
		}
		metadataExec(
			t,
			h.db,
			`INSERT INTO session_events(session_id,seq,json,created_at,metric_agent)
				VALUES('s',?,?,?,(SELECT agent FROM sessions WHERE id='s'))`,
			i+1,
			e,
			stamp,
		)
	}
	metadataExec(
		t,
		h.db,
		`INSERT INTO session_prs(session_id,url,kind,seq)
			VALUES('s','https://github.com/a/b/pull/1','created',4),
				('s','https://github.com/a/b/pull/2','mentioned',4)`,
	)
	metadataExec(t, h.db, `UPDATE sessions SET primary_agent='claude',agent='codex' WHERE id='s'`)
	metadataExec(
		t,
		h.db,
		`INSERT INTO session_events(session_id,seq,json,created_at,metric_agent)
			VALUES('s',6,'{"type":"result","agent":"codex","usage":{"input_tokens":80,`+
			`"cache_read_input_tokens":20,"output_tokens":20}}',?,`+
			`(SELECT agent FROM sessions WHERE id='s'))`,
		day.Unix(),
	)
	h.knowledgeJobs.jobs = map[string]Job{
		"bad": {Status: "error", finished: now.UnixNano()},
		"old": {Status: "error", finished: now.Add(-25 * time.Hour).UnixNano()},
	}
	h.rpcCache.hits.Add(3)
	h.rpcCache.misses.Add(1)
	m, err := h.metrics(14, now)
	if err != nil {
		t.Fatal(err)
	}
	if len(m.Daily) != 2 {
		t.Fatalf("days: %+v", m.Daily)
	}
	d := m.Daily[0]
	if d.Agent != "claude" || m.Daily[1].Agent != "codex" || m.Daily[1].Fallbacks != 1 ||
		m.Daily[1].Tokens != 100 {
		t.Fatalf("wrong agent attribution: %+v", m.Daily)
	}
	if d.Cost != 4 || d.Chats != 1 || d.Turns != 1 || d.Minutes != 1 || d.Tokens != 170 ||
		d.Limits != 1 ||
		d.PRs != 1 ||
		d.Fallbacks != 0 {
		t.Fatalf("wrong totals: %+v", d)
	}
	if m.CacheHitRate == nil || *m.CacheHitRate != 0.75 {
		t.Fatalf("cache rate: %v", m.CacheHitRate)
	}
	if m.JobErrors != 1 || len(m.Groups) != 2 || len(m.Agents) != 1 || m.Agents[0].Idle != 1 {
		t.Fatalf("wrong health/groups: %+v", m)
	}
	if err = h.saveProject(Project{ID: "other", Name: "Other", NodeID: "laptop"}, true); err != nil {
		t.Fatal(err)
	}
	metadataExec(
		t,
		h.db,
		`INSERT INTO sessions(id,project_id,node_id,agent,cwd,title)
			VALUES('other','other','laptop','copilot','/tmp','other')`,
	)
	m, err = h.metrics(7, now)
	if err != nil {
		t.Fatal(err)
	}
	if len(m.Daily) != 3 {
		t.Fatalf("projects not separated: %+v", m.Daily)
	}
	r := httptest.NewRecorder()
	h.metricsAPI(r, httptest.NewRequest("GET", "/api/metrics?days=14", nil))
	if r.Code != 200 {
		t.Fatal(r.Body.String())
	}
	metadataExec(t, h.db, `DELETE FROM session_prs`)
	cached := httptest.NewRecorder()
	h.metricsAPI(cached, httptest.NewRequest("GET", "/api/metrics?days=14", nil))
	if cached.Body.String() != r.Body.String() {
		t.Fatal("metrics cache missed")
	}
	bad := httptest.NewRecorder()
	h.metricsAPI(bad, httptest.NewRequest("GET", "/api/metrics?days=1000", nil))
	if bad.Code != 400 {
		t.Fatal(bad.Code)
	}
}

func TestNotificationReads(t *testing.T) {
	h := metadataHub(t)
	metadataExec(
		t,
		h.db,
		`INSERT INTO session_events(session_id,seq,json)
			VALUES('s',1,'{"type":"permission_request","request_id":"one"}')`,
	)
	read := func(seq int64) int {
		t.Helper()
		b, _ := json.Marshal(map[string]any{"items": []map[string]any{{"id": "s", "seq": seq}}})
		r := httptest.NewRecorder()
		h.readNotifications(
			r,
			httptest.NewRequest("POST", "/api/notification-reads", bytes.NewReader(b)),
		)
		return r.Code
	}
	if read(1) != 200 {
		t.Fatal("read failed")
	}
	s, err := h.session("s")
	if err != nil || s.ReadSeq != 1 || s.PendingPermissions != 1 {
		t.Fatalf("read answered permission: %+v %v", s, err)
	}
	metadataExec(
		t,
		h.db,
		`INSERT INTO session_events(session_id,seq,json)
			VALUES('s',2,'{"type":"assistant","message":{"content":"Working"}}')`,
	)
	s, _ = h.session("s")
	if s.AttentionSeq != s.ReadSeq {
		t.Fatal("ordinary event restored notification")
	}
	metadataExec(
		t,
		h.db,
		`INSERT INTO session_events(session_id,seq,json)
			VALUES('s',3,'{"type":"permission_request","request_id":"two"}')`,
	)
	s, _ = h.session("s")
	if s.AttentionSeq != 3 || s.ReadSeq != 1 || s.PendingPermissions != 2 {
		t.Fatal(s)
	}
	if read(1) != 200 {
		t.Fatal("stale dismiss failed")
	}
	s, _ = h.session("s")
	if s.ReadSeq >= s.AttentionSeq {
		t.Fatal("stale dismiss hid new event")
	}
	if read(99) != 400 {
		t.Fatal("future cursor accepted")
	}
	if read(3) != 200 {
		t.Fatal("new dismiss failed")
	}
	metadataExec(
		t,
		h.db,
		`INSERT INTO session_events(session_id,seq,json)
			VALUES('s',4,'{"type":"result","is_error":true}')`,
	)
	s, _ = h.session("s")
	if s.AttentionSeq <= s.ReadSeq {
		t.Fatal("new failure hidden")
	}
	h.mu.Lock()
	h.closed = true
	for _, p := range h.metadata {
		if p.timer != nil {
			p.timer.Stop()
		}
	}
	h.mu.Unlock()
}

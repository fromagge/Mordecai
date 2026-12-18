package hub

import (
	"database/sql"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"
	"time"

	"github.com/example/switchboard/internal/proto"
)

func metadataHub(t *testing.T) *Hub {
	t.Helper()
	dir := t.TempDir()
	db, err := openDB(dir)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	h := &Hub{db: db, Config: Config{DataDir: dir, Nodes: []NodeConfig{{ID: "laptop"}}}}
	scaleSession(t, h)
	return h
}

func metadataExec(t *testing.T, db *sql.DB, query string, args ...any) {
	t.Helper()
	if _, err := db.Exec(query, args...); err != nil {
		t.Fatal(err)
	}
}

func metadataState(t *testing.T, h *Hub) (Session, Terminal) {
	t.Helper()
	recorder := httptest.NewRecorder()
	h.api(recorder, httptest.NewRequest(http.MethodGet, "/api/state", nil))
	if recorder.Code != http.StatusOK {
		t.Fatal(recorder.Body.String())
	}
	var state struct {
		Sessions  []Session  `json:"sessions"`
		Terminals []Terminal `json:"terminals"`
	}
	if err := json.Unmarshal(recorder.Body.Bytes(), &state); err != nil {
		t.Fatal(err)
	}
	if len(state.Sessions) != 1 || len(state.Terminals) != 1 {
		t.Fatalf("unexpected state: %s", recorder.Body)
	}
	return state.Sessions[0], state.Terminals[0]
}

func TestStateMetadata(t *testing.T) {
	h := metadataHub(t)
	metadataExec(
		t,
		h.db,
		"INSERT INTO terminals(id,project_id,node_id,cwd) VALUES('t','p','laptop','/tmp')",
	)
	initial, terminal := metadataState(t, h)
	for _, stamp := range []string{initial.CreatedAt, initial.UpdatedAt, terminal.CreatedAt} {
		parsed, err := time.Parse(time.RFC3339, stamp)
		if err != nil || parsed.Before(time.Now().Add(-time.Minute)) {
			t.Fatalf("bad creation time %q: %v", stamp, err)
		}
	}
	if initial.UpdatedAt != initial.CreatedAt || initial.LastCostUSD != nil ||
		initial.PendingPermissions != 0 {
		t.Fatalf("initial metadata: %+v", initial)
	}
	raw, err := json.Marshal(initial)
	if err != nil {
		t.Fatal(err)
	}
	var fields map[string]json.RawMessage
	if err = json.Unmarshal(raw, &fields); err != nil {
		t.Fatal(err)
	}
	if string(fields["last_cost_usd"]) != "null" {
		t.Fatalf("missing null cost: %s", raw)
	}

	p := &peer{send: make(chan proto.Message, 32)}
	emit := func(seq int64, event string) {
		t.Helper()
		h.mu.Lock()
		err := h.nodeMessage(
			"laptop",
			p,
			proto.Message{
				Type:      "session.event",
				SessionID: "s",
				Seq:       seq,
				Event:     json.RawMessage(event),
			},
		)
		h.mu.Unlock()
		if err != nil {
			t.Fatal(err)
		}
	}
	check := func(pending int, cost *float64) {
		t.Helper()
		s, term := metadataState(t, h)
		if s.PendingPermissions != pending || (s.LastCostUSD == nil) != (cost == nil) ||
			(cost != nil && *s.LastCostUSD != *cost) {
			t.Fatalf("metadata: %+v, want pending=%d cost=%v", s, pending, cost)
		}
		if s.CreatedAt != initial.CreatedAt || term.CreatedAt != terminal.CreatedAt {
			t.Fatal("creation time changed")
		}
	}
	emit(1, `{"type":"permission_request","request_id":"a"}`)
	emit(1, `{"type":"permission_request","request_id":"a"}`)
	emit(2, `{"type":"permission_request","request_id":"b"}`)
	check(2, nil)
	emit(3, `{"type":"permission_response","request_id":"unrelated"}`)
	check(2, nil)
	emit(4, `{"type":"permission_response","request_id":"a"}`)
	emit(5, `{"type":"permission_response","request_id":"a"}`)
	check(1, nil)
	emit(9, `{"type":"result","total_cost_usd":1.25}`)
	cost := 1.25
	check(1, &cost)
	emit(8, `{"type":"result","total_cost_usd":99}`)
	emit(10, `{"type":"assistant","message":{"content":"hello"}}`)
	check(1, &cost)
	emit(12, `{"type":"result","total_cost_usd":0}`)
	cost = 0
	check(1, &cost)
	emit(13, `{"type":"result"}`)
	check(1, nil)
	emit(15, `{"type":"permission_response","request_id":"early"}`)
	emit(14, `{"type":"permission_request","request_id":"early"}`)
	check(1, nil)
	emit(16, `{"type":"permission_response","request_id":"b"}`)
	check(0, nil)
	emit(18, `{"type":"permission_request","request_id":"repeated"}`)
	emit(19, `{"type":"permission_request","request_id":"repeated"}`)
	check(2, nil)
	metadataExec(
		t,
		h.db,
		`INSERT INTO sessions(id,project_id,node_id,agent,cwd,title)
 VALUES('other','p','laptop','claude','/tmp','other');
 INSERT INTO session_events(session_id,seq,json)
 VALUES('other',1,'{"type":"permission_response","request_id":"repeated"}');`,
	)
	current, err := h.session("s")
	if err != nil || current.PendingPermissions != 2 {
		t.Fatalf("cross-session response matched: %+v %v", current, err)
	}
	metadataExec(t, h.db, "DELETE FROM sessions WHERE id='other'")
	emit(20, `{"type":"permission_response","request_id":"repeated"}`)
	check(0, nil)

	stamp := time.Now().Add(time.Hour).Truncate(time.Second)
	metadataExec(
		t,
		h.db,
		"INSERT INTO session_events(session_id,seq,json,created_at) VALUES('s',17,"+
			"'{\"type\":\"text\",\"text\":\"later\"}',?)",
		stamp.Unix(),
	)
	metadataExec(t, h.db, "UPDATE sessions SET title='renamed',status='exited' WHERE id='s'")
	s, _ := metadataState(t, h)
	if s.UpdatedAt != stamp.UTC().Format(time.RFC3339) {
		t.Fatalf("last event time: %s", s.UpdatedAt)
	}
	metadataExec(
		t,
		h.db,
		"INSERT OR IGNORE INTO session_events(session_id,seq,json,created_at) VALUES('s',17,"+
			"'{\"type\":\"result\",\"total_cost_usd\":9}',?)",
		stamp.Add(time.Hour).Unix(),
	)
	after, _ := metadataState(t, h)
	if after.UpdatedAt != s.UpdatedAt || after.LastCostUSD != nil {
		t.Fatalf("duplicate changed metadata: %+v", after)
	}
}

func TestStateMetadataMigration(t *testing.T) {
	dir := t.TempDir()
	db, err := sql.Open("sqlite", filepath.Join(dir, "switchboard.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	metadataExec(t, db, "CREATE TABLE schema_migrations(name TEXT PRIMARY KEY)")
	entries, err := migrations.ReadDir("migrations")
	if err != nil {
		t.Fatal(err)
	}
	for _, entry := range entries {
		if entry.Name() >= "006_state_metadata.sql" {
			continue
		}
		data, err := migrations.ReadFile("migrations/" + entry.Name())
		if err != nil {
			t.Fatal(err)
		}
		metadataExec(t, db, string(data))
		metadataExec(t, db, "INSERT INTO schema_migrations VALUES(?)", entry.Name())
	}
	metadataExec(t, db, `INSERT INTO projects(id,name,node_id) VALUES('p','job','laptop');
 INSERT INTO sessions(id,project_id,node_id,agent,cwd,title) VALUES
 ('s','p','laptop','claude','/tmp','legacy'),
 ('empty','p','laptop','claude','/tmp','empty');
 INSERT INTO terminals(id,project_id,node_id,cwd) VALUES('t','p','laptop','/tmp');
 INSERT INTO session_events(session_id,seq,json,created_at) VALUES
 ('s',1,'{"type":"permission_request","request_id":"a"}',1700000000),
 ('s',2,'{"type":"permission_request","request_id":"b"}',1700000001),
 ('s',3,'{"type":"permission_response","request_id":"a"}',1700000002),
 ('s',4,'{"type":"result","total_cost_usd":99}',1700000003),
 ('s',6,'{"type":"result","total_cost_usd":0.5}',1700000004),
 ('s',7,'{"type":"text","text":"latest"}',1700000005);`)
	if err = db.Close(); err != nil {
		t.Fatal(err)
	}
	migrated, err := openDB(dir)
	if err != nil {
		t.Fatal(err)
	}
	h := &Hub{db: migrated}
	s, err := h.session("s")
	if err != nil {
		t.Fatal(err)
	}
	if s.CreatedAt != time.Unix(1700000000, 0).UTC().Format(time.RFC3339) ||
		s.UpdatedAt != time.Unix(1700000005, 0).UTC().Format(time.RFC3339) ||
		s.LastCostUSD == nil ||
		*s.LastCostUSD != 0.5 ||
		s.PendingPermissions != 1 {
		t.Fatalf("backfill: %+v", s)
	}
	empty, err := h.session("empty")
	if err != nil {
		t.Fatal(err)
	}
	if _, err = time.Parse(time.RFC3339, empty.CreatedAt); err != nil {
		t.Fatal(err)
	}
	if empty.CreatedAt != empty.UpdatedAt || empty.LastCostUSD != nil ||
		empty.PendingPermissions != 0 {
		t.Fatalf("empty backfill: %+v", empty)
	}
	var terminalTime string
	if err = migrated.QueryRow("SELECT created_at FROM terminals WHERE id='t'").
		Scan(&terminalTime); err != nil {
		t.Fatal(err)
	}
	if _, err = time.Parse(time.RFC3339, terminalTime); err != nil {
		t.Fatal(err)
	}
	if err = migrated.Close(); err != nil {
		t.Fatal(err)
	}
	reopened, err := openDB(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer reopened.Close()
	again, err := (&Hub{db: reopened}).session("s")
	if err != nil {
		t.Fatal(err)
	}
	if again.CreatedAt != s.CreatedAt || again.UpdatedAt != s.UpdatedAt ||
		*again.LastCostUSD != *s.LastCostUSD ||
		again.PendingPermissions != s.PendingPermissions {
		t.Fatalf("reopen changed metadata: %+v", again)
	}
	metadataExec(
		t,
		reopened,
		`INSERT INTO session_events(session_id,seq,json) VALUES('s',8,`+
			`'{"type":"permission_response","request_id":"b"}')`,
	)
	again, err = (&Hub{db: reopened}).session("s")
	if err != nil || again.PendingPermissions != 0 {
		t.Fatalf("backfilled matching: %+v %v", again, err)
	}
}

func TestStateMetadataSurvivesPruningAndRollback(t *testing.T) {
	h := metadataHub(t)
	metadataExec(t, h.db, `INSERT INTO session_events(session_id,seq,json) VALUES
 ('s',1,'{"type":"permission_request","request_id":"a"}'),
 ('s',2,'{"type":"result","total_cost_usd":2}');`)
	before, err := h.session("s")
	if err != nil {
		t.Fatal(err)
	}
	tx, err := h.db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	if _, err = tx.Exec(
		`INSERT INTO session_events(session_id,seq,json)
		VALUES('s',3,'{"type":"permission_response","request_id":"a"}')`,
	); err != nil {
		tx.Rollback()
		t.Fatal(err)
	}
	if err = tx.Rollback(); err != nil {
		t.Fatal(err)
	}
	metadataExec(t, h.db, "DELETE FROM session_events WHERE session_id='s'")
	after, err := h.session("s")
	if err != nil {
		t.Fatal(err)
	}
	if after.UpdatedAt != before.UpdatedAt || after.PendingPermissions != 1 ||
		after.LastCostUSD == nil ||
		*after.LastCostUSD != 2 {
		t.Fatalf("pruning or rollback changed metadata: %+v", after)
	}
	metadataExec(
		t,
		h.db,
		`INSERT INTO session_events(session_id,seq,json) VALUES('s',3,`+
			`'{"type":"permission_response","request_id":"a"}')`,
	)
	after, err = h.session("s")
	if err != nil || after.PendingPermissions != 0 {
		t.Fatalf("pruned request not matched: %+v %v", after, err)
	}
	metadataExec(t, h.db, "DELETE FROM sessions WHERE id='s'")
	var count int
	if err = h.db.QueryRow("SELECT count(*) FROM session_permissions").Scan(&count); err != nil ||
		count != 0 {
		t.Fatalf("permission rows not cascaded: %d %v", count, err)
	}
}

func TestAutoApproveAnswersPermissionRequests(t *testing.T) {
	h, _, _ := testHub(t)
	metadataExec(t, h.db, "INSERT INTO projects(id,name,node_id) VALUES('p','Project','laptop')")
	metadataExec(
		t,
		h.db,
		`INSERT INTO sessions(id,project_id,node_id,agent,cwd,title,status)
		VALUES('s','p','laptop','claude','/tmp','S','running')`,
	)
	p := &peer{send: make(chan proto.Message, 32)}
	emit := func(seq int64, id string) *proto.Message {
		t.Helper()
		h.mu.Lock()
		err := h.nodeMessage(
			"laptop",
			p,
			proto.Message{
				Type:      "session.event",
				SessionID: "s",
				Seq:       seq,
				Event: json.RawMessage(
					`{"type":"permission_request","request_id":"` + id + `"}`,
				),
			},
		)
		h.mu.Unlock()
		if err != nil {
			t.Fatal(err)
		}
		var answer *proto.Message
		for len(p.send) > 0 {
			if m := <-p.send; m.Type == "session.permission" {
				answer = &m
			}
		}
		return answer
	}
	if a := emit(1, "ask"); a != nil {
		t.Fatalf("answered without auto-approve: %+v", a)
	}
	metadataExec(t, h.db, "UPDATE projects SET auto_approve=1")
	if a := emit(2, "project"); a == nil || a.RequestID != "project" || a.Behavior != "allow" ||
		a.SessionID != "s" {
		t.Fatalf("project auto-approve: %+v", a)
	}
	metadataExec(t, h.db, "UPDATE projects SET auto_approve=0")
	metadataExec(t, h.db, "UPDATE sessions SET auto_approve=1")
	if a := emit(3, "chat"); a == nil || a.RequestID != "chat" {
		t.Fatalf("chat auto-approve: %+v", a)
	}
	metadataExec(t, h.db, "UPDATE sessions SET auto_approve=0,permission_mode='bypassPermissions'")
	if a := emit(4, "bypass"); a == nil || a.RequestID != "bypass" {
		t.Fatalf("bypass refused by policy not auto-approved: %+v", a)
	}
}

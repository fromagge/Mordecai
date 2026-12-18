package hub

import (
	"compress/gzip"
	"database/sql"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/example/switchboard/internal/proto"
)

func scaleSession(t *testing.T, h *Hub) {
	t.Helper()
	if err := h.saveProject(Project{ID: "p", Name: "job", NodeID: "laptop"}, true); err != nil {
		t.Fatal(err)
	}
	if _, err := h.db.Exec(
		`INSERT INTO sessions(id,project_id,node_id,agent,cwd,title,status)
			VALUES('s','p','laptop','claude','/tmp','Unique title','idle')`,
	); err != nil {
		t.Fatal(err)
	}
}

func TestBoundedHistoryAndPaging(t *testing.T) {
	h, s, c := testHub(t)
	scaleSession(t, h)
	login(t, c, s.URL)
	tx, err := h.db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	for i := 1; i <= 503; i++ {
		if _, err = tx.Exec(
			"INSERT INTO session_events(session_id,seq,json) VALUES('s',?,?)",
			i*2,
			fmt.Sprintf(`{"type":"assistant","message":{"content":[{"type":"text","text":"event %d"}]}}`, i),
		); err != nil {
			t.Fatal(err)
		}
	}
	if err = tx.Commit(); err != nil {
		t.Fatal(err)
	}
	ws := browser(t, c, s.URL)
	send(t, ws, proto.Message{Type: "sub", Stream: "session:s", ID: "sub"})
	marker := receive(t, ws, func(m proto.Message) bool { return true })
	if marker.Type != "session.history_truncated" || marker.FirstSeq != 708 ||
		marker.SessionID != "s" {
		t.Fatalf("wrong marker: %+v", marker)
	}
	for seq := int64(708); seq <= 1006; seq += 2 {
		m := receive(t, ws, func(m proto.Message) bool { return true })
		if m.Type != "session.event" || m.Seq != seq {
			t.Fatalf("wrong replay order: %+v", m)
		}
	}
	receive(t, ws, func(m proto.Message) bool { return m.ID == "sub" && m.OK })
	p := &peer{send: make(chan proto.Message, 10)}
	h.mu.Lock()
	err = h.nodeMessage(
		"laptop",
		p,
		proto.Message{
			Type:      "session.event",
			SessionID: "s",
			Seq:       1007,
			Event: proto.Raw(
				map[string]any{
					"type":            "system",
					"subtype":         "thinking_tokens",
					"thinking_tokens": 123,
				},
			),
		},
	)
	h.mu.Unlock()
	if err != nil {
		t.Fatal(err)
	}
	live := receive(t, ws, func(m proto.Message) bool { return true })
	if live.Seq != 1007 {
		t.Fatal("thinking update not forwarded")
	}
	if ack := <-p.send; ack.Type != "ack" || ack.Seq != 1007 {
		t.Fatal("thinking update not acknowledged")
	}
	var count int
	if err = h.db.QueryRow(
		"SELECT count(*) FROM session_events WHERE seq=1007",
	).Scan(&count); err != nil ||
		count != 0 {
		t.Fatal("thinking persisted", err)
	}
	var events []proto.Message
	for _, tc := range []struct {
		query       string
		first, last int64
		count       int
	}{
		{"", 708, 1006, 150},
		{"?before=8&limit=2", 4, 6, 2},
		{"?after=6&limit=2", 8, 10, 2},
		{"?before=2&limit=2", 0, 0, 0},
		{"?after=1006&limit=1", 0, 0, 0},
	} {
		request(t, c, "GET", s.URL+"/api/sessions/s/events"+tc.query, nil, 200, &events)
		if len(events) != tc.count {
			t.Fatalf("%s: count %d", tc.query, len(events))
		}
		if len(events) > 0 && (events[0].Seq != tc.first || events[len(events)-1].Seq != tc.last) {
			t.Fatalf("%s: wrong page", tc.query)
		}
	}
	for _, query := range []string{
		"?before=0",
		"?after=-1",
		"?before=x",
		"?before=9&after=2",
		"?limit=0",
		"?limit=5001",
		"?limit=no",
	} {
		request(t, c, "GET", s.URL+"/api/sessions/s/events"+query, nil, 400, nil)
	}
	h.Config.HistoryLimit = 2
	history, truncated, err := h.recentHistory("s", 0)
	if err != nil || !truncated || len(history) != 2 || history[0].Seq != 1004 {
		t.Fatal("configured history limit", err)
	}
	history, truncated, err = h.recentHistory("missing", 0)
	if err != nil || truncated || len(history) != 0 {
		t.Fatal("empty history", err)
	}
}

func TestSearchAndPrune(t *testing.T) {
	h, s, c := testHub(t)
	scaleSession(t, h)
	login(t, c, s.URL)
	for i, event := range []string{
		`{"type":"user","message":{"content":"Find a turquoise banana"}}`,
		`{"type":"assistant","message":{"content":[{"type":"thinking","thinking":"invisible"},` +
			`{"type":"text","text":"A turquoise banana"},` +
			`{"type":"tool_use","input":{"text":"invisible"}}]}` +
			`}`,
		`{"type":"text","text":"Copilot banana"}`,
		`{"type":"stderr","text":"invisible"}`,
	} {
		if _, err := h.db.Exec(
			"INSERT INTO session_events(session_id,seq,json) VALUES('s',?,?)",
			i+1,
			event,
		); err != nil {
			t.Fatal(err)
		}
	}
	var results []SearchResult
	for _, tc := range []struct {
		q     string
		count int
	}{{"banana", 3}, {"Unique title", 1}, {"invisible", 0}, {"", 0}, {`" OR banana`, 0}} {
		request(t, c, "GET", s.URL+"/api/search?q="+url.QueryEscape(tc.q), nil, 200, &results)
		if len(results) != tc.count {
			t.Fatalf("%q: %+v", tc.q, results)
		}
		for _, r := range results {
			if r.SessionID != "s" || r.ProjectID != "p" || r.Snippet == "" {
				t.Fatalf("bad search result: %+v", r)
			}
		}
	}
	request(
		t,
		c,
		"PATCH",
		s.URL+"/api/sessions/s",
		map[string]string{"title": "Renamed title"},
		200,
		nil,
	)
	request(t, c, "GET", s.URL+"/api/search?q=Unique", nil, 200, &results)
	if len(results) != 0 {
		t.Fatal("stale title")
	}
	request(t, c, "GET", s.URL+"/api/search?q=Renamed", nil, 200, &results)
	if len(results) != 1 || results[0].Seq != 0 {
		t.Fatal("missing new title")
	}
	old := time.Now().Add(-100 * 24 * time.Hour).Unix()
	if _, err := h.db.Exec("UPDATE session_events SET created_at=? WHERE seq<3", old); err != nil {
		t.Fatal(err)
	}
	count, err := Prune(h.Config.DataDir, time.Now().Add(-90*24*time.Hour))
	if err != nil || count != 0 {
		t.Fatal("pruned unarchived events", err)
	}
	if _, err := h.db.Exec("UPDATE sessions SET archived=1 WHERE id='s'"); err != nil {
		t.Fatal(err)
	}
	count, err = Prune(h.Config.DataDir, time.Now().Add(-90*24*time.Hour))
	if err != nil || count != 2 {
		t.Fatalf("prune count %d: %v", count, err)
	}
	session, err := h.session("s")
	if err != nil || session.Status != "idle" {
		t.Fatal("prune changed metadata", err)
	}
	request(t, c, "GET", s.URL+"/api/search?q=turquoise", nil, 200, &results)
	if len(results) != 0 {
		t.Fatal("pruned search rows remain")
	}
	request(t, c, "GET", s.URL+"/api/search?q=banana", nil, 200, &results)
	if len(results) != 1 || results[0].Seq != 3 {
		t.Fatal("recent event lost")
	}
	if _, err := h.db.Exec("DELETE FROM projects WHERE id='p'"); err != nil {
		t.Fatal(err)
	}
	request(t, c, "GET", s.URL+"/api/search?q=banana", nil, 200, &results)
	if len(results) != 0 {
		t.Fatal("deleted project search rows remain")
	}
}

func TestExactHistoryLimitDoesNotTruncate(t *testing.T) {
	h, s, c := testHub(t)
	scaleSession(t, h)
	login(t, c, s.URL)
	h.Config.HistoryLimit = 1
	p := &peer{send: make(chan proto.Message, 10)}
	event := proto.Message{
		Type:      "session.event",
		SessionID: "s",
		Seq:       1,
		Event: proto.Raw(
			map[string]any{"type": "assistant", "message": map[string]any{"content": "hello"}},
		),
	}
	h.mu.Lock()
	err := h.nodeMessage("laptop", p, event)
	h.mu.Unlock()
	if err != nil {
		t.Fatal(err)
	}
	ws := browser(t, c, s.URL)
	send(t, ws, proto.Message{Type: "sub", Stream: "session:s"})
	m := receive(t, ws, func(m proto.Message) bool { return true })
	if m.Type != "session.event" || m.Seq != 1 {
		t.Fatal("unexpected truncation")
	}
	h.mu.Lock()
	err = h.nodeMessage("laptop", p, event)
	h.mu.Unlock()
	if err != nil {
		t.Fatal(err)
	}
	results, err := h.search("hello")
	if err != nil || len(results) != 1 {
		t.Fatal("duplicate search result", err)
	}
}

func TestScaleMigrationBackfillsExistingEvents(t *testing.T) {
	dir := t.TempDir()
	db, err := sql.Open("sqlite", filepath.Join(dir, "switchboard.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if _, err = db.Exec("CREATE TABLE schema_migrations (name TEXT PRIMARY KEY)"); err != nil {
		t.Fatal(err)
	}
	entries, err := migrations.ReadDir("migrations")
	if err != nil {
		t.Fatal(err)
	}
	for _, entry := range entries {
		if entry.Name() >= "004_scale.sql" {
			continue
		}
		data, err := migrations.ReadFile("migrations/" + entry.Name())
		if err != nil {
			t.Fatal(err)
		}
		if _, err = db.Exec(string(data)); err != nil {
			t.Fatal(err)
		}
		if _, err = db.Exec("INSERT INTO schema_migrations VALUES(?)", entry.Name()); err != nil {
			t.Fatal(err)
		}
	}
	if _, err = db.Exec(`INSERT INTO projects(id,name,node_id) VALUES('p','job','laptop');
 INSERT INTO sessions(id,project_id,node_id,agent,cwd,title)
 VALUES('s','p','laptop','claude','/tmp','Legacy title');
 INSERT INTO session_events(session_id,seq,json) VALUES('s',42,'{"type":"assistant",` +
		`"message":{"content":[{"type":"text","text":"Legacy answer"}]}}');`); err != nil {
		t.Fatal(err)
	}
	if err = db.Close(); err != nil {
		t.Fatal(err)
	}
	migrated, err := openDB(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer migrated.Close()
	h := &Hub{db: migrated}
	results, err := h.search("Legacy")
	if err != nil || len(results) != 2 {
		t.Fatalf("backfill: %+v %v", results, err)
	}
	var created int64
	if err = migrated.QueryRow(
		"SELECT created_at FROM session_events WHERE session_id='s'",
	).Scan(&created); err != nil ||
		created < time.Now().Add(-time.Minute).Unix() {
		t.Fatal("missing legacy timestamp", err)
	}
	reopened, err := openDB(dir)
	if err != nil {
		t.Fatal(err)
	}
	reopened.Close()
}

func TestSubscribeReplaysOnlyWhatTheBrowserLacks(t *testing.T) {
	h, s, c := testHub(t)
	scaleSession(t, h)
	login(t, c, s.URL)
	for i := 1; i <= 20; i++ {
		if _, err := h.db.Exec(
			"INSERT INTO session_events(session_id,seq,json) VALUES('s',?,?)",
			i,
			fmt.Sprintf(`{"type":"assistant","message":{"content":[{"type":"text","text":"event %d"}]}}`, i),
		); err != nil {
			t.Fatal(err)
		}
	}
	ws := browser(t, c, s.URL)
	send(t, ws, proto.Message{Type: "sub", Stream: "session:s", ID: "live", Seq: -1})
	if m := receive(t, ws, func(m proto.Message) bool { return true }); m.ID != "live" || !m.OK {
		t.Fatalf("live-only watcher got history first: %+v", m)
	}
	send(t, ws, proto.Message{Type: "unsub", Stream: "session:s"})
	send(t, ws, proto.Message{Type: "sub", Stream: "session:s", ID: "since", Seq: 17})
	for seq := int64(18); seq <= 20; seq++ {
		if m := receive(
			t,
			ws,
			func(m proto.Message) bool { return m.Type == "session.event" || m.ID == "since" },
		); m.Seq != seq {
			t.Fatalf("want only events after 17, got %+v", m)
		}
	}
	receive(t, ws, func(m proto.Message) bool { return m.ID == "since" && m.OK })
}

func seedEvents(t *testing.T, h *Hub, n int) {
	t.Helper()
	for i := 1; i <= n; i++ {
		if _, err := h.db.Exec(
			"INSERT INTO session_events(session_id,seq,json) VALUES('s',?,?)",
			i,
			fmt.Sprintf(`{"type":"assistant","message":{"content":[{"type":"text","text":"e %d"}]}}`, i),
		); err != nil {
			t.Fatal(err)
		}
	}
}

func TestHistoryHint(t *testing.T) {
	h, _, _ := testHub(t)
	scaleSession(t, h)
	seedEvents(t, h, 200)
	h.Config.HistoryLimit = 100
	for _, tc := range []struct {
		hint  int64
		count int
		first int64
	}{
		{0, 100, 101},
		{30, 30, 171},
		{500, 100, 101}, // never more than the configured limit
		{-5, 100, 101},
	} {
		got, truncated, err := h.historySince("s", 0, tc.hint)
		if err != nil || !truncated || len(got) != tc.count || got[0].Seq != tc.first {
			t.Fatalf("hint %d: %d events, truncated=%v, err=%v", tc.hint, len(got), truncated, err)
		}
	}
	// Catch-up within the limit is unaffected by a hint.
	got, truncated, err := h.historySince("s", 195, 30)
	if err != nil || truncated || len(got) != 5 || got[0].Seq != 196 {
		t.Fatal("catch-up changed by hint", len(got), err)
	}
	// Too far behind falls back to the hinted recent page.
	got, truncated, err = h.historySince("s", 5, 30)
	if err != nil || !truncated || len(got) != 30 {
		t.Fatal("far-behind fallback ignores hint", len(got), err)
	}
	// Live-only watchers still get nothing.
	if got, _, _ = h.historySince("s", -1, 30); len(got) != 0 {
		t.Fatal("live-only watcher got history")
	}
}

func TestHistoryHintByteCap(t *testing.T) {
	h, _, _ := testHub(t)
	scaleSession(t, h)
	big := strings.Repeat("x", 20<<10)
	for i := 1; i <= 20; i++ {
		if _, err := h.db.Exec(
			"INSERT INTO session_events(session_id,seq,json) VALUES('s',?,?)",
			i,
			fmt.Sprintf(`{"type":"text","text":"%s"}`, big),
		); err != nil {
			t.Fatal(err)
		}
	}
	h.Config.HistoryLimit = 150
	got, truncated, err := h.historySince("s", 0, 100)
	if err != nil || !truncated || len(got) >= 10 || len(got) < 5 {
		t.Fatalf("byte cap: %d events, truncated=%v, err=%v", len(got), truncated, err)
	}
	if got, _, _ = h.historySince("s", 0, 0); len(got) != 20 {
		t.Fatal("unhinted history should keep all 20 events", len(got))
	}
}

func TestPingCommand(t *testing.T) {
	_, s, c := testHub(t)
	login(t, c, s.URL)
	ws := browser(t, c, s.URL)
	send(t, ws, proto.Message{Type: "ping", ID: "p1"})
	receive(t, ws, func(m proto.Message) bool { return m.Type == "reply" && m.ID == "p1" && m.OK })
}

func TestHistoryHintOverWebSocket(t *testing.T) {
	h, s, c := testHub(t)
	scaleSession(t, h)
	seedEvents(t, h, 100)
	login(t, c, s.URL)
	ws := browser(t, c, s.URL)
	send(t, ws, proto.Message{Type: "sub", Stream: "session:s", ID: "sub", HistLimit: 10})
	marker := receive(t, ws, func(m proto.Message) bool { return true })
	if marker.Type != "session.history_truncated" || marker.FirstSeq != 91 {
		t.Fatalf("wrong marker: %+v", marker)
	}
}

func TestGzipAPI(t *testing.T) {
	h, s, c := testHub(t)
	scaleSession(t, h)
	seedEvents(t, h, 100)
	login(t, c, s.URL)
	get := func(path, enc string) *http.Response {
		req, _ := http.NewRequest("GET", s.URL+path, nil)
		if enc != "" {
			req.Header.Set("Accept-Encoding", enc)
		}
		tr := &http.Transport{DisableCompression: true}
		cl := &http.Client{Jar: c.Jar, Transport: tr}
		resp, err := cl.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		return resp
	}
	resp := get("/api/sessions/s/events?limit=100", "gzip")
	defer resp.Body.Close()
	if resp.Header.Get("Content-Encoding") != "gzip" {
		t.Fatal("expected gzip", resp.Header)
	}
	zr, err := gzip.NewReader(resp.Body)
	if err != nil {
		t.Fatal(err)
	}
	var events []proto.Message
	if err := json.NewDecoder(zr).Decode(&events); err != nil || len(events) != 100 {
		t.Fatal("bad gzip body", len(events), err)
	}
	plain := get("/api/sessions/s/events?limit=100", "")
	defer plain.Body.Close()
	if plain.Header.Get("Content-Encoding") != "" {
		t.Fatal("compressed without Accept-Encoding")
	}
	// WebSocket upgrades are not wrapped.
	ws := browser(t, c, s.URL)
	send(t, ws, proto.Message{Type: "ping", ID: "p"})
	receive(t, ws, func(m proto.Message) bool { return m.ID == "p" && m.OK })
}

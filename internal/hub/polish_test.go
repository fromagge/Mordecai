package hub

import (
	"database/sql"
	"encoding/json"
	"path/filepath"
	"testing"

	"github.com/example/switchboard/internal/proto"
)

func TestPolishWorkstreamMerge(t *testing.T) {
	h, server, client := testHub(t)
	login(t, client, server.URL)
	var p Project
	request(
		t,
		client,
		"POST",
		server.URL+"/api/projects",
		map[string]any{"name": "Polish", "node_id": "laptop", "default_cwd": "/repos"},
		201,
		&p,
	)
	target, err := h.saveWorkstream(
		Workstream{
			ProjectID: p.ID,
			Name:      "Construction Portal",
			Aliases:   []string{"Building Portal"},
		},
	)
	if err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{
		"The Construction Project Portal App",
		"construction-portal-service",
		"Building Portal UI",
		"Construction Portal Mobile",
	} {
		id, err := h.ensureWorkstream(p.ID, name, "")
		if err != nil || id != target.ID {
			t.Fatalf("%q: %s %v", name, id, err)
		}
	}
	source, err := h.saveWorkstream(
		Workstream{ProjectID: p.ID, Name: "Legacy Portal", MatchPaths: []string{"/repos/legacy"}},
	)
	if err != nil {
		t.Fatal(err)
	}
	if source.Color == target.Color || source.Color == "" {
		t.Fatal("colors not allocated", source, target)
	}
	metadataExec(
		t,
		h.db,
		`INSERT INTO sessions(id,project_id,node_id,agent,cwd,title,workstream_id)
		VALUES('merge-chat',?,'laptop','claude','/repos','Test',?)`,
		p.ID,
		source.ID,
	)
	metadataExec(
		t,
		h.db,
		"INSERT INTO tickets(project_id,key,workstream_id) VALUES(?,'MP-23',?)",
		p.ID,
		source.ID,
	)
	metadataExec(
		t,
		h.db,
		"INSERT INTO board_notes(project_id,workstream_id,body_md) VALUES(?,?,'note')",
		p.ID,
		source.ID,
	)
	var result map[string]bool
	request(
		t,
		client,
		"POST",
		server.URL+"/api/workstreams/"+source.ID+"/merge",
		map[string]string{"into_id": target.ID},
		200,
		&result,
	)
	for _, table := range []string{"sessions", "tickets", "board_notes"} {
		var id string
		if err = h.db.QueryRow(
			"SELECT workstream_id FROM "+table+" WHERE project_id=?",
			p.ID,
		).Scan(&id); err != nil ||
			id != target.ID {
			t.Fatal(table, id, err)
		}
	}
	id, err := h.matchingWorkstream(p.ID, "Legacy Portal")
	if err != nil || id != target.ID {
		t.Fatal(id, err)
	}
	request(
		t,
		client,
		"POST",
		server.URL+"/api/workstreams/"+target.ID+"/merge",
		map[string]string{"into_id": target.ID},
		400,
		nil,
	)
}
func TestPolishAutomaticDedupeAndCleanup(t *testing.T) {
	h, server, client := testHub(t)
	login(t, client, server.URL)
	var p Project
	request(
		t,
		client,
		"POST",
		server.URL+"/api/projects",
		map[string]string{"name": "Dedupe", "node_id": "laptop"},
		201,
		&p,
	)
	for _, row := range []struct {
		id, name string
		manual   int
	}{
		{"a", "Construction Portal", 0},
		{"b", "Construction Project Portal", 0},
		{"c", "Construction Portal App", 1},
		{"empty", "Empty", 0},
		{"manual", "Manual", 1},
	} {
		metadataExec(
			t,
			h.db,
			"INSERT INTO workstreams(id,project_id,name,slug,manual) VALUES(?,?,?,?,?)",
			row.id,
			p.ID,
			row.name,
			row.id,
			row.manual,
		)
	}
	for _, id := range []string{"a", "b", "c"} {
		metadataExec(
			t,
			h.db,
			`INSERT INTO sessions(id,project_id,node_id,agent,cwd,title,workstream_id)
			VALUES(?,?,'laptop','claude','/repos','Test',?)`,
			id,
			p.ID,
			id,
		)
	}
	metadataExec(t, h.db, "DELETE FROM schema_migrations WHERE name='v2_workstream_dedupe'")
	if err := h.polishWorkstreams(); err != nil {
		t.Fatal(err)
	}
	ws, err := h.workstreams(p.ID)
	if err != nil || len(ws) != 3 {
		t.Fatalf("%+v %v", ws, err)
	}
	for _, w := range ws {
		if w.Color == "" {
			t.Fatal("missing color")
		}
		if w.ID == "b" || w.ID == "empty" {
			t.Fatal("not removed", w)
		}
	}
	chat, _ := h.session("b")
	if chat.WorkstreamID != "a" {
		t.Fatal(chat)
	}
}
func TestSwitchboardInitWarning(t *testing.T) {
	for _, status := range []string{"connected", "failed", "pending"} {
		raw := proto.Raw(
			map[string]any{
				"type":        "system",
				"subtype":     "init",
				"mcp_servers": []any{map[string]string{"name": "switchboard", "status": status}},
			},
		)
		var e map[string]any
		json.Unmarshal(warnSwitchboardInit(raw), &e)
		if (e["warning"] != nil) != (status != "connected") {
			t.Fatal(status, e)
		}
	}
	if sameWorkstream("Sample Tracker", "Shipment Tracker") ||
		sameWorkstream("Portal", "Construction Portal") {
		t.Fatal("overbroad match")
	}
}

func TestImportedTimestampBackfill(t *testing.T) {
	dir := t.TempDir()
	db, err := sql.Open("sqlite", filepath.Join(dir, "switchboard.db"))
	if err != nil {
		t.Fatal(err)
	}
	_, err = db.Exec("CREATE TABLE schema_migrations(name TEXT PRIMARY KEY)")
	if err != nil {
		t.Fatal(err)
	}
	entries, _ := migrations.ReadDir("migrations")
	for _, entry := range entries {
		if entry.Name() >= "010" {
			break
		}
		raw, _ := migrations.ReadFile("migrations/" + entry.Name())
		if _, err = db.Exec(string(raw)); err != nil {
			t.Fatal(err)
		}
		if _, err = db.Exec("INSERT INTO schema_migrations(name) VALUES(?)", entry.Name()); err != nil {
			t.Fatal(err)
		}
	}
	for _, query := range []string{
		"INSERT INTO projects(id,name,node_id) VALUES('p','Project','node')",
		`INSERT INTO sessions(id,project_id,node_id,agent,cwd,title,source)
		VALUES('old','p','node','claude','/repos','Imported','imported')`,
		`INSERT INTO session_events(session_id,seq,json) VALUES
		('old',1,'{"type":"user","timestamp":"2025-01-02T10:00:00+02:00"}'),
		('old',2,'{"type":"assistant","timestamp":"2025-01-03T12:30:00Z"}'),
		('old',3,'{"type":"user","timestamp":"invalid"}')`,
	} {
		if _, err = db.Exec(query); err != nil {
			t.Fatal(err)
		}
	}
	db.Close()
	db, err = openDB(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	var first, last string
	if err = db.QueryRow(
		"SELECT created_at,updated_at FROM sessions WHERE id='old'",
	).Scan(&first, &last); err != nil {
		t.Fatal(err)
	}
	if first != "2025-01-02T08:00:00Z" || last != "2025-01-03T12:30:00Z" {
		t.Fatal(first, last)
	}
}

func TestFailedSwitchboardInitWarningPersistsAndFansOut(t *testing.T) {
	h, _, browser := pushHub(t)
	node := &peer{send: make(chan proto.Message, 10)}
	m := proto.Message{
		Type:      "session.event",
		SessionID: "s",
		Seq:       1,
		Event: proto.Raw(
			map[string]any{
				"type":        "system",
				"subtype":     "init",
				"session_id":  "cli-warning",
				"mcp_servers": []any{map[string]string{"name": "switchboard", "status": "failed"}},
			},
		),
	}
	h.mu.Lock()
	err := h.nodeMessage("laptop", node, m)
	h.mu.Unlock()
	if err != nil {
		t.Fatal(err)
	}
	live := nextMetadata(t, browser)
	var event struct{ Warning struct{ Type, Text string } }
	if err = json.Unmarshal(live.Event, &event); err != nil || event.Warning.Type != "stderr" ||
		event.Warning.Text == "" {
		t.Fatal(string(live.Event), err)
	}
	history, err := h.history("s")
	if err != nil || len(history) != 1 || string(history[0].Event) != string(live.Event) {
		t.Fatal(history, err)
	}
	s, err := h.session("s")
	if err != nil || s.CLISessionID != "cli-warning" {
		t.Fatal(s, err)
	}
}

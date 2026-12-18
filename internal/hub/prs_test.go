package hub

import (
	"encoding/json"
	"strings"
	"testing"
	"time"
)

func TestEventPRs(t *testing.T) {
	isCreate := func(id string) bool { return id == "create" }
	created := eventPRs(
		json.RawMessage(
			`{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"create",`+
				`"content":"https://github.com/acmefashions/sample-tracker-svc/pull/190\n"}]}}`,
		),
		isCreate,
	)
	if created["https://github.com/acmefashions/sample-tracker-svc/pull/190"] != "created" {
		t.Fatalf("gh pr create output = %v", created)
	}
	edited := eventPRs(
		json.RawMessage(
			`{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"edit",`+
				`"content":"ok\nhttps://github.com/o/r/pull/238942\n"}]}}`,
		),
		isCreate,
	)
	if edited["https://github.com/o/r/pull/238942"] != "mentioned" {
		t.Fatalf("gh pr edit output counted as created: %v", edited)
	}
	mentioned := eventPRs(
		json.RawMessage(
			`{"type":"assistant","message":{"content":[{"type":"text",`+
				`"text":"Opened https://github.com/Delta-Co/delta-elvis-web-app/pull/3154 `+
				`and saw /pull/3145"}]}}`,
		),
		isCreate,
	)
	if len(mentioned) != 1 ||
		mentioned["https://github.com/Delta-Co/delta-elvis-web-app/pull/3154"] != "mentioned" {
		t.Fatalf("assistant mention = %v", mentioned)
	}
	long := strings.Repeat("x", 400)
	if got := eventPRs(
		json.RawMessage(
			`{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"x",`+
				`"content":"12 Delta | push https://github.com/o/r/pull/3022 `+long+`"}]}}`,
		),
		isCreate,
	); got != nil {
		t.Fatalf("long tool output counted as this chat's PR: %v", got)
	}
	if eventPRs(
		json.RawMessage(
			`{"type":"assistant","message":{"content":[{"type":"text","text":"no links"}]}}`,
		),
		isCreate,
	) != nil {
		t.Fatal("found PRs in plain text")
	}
}

func TestRecordPRsShowsOnSession(t *testing.T) {
	h, _, _ := testHub(t)
	metadataExec(t, h.db, "INSERT INTO projects(id,name,node_id) VALUES('p','P','laptop')")
	metadataExec(
		t,
		h.db,
		`INSERT INTO sessions(id,project_id,node_id,agent,cwd,title,status)
		VALUES('s','p','laptop','claude','/r','Chat','idle')`,
	)
	u := "https://github.com/o/r/pull/7"
	if !h.recordPRs(
		"s",
		3,
		json.RawMessage(
			`{"type":"assistant","message":{"content":[{"type":"text","text":"see `+u+`"}]}}`,
		),
	) {
		t.Fatal("first mention not recorded")
	}
	metadataExec(
		t,
		h.db,
		"INSERT INTO session_events(session_id,seq,json) VALUES('s',4,?)",
		`{"type":"assistant","message":{"content":[{"type":"tool_use","id":"t1","name":"Bash",`+
			`"input":{"command":"gh pr create --fill"}}]}}`,
	)
	if h.recordPRs(
		"s",
		4,
		json.RawMessage(
			`{"type":"assistant","message":{"content":[{"type":"text","text":"`+u+`"}]}}`,
		),
	) {
		t.Fatal("duplicate mention reported as a change")
	}
	if !h.recordPRs(
		"s",
		5,
		json.RawMessage(
			`{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"t1",`+
				`"content":"`+u+`"}]}}`,
		),
	) {
		t.Fatal("upgrade to created not recorded")
	}
	s, _ := h.session("s")
	var prs []struct{ URL, Kind string }
	json.Unmarshal(s.PRs, &prs)
	if len(prs) != 1 || prs[0].URL != u || prs[0].Kind != "created" {
		t.Fatalf("session prs = %s", s.PRs)
	}
}

func TestPRBackfillIdempotent(t *testing.T) {
	h, _, _ := testHub(t)
	deadline := time.Now().Add(5 * time.Second)
	for {
		var done string
		if h.db.QueryRow("SELECT value FROM settings WHERE key='prs_backfilled_v2'").
			Scan(&done) ==
			nil {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("startup backfill did not finish")
		}
		time.Sleep(time.Millisecond)
	}
	metadataExec(t, h.db, "DELETE FROM settings WHERE key='prs_backfilled_v2'")
	metadataExec(t, h.db, "INSERT INTO projects(id,name,node_id) VALUES('p','P','laptop')")
	metadataExec(
		t,
		h.db,
		`INSERT INTO sessions(id,project_id,node_id,agent,cwd,title,status)
		VALUES('s','p','laptop','claude','/r','Chat','idle')`,
	)
	events := []string{
		`{"type":"assistant","message":{"content":[{"type":"text",` +
			`"text":"https://github.com/o/r/pull/7"}]}}`,
		`{"type":"assistant","message":{"content":[{"type":"tool_use","id":"t1","name":"Bash",` +
			`"input":{"command":"cd /r && gh pr create --title x"}}]}}`,
		`{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"t1",` +
			`"content":"https://github.com/o/r/pull/7"}]}}`,
		`{"type":"assistant","message":{"content":[{"type":"text",` +
			`"text":"https://github.com/o/r/pull/7"}]}}`,
	}
	for i, event := range events {
		metadataExec(
			t,
			h.db,
			"INSERT INTO session_events(session_id,seq,json) VALUES('s',?,?)",
			i+1,
			event,
		)
	}
	metadataExec(
		t,
		h.db,
		`INSERT INTO session_prs(session_id,url,kind,seq)
		VALUES('s','https://github.com/o/r/pull/8','created',1)`,
	)
	h.backfillPRs()
	h.backfillPRs()
	var stale string
	h.db.QueryRow("SELECT kind FROM session_prs WHERE url LIKE '%/pull/8'").Scan(&stale)
	if stale != "mentioned" {
		t.Fatalf("stale created row kept kind %q", stale)
	}
	var kind string
	var seq, count int
	if err := h.db.QueryRow(
		"SELECT kind,seq FROM session_prs WHERE url LIKE '%/pull/7'",
	).Scan(&kind, &seq); err != nil {
		t.Fatal(err)
	}
	h.db.QueryRow("SELECT count(*) FROM session_prs").Scan(&count)
	if kind != "created" || seq != 1 || count != 2 {
		t.Fatalf("kind=%s seq=%d count=%d", kind, seq, count)
	}
}

package hub

import (
	"bytes"
	"compress/gzip"
	"context"
	"testing"
	"time"
)

func useEvent(blocks ...string) string {
	s := `{"type":"assistant","message":{"content":[`
	for i, b := range blocks {
		if i > 0 {
			s += ","
		}
		s += b
	}
	return s + `]}}`
}

const (
	skillBlock = `{"type":"tool_use","name":"Skill","input":{"skill":"superpowers:brainstorming"}}`
	toolBlock  = `{"type":"tool_use","name":"mcp__switchboard__get_tool","input":{"name":"pdf-fill"}}`
	mcpBlock   = `{"type":"tool_use","name":"mcp__other__ping","input":{}}`
)

func usesOf(t *testing.T, h *Hub, sid string) map[string]int {
	t.Helper()
	rows, err := h.db.Query(`SELECT kind||':'||name,count FROM chat_uses WHERE session_id=?`, sid)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	out := map[string]int{}
	for rows.Next() {
		var k string
		var n int
		rows.Scan(&k, &n)
		out[k] = n
	}
	return out
}

// quietBackfill waits for the hub's own startup backfill (empty here) before a test drives it.
func quietBackfill(t *testing.T, h *Hub) {
	t.Helper()
	for i := 0; i < 200; i++ {
		var done int
		h.db.QueryRow(`SELECT done FROM chat_uses_backfill`).Scan(&done)
		if done == 1 {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatal("startup backfill never finished")
}

func seedChat(t *testing.T, h *Hub, id, title string) {
	metadataExec(
		t,
		h.db,
		`INSERT OR IGNORE INTO projects(id,name,node_id) VALUES('p','P','laptop')`,
	)
	metadataExec(t, h.db,
		`INSERT INTO sessions(id,project_id,node_id,agent,cwd,title,status)
		VALUES(?,'p','laptop','claude','/x',?,'running')`, id, title)
}

func TestChatUsesTrigger(t *testing.T) {
	h, _, _ := testHub(t)
	seedChat(t, h, "s", "Chat")
	evs := []string{
		useEvent(skillBlock, toolBlock, mcpBlock),
		useEvent(`{"type":"tool_use","name":"Skill","input":{"skill":"brainstorming"}}`, toolBlock),
		`{"type":"user","message":{"content":[` + skillBlock + `]}}`,
	}
	for i, ev := range evs {
		metadataExec(
			t,
			h.db,
			`INSERT INTO session_events(session_id,seq,json,created_at) VALUES('s',?,?,100)`,
			i+1,
			ev,
		)
	}
	got := usesOf(t, h, "s")
	want := map[string]int{
		"skill:brainstorming": 2, "toolbox:pdf-fill": 2,
		"mcp:mcp__switchboard__get_tool": 2, "mcp:mcp__other__ping": 1,
	}
	if len(got) != len(want) {
		t.Fatalf("got %v", got)
	}
	for k, n := range want {
		if got[k] != n {
			t.Fatalf("%s = %d, want %d (%v)", k, got[k], n, got)
		}
	}
}

func TestChatUsesBackfill(t *testing.T) {
	h, _, _ := testHub(t)
	quietBackfill(t, h)
	seedChat(t, h, "live", "Live chat")
	metadataExec(t, h.db, `DROP TRIGGER session_events_chat_uses`)
	for i := 1; i <= 650; i++ {
		metadataExec(t, h.db,
			`INSERT INTO session_events(session_id,seq,json,created_at) VALUES('live',?,?,50)`,
			i, useEvent(skillBlock))
	}
	var buf bytes.Buffer
	zw := gzip.NewWriter(&buf)
	zw.Write([]byte("[" + useEvent(skillBlock, toolBlock) + "]"))
	zw.Close()
	metadataExec(t, h.db,
		`INSERT INTO session_archive(session_id,project_id,title,deleted_at,events)
		VALUES('gone','p','Archived title','2020-01-01T00:00:00Z',?)`, buf.Bytes())
	// Resume from 300 done: only rows 301..650 count.
	metadataExec(t, h.db,
		`UPDATE chat_uses_backfill SET events_upto=(SELECT MAX(rowid) FROM session_events),
		events_done=300,done=0,archive_before='2030-01-01T00:00:00Z'`)
	h.backfillChatUses(context.Background())
	if n := usesOf(t, h, "live")["skill:brainstorming"]; n != 350 {
		t.Fatalf("live skill count = %d", n)
	}
	if g := usesOf(t, h, "gone"); g["skill:brainstorming"] != 1 || g["toolbox:pdf-fill"] != 1 {
		t.Fatalf("gone = %v", g)
	}
	h.backfillChatUses(context.Background()) // finished: no double count
	if n := usesOf(t, h, "live")["skill:brainstorming"]; n != 350 {
		t.Fatalf("rerun count = %d", n)
	}
}

func TestChatUsesBackfillSkipsTriggerRows(t *testing.T) {
	h, _, _ := testHub(t)
	seedChat(t, h, "s", "Chat")
	metadataExec(t, h.db,
		`INSERT INTO session_events(session_id,seq,json,created_at) VALUES('s',1,?,5)`,
		useEvent(skillBlock))
	h.backfillChatUses(context.Background())
	if n := usesOf(t, h, "s")["skill:brainstorming"]; n != 1 {
		t.Fatalf("count = %d", n)
	}
}

func TestSkillUsesEndpointDeletedChat(t *testing.T) {
	h, s, c := testHub(t)
	login(t, c, s.URL)
	seedChat(t, h, "live", "Live chat")
	metadataExec(t, h.db, `INSERT INTO chat_log(session_id,project_id,title,ended_at,end_kind)
		VALUES('gone','p','Logged title','2020-01-01T00:00:00Z','delete')`)
	for _, id := range []string{"live", "gone"} {
		metadataExec(t, h.db,
			`INSERT INTO chat_uses(session_id,kind,name,count,first_at,last_at)
			VALUES(?,'skill','gsap',3,10,?)`, id, map[string]int{"live": 200, "gone": 100}[id])
	}
	var got []chatUseRow
	request(t, c, "GET", s.URL+"/api/settings/skills/uses?name=x:gsap", nil, 200, &got)
	if len(got) != 2 || got[0].ChatID != "live" || got[0].Deleted ||
		got[1].Title != "Logged title" || !got[1].Deleted || got[1].Count != 3 {
		t.Fatalf("got %+v", got)
	}
}

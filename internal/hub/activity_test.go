package hub

import (
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/example/switchboard/internal/proto"
)

func activityRows(t *testing.T, h *Hub, where string) []map[string]any {
	t.Helper()
	rows, err := h.records("SELECT * FROM activity_log WHERE " + where + " ORDER BY id")
	if err != nil {
		t.Fatal(err)
	}
	return rows
}

func TestDeviceLabel(t *testing.T) {
	for ua, want := range map[string]string{
		"Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36":         "Android · Chrome",
		"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/17.0 Safari/605.1.15":     "Mac · Safari",
		"Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605 Version/17.0 Mobile Safari/604": "iPhone · Safari",
		"curl/8.4.0": "Script",
		"":           "Unknown device",
	} {
		if got := deviceLabel(ua); got != want {
			t.Errorf("%q: got %q want %q", ua, got, want)
		}
	}
}

func TestAPIDeleteWritesActivityRow(t *testing.T) {
	h, s, c := testHub(t)
	login(t, c, s.URL)
	seedMemoryProject(t, h)
	req, _ := http.NewRequest("DELETE", s.URL+"/api/sessions/chat", nil)
	req.Header.Set("User-Agent", "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36")
	res, err := c.Do(req)
	if err != nil || res.StatusCode != 200 {
		t.Fatalf("delete: %v %v", err, res)
	}
	res.Body.Close()
	rows := activityRows(t, h, "action='delete'")
	if len(rows) != 1 {
		t.Fatalf("rows = %d", len(rows))
	}
	r := rows[0]
	if r["actor_kind"] != "user" || r["target_id"] != "chat" || r["target_title"] != "Chat" ||
		!strings.Contains(r["actor"].(string), "Android · Chrome") {
		t.Fatalf("row = %v", r)
	}
	var out struct {
		Entries []map[string]any `json:"entries"`
	}
	request(t, c, "GET", s.URL+"/api/activity?q=android&kind=user", nil, 200, &out)
	if len(out.Entries) != 1 {
		t.Fatalf("filtered entries = %d", len(out.Entries))
	}
	// Reads are not logged.
	n := len(activityRows(t, h, "1=1"))
	request(t, c, "GET", s.URL+"/api/state", nil, 200, nil)
	if len(activityRows(t, h, "1=1")) != n {
		t.Fatal("a GET was logged")
	}
}

func TestBulkLogsOneRowPerChat(t *testing.T) {
	h, s, c := testHub(t)
	login(t, c, s.URL)
	seedMemoryProject(t, h)
	metadataExec(t, h.db, `INSERT INTO sessions(id,project_id,node_id,agent,cwd,title,status)
		VALUES('two','p','laptop','team','/tmp','Two','sleeping')`)
	request(t, c, "POST", s.URL+"/api/sessions/bulk",
		map[string]any{"ids": []string{"chat", "two", "missing"}, "action": "archive"}, 200, nil)
	rows := activityRows(t, h, "action='archive'")
	if len(rows) != 2 {
		t.Fatalf("rows = %d (a failed id must not be logged)", len(rows))
	}
}

func TestAgentToolCallWritesAgentRow(t *testing.T) {
	h, _, _ := testHub(t)
	seedMemoryProject(t, h)
	if _, err := h.hubCall("laptop", "chat", "add_todo",
		proto.Raw(map[string]string{"title": "Backfill orders", "details": "x"})); err != nil {
		t.Fatal(err)
	}
	rows := activityRows(t, h, "actor_kind='agent'")
	if len(rows) != 1 || rows[0]["action"] != "todo_add" || rows[0]["actor_id"] != "chat" ||
		rows[0]["actor"] != "Chat" || rows[0]["target_title"] != "Backfill orders" {
		t.Fatalf("rows = %v", rows)
	}
	if _, err := h.hubCall("laptop", "chat", "list_todos", nil); err != nil {
		t.Fatal(err)
	}
	if len(activityRows(t, h, "1=1")) != 1 {
		t.Fatal("a read tool call was logged")
	}
}

func TestAutomaticDeletesAreSystemRows(t *testing.T) {
	h, _, _ := testHub(t)
	metadataExec(t, h.db, "INSERT INTO projects(id,name,node_id) VALUES('p','P','laptop')")
	metadataExec(t, h.db, `INSERT INTO sessions(id,project_id,node_id,agent,cwd,title,status)
		VALUES('empty','p','laptop','claude','/tmp','Nothing','sleeping')`)
	metadataExec(t, h.db, "UPDATE sessions SET updated_at=? WHERE id='empty'",
		time.Now().Add(-time.Hour).UTC().Format(time.RFC3339))
	h.tidyEmpty()
	rows := activityRows(t, h, "actor_kind='system'")
	if len(rows) != 1 || rows[0]["actor"] != "tidy" || rows[0]["action"] != "delete" {
		t.Fatalf("rows = %v", rows)
	}
}

func TestPruneActivityKeeps180Days(t *testing.T) {
	h, _, _ := testHub(t)
	old := time.Now().AddDate(0, 0, -181).UTC().Format(time.RFC3339)
	metadataExec(t, h.db, `INSERT INTO activity_log(at,actor_kind,action) VALUES(?,'system','old')`, old)
	h.logActivity(systemActor("x"), "new", "", "", "", nil)
	if err := h.pruneActivity(); err != nil {
		t.Fatal(err)
	}
	if len(activityRows(t, h, "action='old'")) != 0 || len(activityRows(t, h, "action='new'")) != 1 {
		t.Fatal("prune kept the wrong rows")
	}
}

func deleteAndList(t *testing.T, h *Hub, s string, c *http.Client) []map[string]any {
	t.Helper()
	var out struct {
		Chats []map[string]any `json:"chats"`
	}
	request(t, c, "GET", s+"/api/deleted", nil, 200, &out)
	return out.Chats
}

func TestRestoreBringsBackChatAndEvents(t *testing.T) {
	h, s, c := testHub(t)
	login(t, c, s.URL)
	seedMemoryProject(t, h)
	metadataExec(t, h.db, "UPDATE sessions SET cli_session_id='cli-1' WHERE id='chat'")
	for i, ev := range []string{
		`{"type":"user","message":{"content":"hello"}}`,
		`{"type":"assistant","message":{"content":"hi"}}`,
	} {
		metadataExec(t, h.db, "INSERT INTO session_events(session_id,seq,json) VALUES('chat',?,?)", i+1, ev)
	}
	request(t, c, "DELETE", s.URL+"/api/sessions/chat", nil, 200, nil)
	if _, err := h.session("chat"); err == nil {
		t.Fatal("not deleted")
	}
	// The node transcript is kept for the restore window.
	var next string
	h.db.QueryRow("SELECT next_try FROM node_cleanup WHERE method='history.delete'").Scan(&next)
	if next == "" || next <= now() {
		t.Fatalf("history.delete not delayed: %q", next)
	}
	list := deleteAndList(t, h, s.URL, c)
	if len(list) != 1 || list[0]["session_id"] != "chat" || list[0]["title"] != "Chat" ||
		list[0]["project"] != "Project" || list[0]["deleted_by_kind"] != "user" {
		t.Fatalf("list = %v", list)
	}
	request(t, c, "POST", s.URL+"/api/deleted/chat/restore", nil, 200, nil)
	got, err := h.session("chat")
	if err != nil || got.Status != "sleeping" || got.Title != "Chat" || got.CLISessionID != "cli-1" {
		t.Fatalf("restored = %+v %v", got, err)
	}
	var n int
	h.db.QueryRow("SELECT count(*) FROM session_events WHERE session_id='chat'").Scan(&n)
	if n != 2 {
		t.Fatalf("events = %d", n)
	}
	h.db.QueryRow("SELECT count(*) FROM node_cleanup WHERE method='history.delete'").Scan(&n)
	if n != 0 {
		t.Fatal("transcript delete still queued")
	}
	if len(deleteAndList(t, h, s.URL, c)) != 0 {
		t.Fatal("still listed as deleted")
	}
	var state struct {
		Sessions []Session `json:"sessions"`
	}
	request(t, c, "GET", s.URL+"/api/state", nil, 200, &state)
	found := false
	for _, x := range state.Sessions {
		found = found || x.ID == "chat"
	}
	if !found {
		t.Fatal("restored chat not in state")
	}
	if len(activityRows(t, h, "action='restore'")) != 1 {
		t.Fatal("restore not logged")
	}
	request(t, c, "POST", s.URL+"/api/deleted/chat/restore", nil, 404, nil)
}

func TestRestoreClearsCLISessionWhenTranscriptIsGone(t *testing.T) {
	h, s, c := testHub(t)
	login(t, c, s.URL)
	seedMemoryProject(t, h)
	metadataExec(t, h.db, "UPDATE sessions SET cli_session_id='cli-1' WHERE id='chat'")
	request(t, c, "DELETE", s.URL+"/api/sessions/chat", nil, 200, nil)
	metadataExec(t, h.db, "DELETE FROM node_cleanup") // the node already deleted it
	request(t, c, "POST", s.URL+"/api/deleted/chat/restore", nil, 200, nil)
	got, _ := h.session("chat")
	if got.CLISessionID != "" {
		t.Fatalf("cli session kept: %q", got.CLISessionID)
	}
}

func TestDeletedListHidesOldAndIncinerated(t *testing.T) {
	h, s, c := testHub(t)
	login(t, c, s.URL)
	seedMemoryProject(t, h)
	metadataExec(t, h.db, `INSERT INTO sessions(id,project_id,node_id,agent,cwd,title,status)
		VALUES('old','p','laptop','team','/tmp','Old','sleeping'),
		('burnt','p','laptop','team','/tmp','Burnt','sleeping')`)
	request(t, c, "DELETE", s.URL+"/api/sessions/old", nil, 200, nil)
	request(t, c, "DELETE", s.URL+"/api/sessions/burnt?incinerate=1", nil, 200, nil)
	request(t, c, "DELETE", s.URL+"/api/sessions/chat", nil, 200, nil)
	metadataExec(t, h.db, "UPDATE session_archive SET deleted_at=? WHERE session_id='old'",
		time.Now().AddDate(0, 0, -8).UTC().Format(time.RFC3339))
	list := deleteAndList(t, h, s.URL, c)
	if len(list) != 1 || list[0]["session_id"] != "chat" {
		t.Fatalf("list = %v", list)
	}
	request(t, c, "POST", s.URL+"/api/deleted/old/restore", nil, 404, nil)
	var n int
	h.db.QueryRow("SELECT count(*) FROM session_archive WHERE session_id='old'").Scan(&n)
	if n != 1 {
		t.Fatal("the archive row must stay for memory")
	}
}

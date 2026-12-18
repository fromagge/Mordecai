package hub

import (
	"context"
	"encoding/json"
	"testing"
)

func seedChatLog(t *testing.T, h *Hub) Session {
	t.Helper()
	_, s := seedMemoryProject(t, h)
	metadataExec(t, h.db, "UPDATE sessions SET model='opus', last_cost_usd=0.5 WHERE id='chat'")
	metadataExec(t, h.db,
		`INSERT INTO roles(id,project_id,name,instructions_md,source,created_at,updated_at)
		VALUES('r1','p','Reviewer','x','user','',''),('r2','p','Builder','x','user','','')`)
	metadataExec(t, h.db, `INSERT INTO session_events(session_id,seq,json) VALUES
		('chat',1,'{"type":"user","message":{"content":"please review the parser"}}'),
		('chat',2,'{"type":"user","message":{"content":[{"type":"tool_result","content":"ok"}]}}'),
		('chat',3,'{"type":"user","message":{"content":"and the lexer"}}'),
		('chat',4,'{"type":"result","total_cost_usd":0.5}'),
		('chat',5,'{"type":"result","total_cost_usd":1.0}'),
		('chat',6,'{"type":"result","total_cost_usd":0.25}'),
		('chat',7,'{"type":"result","total_cost_usd":0.5}')`)
	return s
}

func chatLogOf(t *testing.T, h *Hub, id string) chatLogRow {
	t.Helper()
	c, err := scanChatLog(h.db.QueryRow(
		"SELECT "+chatLogCols+" FROM chat_log WHERE session_id=?", id))
	if err != nil {
		t.Fatal(err)
	}
	return c
}

func TestChatLogOnDeleteKeepsAnalysisAndRoleSwitches(t *testing.T) {
	h, server, client := testHub(t)
	login(t, client, server.URL)
	s := seedChatLog(t, h)
	request(t, client, "PATCH", server.URL+"/api/sessions/chat",
		map[string]any{"role_id": "r1"}, 200, nil)
	request(t, client, "PATCH", server.URL+"/api/sessions/chat",
		map[string]any{"role_id": "r2"}, 200, nil)
	request(t, client, "PATCH", server.URL+"/api/sessions/chat",
		map[string]any{"role_id": "r2"}, 200, nil) // unchanged: no entry
	metadataExec(t, h.db,
		`INSERT INTO session_analysis(session_id,status,result) VALUES('chat','done',?)`,
		`{"one_line":"Reviewed the parser","summary_md":"- fixed it","outcome":"done",
		"tags":["parser"],"files":["a.go"],"tickets":["ABC-1"]}`)
	if err := h.deleteSession(context.Background(), s.ID, false); err != nil {
		t.Fatal(err)
	}
	c := chatLogOf(t, h, "chat")
	if c.EndKind != "delete" || c.Title != "Chat" || c.WorkstreamName != "Backend" ||
		c.Model != "opus" || c.CostUSD != 1.5 || c.UserTurns != 2 ||
		c.FirstMessage != "please review the parser" ||
		c.OneLine != "Reviewed the parser" || c.SummaryMD != "- fixed it" {
		t.Fatalf("row: %+v", c)
	}
	var hist []roleEntry
	json.Unmarshal(c.RoleHistory, &hist)
	if len(hist) != 2 || hist[0].RoleName != "Reviewer" || hist[1].RoleName != "Builder" ||
		hist[1].By != "change" {
		t.Fatalf("history: %+v", hist)
	}
	if string(c.TicketKeys) != `["ABC-1"]` || string(c.Files) != `["a.go"]` {
		t.Fatalf("tickets %s files %s", c.TicketKeys, c.Files)
	}
	var list struct {
		Items []chatLogRow `json:"items"`
		Total int          `json:"total"`
	}
	request(t, client, "GET", server.URL+"/api/chat-log?project=p", nil, 200, &list)
	if list.Total != 1 || len(list.Items) != 1 || list.Items[0].SummaryMD != "" {
		t.Fatalf("list: %+v", list)
	}
	request(t, client, "GET", server.URL+"/api/chat-log?project=other", nil, 200, &list)
	if list.Total != 0 {
		t.Fatal("project filter ignored")
	}
	var one chatLogRow
	request(t, client, "GET", server.URL+"/api/chat-log/chat", nil, 200, &one)
	if one.SummaryMD != "- fixed it" {
		t.Fatalf("detail: %+v", one)
	}
	request(t, client, "GET", server.URL+"/api/chat-log/nope", nil, 404, nil)
}

func TestChatLogOnIncinerateWithoutAnalysisSurvivesForget(t *testing.T) {
	h, _, _ := testHub(t)
	s := seedChatLog(t, h)
	if err := h.deleteSession(context.Background(), s.ID, true); err != nil {
		t.Fatal(err)
	}
	c := chatLogOf(t, h, "chat")
	if c.EndKind != "incinerate" || c.OneLine != "" || c.UserTurns != 2 ||
		c.FirstMessage != "please review the parser" || c.Title != "Chat" {
		t.Fatalf("row: %+v", c)
	}
}

func TestRoleHistoryRecordsStartAndRoleDeletion(t *testing.T) {
	h, server, client := testHub(t)
	login(t, client, server.URL)
	seedChatLog(t, h)
	if err := logRole(h.db, "chat", "r1", "start"); err != nil {
		t.Fatal(err)
	}
	metadataExec(t, h.db, "UPDATE sessions SET role_id='r1' WHERE id='chat'")
	request(t, client, "DELETE", server.URL+"/api/roles/r1", nil, 200, nil)
	rows, err := h.records("SELECT role_id,role_name,by FROM session_role_log ORDER BY id")
	if err != nil {
		t.Fatal(err)
	}
	if len(rows) != 2 || rows[0]["role_name"] != "Reviewer" || rows[1]["role_id"] != "" ||
		rows[1]["by"] != "role deleted" {
		t.Fatalf("rows: %v", rows)
	}
	s, _ := h.session("chat")
	if err := h.deleteSession(context.Background(), s.ID, true); err != nil {
		t.Fatal(err)
	}
	var n int
	h.db.QueryRow("SELECT COUNT(*) FROM session_role_log").Scan(&n)
	var hist []roleEntry
	json.Unmarshal(chatLogOf(t, h, "chat").RoleHistory, &hist)
	if n != 2 || len(hist) != 2 {
		t.Fatalf("role log rows %d, copied %d", n, len(hist))
	}
}

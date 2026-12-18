package hub

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestDeleteChatsTool(t *testing.T) {
	h, _ := handoffFixture(t)
	metadataExec(t, h.db, `UPDATE sessions SET parent_id='root' WHERE id='s'`)
	for _, row := range [][3]string{
		{"root", "p", ""}, {"old", "p", ""}, {"kid", "p", "old"},
	} {
		metadataExec(t, h.db, `INSERT INTO sessions(id,project_id,node_id,agent,cwd,title,status,
			parent_id) VALUES(?,?,'laptop','claude-team','/repo',?,'exited',?)`,
			row[0], row[1], "Chat "+row[0], row[2])
	}
	metadataExec(t, h.db, `INSERT INTO projects(id,name,node_id) VALUES('q','Other','laptop')`)
	metadataExec(t, h.db, `INSERT INTO sessions(id,project_id,node_id,agent,cwd,title,status)
		VALUES('far','q','laptop','claude-team','/x','Elsewhere','exited')`)
	call := func(method, ids string) (string, error) {
		out, err := h.hubCall("laptop", "s", method, json.RawMessage(`{"ids":`+ids+`}`))
		b, _ := json.Marshal(out)
		return string(b), err
	}
	for _, ids := range []string{`["s"]`, `["root"]`, `["far"]`, `["nope"]`, `[]`} {
		if _, err := call("delete_chats_preview", ids); err == nil {
			t.Fatalf("%s must be refused", ids)
		}
	}
	out, err := call("delete_chats_preview", `["old","old"]`)
	if err != nil || !strings.Contains(out, `"title":"Chat old"`) ||
		!strings.Contains(out, `"children":1`) || strings.Count(out, `"id"`) != 1 {
		t.Fatalf("preview: %s %v", out, err)
	}
	out, err = call("delete_chats_confirmed", `["old"]`)
	if err != nil || !strings.Contains(out, `"deleted":["old"]`) {
		t.Fatalf("delete: %s %v", out, err)
	}
	for _, id := range []string{"old", "kid"} {
		var pending bool
		err := h.db.QueryRow("SELECT delete_pending FROM sessions WHERE id=?", id).Scan(&pending)
		if err == nil && !pending {
			t.Fatalf("%s still there", id)
		}
	}
}

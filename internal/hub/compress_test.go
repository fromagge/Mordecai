package hub

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/example/switchboard/internal/proto"
)

func compressPost(h *Hub, method, id string) *httptest.ResponseRecorder {
	w := httptest.NewRecorder()
	h.api(w, httptest.NewRequest(method, "/api/sessions/"+id+"/compress", nil))
	return w
}

func compressAsks(sent []proto.Message, id string) int {
	n := 0
	for _, m := range sent {
		if m.Type == "session.input" && m.SessionID == id &&
			strings.Contains(m.Text, "`compress` tool") {
			n++
		}
	}
	return n
}

// child "k" of "s" has a grandchild "g"; "s" itself hangs under "root".
func compressTreeFixture(t *testing.T) (*Hub, func() []proto.Message) {
	h, sent := handoffFixture(t)
	for _, q := range []string{
		"UPDATE sessions SET parent_id='root',spawn='handoff' WHERE id='s'",
		`INSERT INTO sessions(id,project_id,node_id,agent,cwd,title,status,parent_id,spawn)
		VALUES('root','p','laptop','claude-team','/repo','Root','idle','','')`,
		`INSERT INTO sessions(id,project_id,node_id,agent,cwd,title,status,parent_id,spawn)
		VALUES('k','p','laptop','claude-team','/repo','Kid','idle','s','handoff')`,
		`INSERT INTO sessions(id,project_id,node_id,agent,cwd,title,status,parent_id,spawn)
		VALUES('g','p','laptop','claude-team','/repo','Grandkid','idle','k','handoff')`,
	} {
		metadataExec(t, h.db, q)
	}
	return h, sent
}

func TestCompressQueuesWhileADescendantIsBusy(t *testing.T) {
	h, sent := compressTreeFixture(t)
	metadataExec(t, h.db, "UPDATE sessions SET status='running' WHERE id='g'")
	w := compressPost(h, http.MethodPost, "s")
	if w.Code != 200 || !strings.Contains(w.Body.String(), `"busy":1`) {
		t.Fatalf("post: %d %s", w.Code, w.Body)
	}
	if s, _ := h.session("s"); s.CompressState != compressQueued {
		t.Fatalf("state = %q", s.CompressState)
	}
	if compressAsks(sent(), "s") != 0 {
		t.Fatal("asked while a descendant ran")
	}
	if w = compressPost(h, http.MethodPost, "s"); w.Code != 409 {
		t.Fatalf("second post: %d", w.Code)
	}
	// The grandchild ends its turn: the ancestor is asked.
	metadataExec(t, h.db, "UPDATE sessions SET status='idle' WHERE id='g'")
	h.compressTurnEnded("g")
	if s, _ := h.session("s"); s.CompressState != compressAsked {
		t.Fatalf("state = %q", s.CompressState)
	}
	if compressAsks(sent(), "s") != 1 {
		t.Fatalf("asks = %d", compressAsks(sent(), "s"))
	}
	for _, id := range []string{"k", "g"} {
		if !strings.Contains(lastInput(sent(), "s"), id) {
			t.Fatalf("ask misses %s", id)
		}
	}
	h.sweepCompress() // does not ask twice
	if compressAsks(sent(), "s") != 1 {
		t.Fatal("asked twice")
	}
}

func lastInput(sent []proto.Message, id string) string {
	out := ""
	for _, m := range sent {
		if m.Type == "session.input" && m.SessionID == id {
			out = m.Text
		}
	}
	return out
}

func TestCompressAsksAtOnceWhenIdleAndCancels(t *testing.T) {
	h, sent := compressTreeFixture(t)
	w := compressPost(h, http.MethodPost, "s")
	if w.Code != 200 || !strings.Contains(w.Body.String(), `"busy":0`) {
		t.Fatalf("post: %d %s", w.Code, w.Body)
	}
	if compressAsks(sent(), "s") != 1 {
		t.Fatal("not asked")
	}
	if w = compressPost(h, http.MethodDelete, "s"); w.Code != 200 {
		t.Fatalf("cancel: %d", w.Code)
	}
	if s, _ := h.session("s"); s.CompressState != "" {
		t.Fatalf("state = %q", s.CompressState)
	}
	if w = compressPost(h, http.MethodDelete, "s"); w.Code != 409 {
		t.Fatalf("cancel twice: %d", w.Code)
	}
}

func TestCompressToolCardThenAskedPath(t *testing.T) {
	h, sent := compressTreeFixture(t)
	call := func(method, args string) (any, error) {
		return h.hubCall("laptop", "s", method, json.RawMessage(args))
	}
	out, err := call("compress_preview", `{}`)
	if err != nil {
		t.Fatal(err)
	}
	chats := out.(map[string]any)["chats"].([]map[string]any)
	if len(chats) != 3 || chats[0]["id"] != "s" {
		t.Fatalf("card = %+v", chats)
	}
	// Not asked yet: confirming only queues; no replacement is made.
	out, err = call("compress_confirmed", `{"title":"x","brief_md":"- a"}`)
	if err != nil || !strings.Contains(out.(map[string]string)["next"], "end your turn") {
		t.Fatalf("confirm: %v %v", out, err)
	}
	if s, _ := h.session("s"); s.CompressState == "" || s.CompressInto != "" {
		t.Fatalf("state = %+v", s)
	}
	// Once asked, preview skips the card and a missing brief is refused.
	metadataExec(t, h.db, "UPDATE sessions SET compress_state='asked',starred=1,"+
		"created_at='2026-01-02T03:04:05Z' WHERE id='s'")
	out, _ = call("compress_preview", `{}`)
	if out.(map[string]bool)["asked"] != true {
		t.Fatalf("preview = %v", out)
	}
	if _, err = call("compress_confirmed", `{"title":"x"}`); err == nil {
		t.Fatal("empty brief accepted")
	}
	out, err = call("compress_confirmed", `{"brief_md":"- goal: ship\n- k did x"}`)
	if err != nil {
		t.Fatal(err)
	}
	id := out.(map[string]string)["chat_id"]
	n, err := h.session(id)
	if err != nil {
		t.Fatal(err)
	}
	// Same tree spot, same title.
	if n.ParentID != "root" || n.Spawn != "handoff" || n.Title != "Export job" ||
		n.ProjectID != "p" || n.Model != "opus" {
		t.Fatalf("replacement = %+v", n)
	}
	// Same star and same sidebar position (the sidebar orders by created_at).
	if !n.Starred || n.CreatedAt != "2026-01-02T03:04:05Z" {
		t.Fatalf("starred=%v created_at=%q", n.Starred, n.CreatedAt)
	}
	start := lastStart(sent(), id)
	if start == nil ||
		!strings.Contains(start.Prompt, "replaces \"Export job\" and its 2 sub-chats") ||
		!strings.Contains(start.Prompt, "- k did x") {
		t.Fatalf("start = %+v", start)
	}
	if s, _ := h.session("s"); s.CompressState != compressDone || s.CompressInto != id {
		t.Fatalf("old = %+v", s)
	}
}

func TestCompressDeletesTheSubtreeAfterTheTurn(t *testing.T) {
	h, _ := compressTreeFixture(t)
	metadataExec(t, h.db,
		"UPDATE sessions SET compress_state='done',compress_into='new' WHERE id='s'")
	metadataExec(t, h.db, "UPDATE sessions SET status='running' WHERE id='k'")
	h.finishCompress("s") // a descendant is busy: wait
	if _, err := h.session("s"); err != nil {
		t.Fatal("deleted while a descendant ran")
	}
	metadataExec(t, h.db, "UPDATE sessions SET status='idle' WHERE id='k'")
	h.compressTurnEnded("k")
	for _, id := range []string{"s", "k", "g"} {
		var gone bool
		if s, err := h.session(id); err != nil || s.Status == "deleted" {
			gone = true
		}
		var pending int
		h.db.QueryRow("SELECT COUNT(*) FROM sessions WHERE id=? AND delete_pending=0", id).
			Scan(&pending)
		if !gone && pending != 0 {
			t.Fatalf("%s survived", id)
		}
	}
	if _, err := h.session("root"); err != nil {
		t.Fatal("parent deleted")
	}
}

func TestCompressDeletedMessageNamesTheReplacement(t *testing.T) {
	m := deletedMsg(Session{ID: "s", CompressState: compressDone, CompressInto: "n"})
	if m.Type != "session.deleted" || m.ID != "s" || m.Text != "n" || m.Reason != "compressed" {
		t.Fatalf("msg = %+v", m)
	}
	if m = deletedMsg(Session{ID: "s"}); m.Text != "" || m.Reason != "" {
		t.Fatalf("plain = %+v", m)
	}
}

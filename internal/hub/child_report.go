package hub

import (
	"encoding/json"
	"net/http"
	"strings"
)

// The last agent should always report back. A handoff child that finishes (or is deleted) leaves
// one short report for its parent chat. It costs no model tokens and never starts a parent turn:
// the parent only gets its unread badge, and the UI shows the report beside "Continued in".
//
// The report is kept in child_reports, not in the parent's session_events: node-assigned event
// numbers would collide with a hub-made row and the node's real event would be dropped.

// reportChild records the report once per child. ended is true when the chat is being deleted.
func (h *Hub) reportChild(s Session, a Analysis, ended bool) {
	if s.ParentID == "" || s.Spawn != "handoff" || s.CompressState == compressDone {
		return // a compressed chat's replacement stands in its place
	}
	switch a.Outcome {
	case "done", "blocked", "question":
	default:
		if !ended {
			return
		}
	}
	title := strings.TrimSpace(s.Title)
	text := "↳ " + title
	switch {
	case a.OneLine != "" && a.Outcome != "":
		text += " finished: " + a.OneLine
	case ended:
		text += " was deleted"
	default:
		text += " finished"
	}
	res, err := h.execMetadata(
		false,
		s.ParentID,
		`INSERT OR IGNORE INTO child_reports(child_id,parent_id,title,outcome,one_line,text,created_at)
		SELECT ?,id,?,?,?,?,? FROM sessions WHERE id=?`,
		s.ID, title, a.Outcome, a.OneLine, text, now(), s.ParentID,
	)
	if err != nil {
		return
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return
	}
	// Unread badge for the parent: attention at its latest event, read mark just behind it.
	h.execMetadata(
		false,
		s.ParentID,
		`UPDATE sessions SET
		attention_seq=MAX(attention_seq,m),read_seq=MIN(read_seq,m-1)
		FROM (SELECT COALESCE(MAX(seq),0) AS m FROM session_events WHERE session_id=?)
		WHERE id=? AND m>0`,
		s.ParentID, s.ParentID,
	)
	h.scheduleMetadata(metadataKey{id: s.ParentID})
}

// childItem is one child in the parent's list.
type childItem struct {
	ID      string `json:"id"`
	Title   string `json:"title"`
	Status  string `json:"status"` // live chats: the session status; gone chats: "deleted"
	Outcome string `json:"outcome"`
	OneLine string `json:"one_line"`
	EndedAt string `json:"ended_at,omitempty"`
	Deleted bool   `json:"deleted"`
	Report  string `json:"report,omitempty"`
}

// children lists a chat's handoff children: live ones, then archived or deleted ones.
func (h *Hub) children(id string) ([]childItem, error) {
	out := []childItem{}
	seen := map[string]bool{}
	reports := map[string]string{}
	rr, err := h.db.Query("SELECT child_id,text FROM child_reports WHERE parent_id=?", id)
	if err != nil {
		return nil, err
	}
	for rr.Next() {
		var c, t string
		if err = rr.Scan(&c, &t); err != nil {
			rr.Close()
			return nil, err
		}
		reports[c] = t
	}
	rr.Close()
	live, err := h.db.Query(
		`SELECT s.id,s.title,s.status,s.created_at,COALESCE(a.result,'{}')
		FROM sessions s LEFT JOIN session_analysis a ON a.session_id=s.id
		WHERE s.parent_id=? AND s.spawn='handoff' ORDER BY s.created_at,s.id`, id)
	if err != nil {
		return nil, err
	}
	for live.Next() {
		var c childItem
		var created, raw string
		if err = live.Scan(&c.ID, &c.Title, &c.Status, &created, &raw); err != nil {
			live.Close()
			return nil, err
		}
		var a Analysis
		json.Unmarshal([]byte(raw), &a)
		c.Outcome, c.OneLine, c.Report = a.Outcome, a.OneLine, reports[c.ID]
		seen[c.ID] = true
		out = append(out, c)
	}
	live.Close()
	gone, err := h.db.Query(
		`SELECT r.session_id,r.title,r.deleted_at,r.analysis,COALESCE(l.end_kind,'delete')
		FROM session_archive r LEFT JOIN chat_log l ON l.session_id=r.session_id
		WHERE json_extract(r.session,'$.parent_id')=? AND json_extract(r.session,'$.spawn')='handoff'
		ORDER BY r.created_at,r.session_id`, id)
	if err != nil {
		return nil, err
	}
	for gone.Next() {
		var c childItem
		var raw, kind string
		if err = gone.Scan(&c.ID, &c.Title, &c.EndedAt, &raw, &kind); err != nil {
			gone.Close()
			return nil, err
		}
		var a Analysis
		json.Unmarshal([]byte(raw), &a)
		c.Status, c.Deleted = "deleted", true
		c.Outcome, c.OneLine, c.Report = a.Outcome, a.OneLine, reports[c.ID]
		seen[c.ID] = true
		out = append(out, c)
	}
	gone.Close()
	// Incinerated chats leave no archive; their report still says what happened.
	left, err := h.db.Query(
		`SELECT child_id,title,outcome,one_line,text,created_at FROM child_reports
		WHERE parent_id=? ORDER BY created_at`, id)
	if err != nil {
		return nil, err
	}
	defer left.Close()
	for left.Next() {
		var c childItem
		if err = left.Scan(&c.ID, &c.Title, &c.Outcome, &c.OneLine, &c.Report, &c.EndedAt); err != nil {
			return nil, err
		}
		if !seen[c.ID] {
			c.Status, c.Deleted = "deleted", true
			out = append(out, c)
		}
	}
	return out, left.Err()
}

// childrenAPI serves GET /api/sessions/<id>/children.
func (h *Hub) childrenAPI(w http.ResponseWriter, r *http.Request) bool {
	parts := strings.Split(strings.TrimPrefix(r.URL.Path, "/api/"), "/")
	if len(parts) != 3 || parts[0] != "sessions" || parts[2] != "children" ||
		r.Method != http.MethodGet {
		return false
	}
	kids, err := h.children(parts[1])
	if err != nil {
		fail(w, 400, err)
		return true
	}
	respond(w, 200, map[string]any{"children": kids})
	return true
}

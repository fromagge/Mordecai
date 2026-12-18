package hub

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"

	"github.com/example/switchboard/internal/proto"
)

type Todo struct {
	ID           int64  `json:"id"`
	ProjectID    string `json:"project_id"`
	SessionID    string `json:"session_id"`
	WorkstreamID string `json:"workstream_id"`
	TicketKey    string `json:"ticket_key"`
	Title        string `json:"title"`
	BodyMD       string `json:"body_md"`
	Status       string `json:"status"`
	CreatedAt    string `json:"created_at"`
	DoneAt       string `json:"done_at"`
}

const todoCols = "id,project_id,session_id,workstream_id,ticket_key,title,body_md,status," +
	"created_at,done_at"

func scanTodo(row interface{ Scan(...any) error }) (Todo, error) {
	var t Todo
	err := row.Scan(
		&t.ID,
		&t.ProjectID,
		&t.SessionID,
		&t.WorkstreamID,
		&t.TicketKey,
		&t.Title,
		&t.BodyMD,
		&t.Status,
		&t.CreatedAt,
		&t.DoneAt,
	)
	return t, err
}
func (h *Hub) todo(id int64) (Todo, error) {
	return scanTodo(h.db.QueryRow("SELECT "+todoCols+" FROM todos WHERE id=?", id))
}
func (h *Hub) todos(project, status string) ([]Todo, error) {
	rows, err := h.db.Query(
		"SELECT "+todoCols+" FROM todos WHERE (?='' OR project_id=?) AND (?='' OR status=?) "+
			"ORDER BY id DESC",
		project,
		project,
		status,
		status,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Todo{}
	for rows.Next() {
		t, err := scanTodo(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, t)
	}
	return out, rows.Err()
}
func validTodo(t Todo) error {
	if strings.TrimSpace(t.Title) == "" || len(t.Title) > 300 {
		return fmt.Errorf("todo title must contain 1–300 bytes")
	}
	if len(t.BodyMD) > 16384 {
		return fmt.Errorf("todo details must be at most 16384 bytes")
	}
	if t.Status != "open" && t.Status != "done" {
		return fmt.Errorf("todo status must be open or done")
	}
	if t.TicketKey != "" && !validTicket(t.TicketKey) {
		return fmt.Errorf("invalid ticket")
	}
	return nil
}
func (h *Hub) addTodo(t Todo) (Todo, error) {
	t.Title = strings.TrimSpace(t.Title)
	t.Status = "open"
	if err := validTodo(t); err != nil {
		return t, err
	}
	if _, err := h.project(t.ProjectID); err != nil {
		return t, err
	}
	if t.SessionID != "" {
		s, err := h.session(t.SessionID)
		if err != nil {
			return t, err
		}
		if s.ProjectID != t.ProjectID {
			return t, fmt.Errorf("chat outside project")
		}
		if t.WorkstreamID == "" {
			t.WorkstreamID = s.WorkstreamID
		}
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	res, err := h.db.Exec(
		"INSERT INTO todos(project_id,session_id,workstream_id,ticket_key,title,body_md) "+
			"VALUES(?,?,?,?,?,?)",
		t.ProjectID,
		t.SessionID,
		t.WorkstreamID,
		t.TicketKey,
		t.Title,
		t.BodyMD,
	)
	if err != nil {
		return t, err
	}
	id, _ := res.LastInsertId()
	if t, err = h.todo(id); err != nil {
		return t, err
	}
	h.broadcast(proto.Message{Type: "todo.updated", Todo: proto.Raw(t)})
	return t, nil
}
func (h *Hub) saveTodo(t Todo) (Todo, error) {
	t.Title = strings.TrimSpace(t.Title)
	if err := validTodo(t); err != nil {
		return t, err
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	_, err := h.db.Exec(`UPDATE todos SET title=?,body_md=?,status=?,
 done_at=CASE
  WHEN ?='done' AND status<>'done' THEN strftime('%Y-%m-%dT%H:%M:%SZ','now')
  WHEN ?='open' THEN ''
  ELSE done_at END
 WHERE id=?`,
		t.Title, t.BodyMD, t.Status, t.Status, t.Status, t.ID)
	if err != nil {
		return t, err
	}
	if t, err = h.todo(t.ID); err != nil {
		return t, err
	}
	h.broadcast(proto.Message{Type: "todo.updated", Todo: proto.Raw(t)})
	return t, nil
}
func (h *Hub) deleteTodo(id int64) error {
	h.mu.Lock()
	defer h.mu.Unlock()
	res, err := h.db.Exec("DELETE FROM todos WHERE id=?", id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	h.broadcast(proto.Message{Type: "todo.deleted", ID: fmt.Sprint(id)})
	return nil
}

func (h *Hub) todoAPI(w http.ResponseWriter, r *http.Request) bool {
	parts := strings.Split(strings.TrimPrefix(r.URL.Path, "/api/"), "/")
	var result any
	var err error
	status := 200
	switch {
	case len(parts) == 1 && parts[0] == "todos" && r.Method == "GET":
		result, err = h.todos(r.URL.Query().Get("project_id"), r.URL.Query().Get("status"))
	case len(parts) == 3 && parts[0] == "projects" && parts[2] == "todos" && r.Method == "POST":
		var t Todo
		if err = decode(w, r, &t); err == nil {
			t.ProjectID = parts[1]
			result, err = h.addTodo(t)
			status = 201
		}
	case len(parts) == 2 && parts[0] == "todos" && (r.Method == "PATCH" || r.Method == "DELETE"):
		var id int64
		if _, err = fmt.Sscan(parts[1], &id); err != nil {
			break
		}
		if r.Method == "DELETE" {
			err = h.deleteTodo(id)
			result = map[string]bool{"ok": err == nil}
			break
		}
		var t Todo
		if t, err = h.todo(id); err != nil {
			break
		}
		var body map[string]json.RawMessage
		if err = decode(w, r, &body); err == nil {
			err = patchFields(&t, body, "title|body_md|status")
		}
		if err == nil {
			result, err = h.saveTodo(t)
		}
	default:
		return false
	}
	if err != nil {
		status = 400
		if err == sql.ErrNoRows {
			status = 404
		}
		fail(w, status, err)
	} else {
		respond(w, status, result)
	}
	return true
}

func (h *Hub) todoCall(s Session, method string, raw json.RawMessage) (any, error) {
	var p struct {
		ID      int64  `json:"id"`
		Title   string `json:"title"`
		Details string `json:"details"`
		Ticket  string `json:"ticket"`
	}
	if len(raw) > 0 {
		if err := json.Unmarshal(raw, &p); err != nil {
			return nil, err
		}
	}
	switch method {
	case "add_todo":
		ticket := p.Ticket
		if ticket == "" {
			var keys []string
			json.Unmarshal(s.TicketKeys, &keys)
			if len(keys) > 0 {
				ticket = keys[0]
			}
		}
		return h.addTodo(
			Todo{
				ProjectID:    s.ProjectID,
				SessionID:    s.ID,
				WorkstreamID: s.WorkstreamID,
				TicketKey:    ticket,
				Title:        p.Title,
				BodyMD:       p.Details,
			},
		)
	case "list_todos":
		return h.todos(s.ProjectID, "open")
	case "complete_todo":
		t, err := h.todo(p.ID)
		if err != nil {
			return nil, err
		}
		if t.ProjectID != s.ProjectID {
			return nil, fmt.Errorf("todo outside project")
		}
		t.Status = "done"
		return h.saveTodo(t)
	}
	return nil, fmt.Errorf("unknown hub method")
}

package hub

import (
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/example/switchboard/internal/proto"
)

const chatLogFirstMessage = 400

type execer interface {
	Exec(query string, args ...any) (sql.Result, error)
}

// logRole appends one entry to a chat's role history. An empty roleID records
// the role being cleared. by says why: start, change or role deleted.
func logRole(db execer, sessionID, roleID, by string) error {
	_, err := db.Exec(
		`INSERT INTO session_role_log(session_id,role_id,role_name,at,by)
		VALUES(?,?,COALESCE((SELECT name FROM roles WHERE id=?),''),?,?)`,
		sessionID, roleID, roleID, now(), by,
	)
	return err
}

// chatLogFacts are the parts of a log row that come from the transcript. They are read
// before the hub lock is taken, so the transaction only does small indexed lookups.
type chatLogFacts struct {
	userTurns    int
	firstMessage string
	costUSD      float64
}

// chatCost totals a chat's spend from its result events. Each result carries the running
// total of the agent process that produced it, so a drop means a restart or resume began a
// new count: close the old one and start again.
func (h *Hub) chatCost(id string) float64 {
	rows, err := h.db.Query(
		`SELECT json_extract(json,'$.total_cost_usd') FROM session_events
		WHERE session_id=? AND json_extract(json,'$.type')='result'
		AND json_type(json,'$.total_cost_usd') IN ('real','integer') ORDER BY seq`, id)
	if err != nil {
		return 0
	}
	defer rows.Close()
	total, prev := 0.0, 0.0
	for rows.Next() {
		var c float64
		if rows.Scan(&c) != nil {
			continue
		}
		if c < prev {
			total += prev
		}
		prev = c
	}
	return total + prev
}

func (h *Hub) chatLogFacts(id string) chatLogFacts {
	f := chatLogFacts{costUSD: h.chatCost(id)}
	rows, err := h.db.Query(
		`SELECT json FROM session_events
		WHERE session_id=? AND json_extract(json,'$.type')='user' ORDER BY seq`, id)
	if err != nil {
		return f
	}
	defer rows.Close()
	for rows.Next() {
		var raw string
		var v map[string]any
		if rows.Scan(&raw) != nil || json.Unmarshal([]byte(raw), &v) != nil {
			continue
		}
		m, _ := v["message"].(map[string]any)
		text := strings.TrimSpace(contentText(m))
		if text == "" {
			continue // a tool result, not something the user typed
		}
		if f.userTurns == 0 {
			f.firstMessage = text
			if utf8.RuneCountInString(text) > chatLogFirstMessage {
				f.firstMessage = string([]rune(text)[:chatLogFirstMessage]) + "…"
			}
		}
		f.userTurns++
	}
	return f
}

type roleEntry struct {
	RoleID   string `json:"role_id"`
	RoleName string `json:"role_name"`
	At       string `json:"at"`
	By       string `json:"by"`
}

// writeChatLog records how a chat ended. It runs inside removeSession's transaction.
func writeChatLog(tx *sql.Tx, s Session, incinerate bool, f chatLogFacts) error {
	var a Analysis
	var raw string
	err := tx.QueryRow(
		"SELECT result FROM session_analysis WHERE session_id=? AND result<>'{}'", s.ID,
	).Scan(&raw)
	if err != nil && err != sql.ErrNoRows {
		return err
	}
	if raw != "" {
		json.Unmarshal([]byte(raw), &a) // a half-written analysis still leaves the rest usable
	}
	history := []roleEntry{}
	rows, err := tx.Query(
		"SELECT role_id,role_name,at,by FROM session_role_log WHERE session_id=? ORDER BY id",
		s.ID,
	)
	if err != nil {
		return err
	}
	for rows.Next() {
		var e roleEntry
		if err = rows.Scan(&e.RoleID, &e.RoleName, &e.At, &e.By); err != nil {
			rows.Close()
			return err
		}
		history = append(history, e)
	}
	rows.Close()
	if err = rows.Err(); err != nil {
		return err
	}
	if len(history) == 0 && s.RoleID != "" {
		// The role was set before role history was kept.
		e := roleEntry{RoleID: s.RoleID, At: s.CreatedAt, By: "unknown"}
		tx.QueryRow("SELECT name FROM roles WHERE id=?", s.RoleID).Scan(&e.RoleName)
		history = append(history, e)
	}
	var wsName string
	if s.WorkstreamID != "" {
		tx.QueryRow("SELECT name FROM workstreams WHERE id=?", s.WorkstreamID).Scan(&wsName)
	}
	tickets := string(s.TicketKeys)
	if tickets == "" || tickets == "null" || tickets == "[]" {
		tickets = string(proto.Raw(nonNil(a.Tickets)))
	}
	title := s.Title
	if title == "" {
		title = a.Title
	}
	cost := f.costUSD
	if s.LastCostUSD != nil && *s.LastCostUSD > cost {
		cost = *s.LastCostUSD
	}
	kind := "delete"
	if incinerate {
		kind = "incinerate"
	}
	_, err = tx.Exec(
		`INSERT OR REPLACE INTO chat_log(
		session_id,project_id,title,created_at,ended_at,end_kind,agent,model,role_history,
		workstream_id,workstream_name,ticket_keys,one_line,summary_md,outcome,tags,files,
		cost_usd,user_turns,first_message)
		VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
		s.ID, s.ProjectID, title, s.CreatedAt, now(), kind, s.Agent, s.Model,
		string(proto.Raw(history)), s.WorkstreamID, wsName, tickets, a.OneLine, a.SummaryMD,
		a.Outcome, string(proto.Raw(nonNil(a.Tags))), string(proto.Raw(nonNil(a.Files))),
		cost, f.userTurns, f.firstMessage,
	)
	if err != nil {
		return err
	}
	routing, err := routingJSON(tx, s.ID)
	if err != nil {
		return err
	}
	if _, err = tx.Exec("UPDATE chat_log SET routing=? WHERE session_id=?", routing, s.ID); err != nil {
		return err
	}
	_, err = tx.Exec("DELETE FROM session_routing WHERE session_id=?", s.ID)
	return err
}

func nonNil(v []string) []string {
	if v == nil {
		return []string{}
	}
	return v
}

const chatLogCols = "session_id,project_id,title,created_at,ended_at,end_kind,agent,model," +
	"role_history,workstream_id,workstream_name,ticket_keys,one_line,summary_md,outcome," +
	"tags,files,cost_usd,user_turns,first_message,routing"

type chatLogRow struct {
	SessionID      string          `json:"session_id"`
	ProjectID      string          `json:"project_id"`
	Title          string          `json:"title"`
	CreatedAt      string          `json:"created_at"`
	EndedAt        string          `json:"ended_at"`
	EndKind        string          `json:"end_kind"`
	Agent          string          `json:"agent"`
	Model          string          `json:"model"`
	RoleHistory    json.RawMessage `json:"role_history"`
	WorkstreamID   string          `json:"workstream_id"`
	WorkstreamName string          `json:"workstream_name"`
	TicketKeys     json.RawMessage `json:"ticket_keys"`
	OneLine        string          `json:"one_line"`
	SummaryMD      string          `json:"summary_md"`
	Outcome        string          `json:"outcome"`
	Tags           json.RawMessage `json:"tags"`
	Files          json.RawMessage `json:"files"`
	CostUSD        float64         `json:"cost_usd"`
	UserTurns      int             `json:"user_turns"`
	FirstMessage   string          `json:"first_message"`
	Routing        json.RawMessage `json:"routing"`
}

func scanChatLog(sc interface{ Scan(...any) error }) (c chatLogRow, err error) {
	var hist, tickets, tags, files, routing string
	err = sc.Scan(&c.SessionID, &c.ProjectID, &c.Title, &c.CreatedAt, &c.EndedAt, &c.EndKind,
		&c.Agent, &c.Model, &hist, &c.WorkstreamID, &c.WorkstreamName, &tickets, &c.OneLine,
		&c.SummaryMD, &c.Outcome, &tags, &files, &c.CostUSD, &c.UserTurns, &c.FirstMessage,
		&routing)
	c.RoleHistory, c.TicketKeys = json.RawMessage(hist), json.RawMessage(tickets)
	c.Tags, c.Files, c.Routing = json.RawMessage(
		tags,
	), json.RawMessage(
		files,
	), json.RawMessage(
		routing,
	)
	return c, err
}

// chatLogList pages the log, newest first. The list leaves out the long summary.
func (h *Hub) chatLogList(project, kind string, limit, offset int) (map[string]any, error) {
	where, args := "1=1", []any{}
	if project != "" {
		where += " AND project_id=?"
		args = append(args, project)
	}
	if kind != "" {
		where += " AND end_kind=?"
		args = append(args, kind)
	}
	var total int
	if err := h.db.QueryRow("SELECT COUNT(*) FROM chat_log WHERE "+where, args...).
		Scan(&total); err != nil {
		return nil, err
	}
	rows, err := h.db.Query(
		"SELECT "+chatLogCols+" FROM chat_log WHERE "+where+
			" ORDER BY ended_at DESC, session_id LIMIT ? OFFSET ?",
		append(args, limit, offset)...,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := []chatLogRow{}
	for rows.Next() {
		c, err := scanChatLog(rows)
		if err != nil {
			return nil, err
		}
		c.SummaryMD = ""
		items = append(items, c)
	}
	return map[string]any{"items": items, "total": total}, rows.Err()
}

func (h *Hub) chatLogAPI(w http.ResponseWriter, r *http.Request) bool {
	path := r.URL.Path
	if r.Method != http.MethodGet ||
		(path != "/api/chat-log" && !strings.HasPrefix(path, "/api/chat-log/")) {
		return false
	}
	if path == "/api/chat-log" {
		q := r.URL.Query()
		kind := q.Get("kind")
		if kind != "" && kind != "delete" && kind != "incinerate" {
			fail(w, 400, errors.New("kind: delete or incinerate"))
			return true
		}
		limit, _ := strconv.Atoi(q.Get("limit"))
		if limit <= 0 || limit > 200 {
			limit = 50
		}
		offset, _ := strconv.Atoi(q.Get("offset"))
		out, err := h.chatLogList(q.Get("project"), kind, limit, max(offset, 0))
		if err != nil {
			fail(w, 500, err)
			return true
		}
		respond(w, 200, out)
		return true
	}
	c, err := scanChatLog(h.db.QueryRow(
		"SELECT "+chatLogCols+" FROM chat_log WHERE session_id=?",
		strings.TrimPrefix(path, "/api/chat-log/"),
	))
	if err == sql.ErrNoRows {
		fail(w, 404, errors.New("not in the chat log"))
	} else if err != nil {
		fail(w, 500, err)
	} else {
		respond(w, 200, c)
	}
	return true
}

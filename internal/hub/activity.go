package hub

import (
	"bytes"
	"compress/gzip"
	"database/sql"
	"encoding/json"
	"fmt"
	"github.com/example/switchboard/internal/proto"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
)

const (
	activityKeepDays = 180
	deletedKeepDays  = 7
)

// actor is who did something: a person at a browser, a chat's agent, or one of the hub's own jobs.
type actor struct {
	Kind string // user, agent, system
	Name string
	ID   string // an agent's chat id
}

func systemActor(job string) actor { return actor{Kind: "system", Name: job} }

func agentActor(s Session) actor {
	return actor{Kind: "agent", Name: s.Title, ID: s.ID}
}

type actorKey struct{}

// userActor describes the person behind a request: login, device label and address.
func (h *Hub) userActor(r *http.Request) actor {
	id, _ := r.Context().Value(identityKey{}).(identity)
	who := id.Name
	if who == "" {
		who = id.Email
	}
	if who == "" {
		who = id.Subject
	}
	if who == "" {
		who = "admin"
	}
	ip := r.RemoteAddr
	if h.authn != nil {
		ip = h.clientIP(r)
	}
	return actor{Kind: "user", Name: who + " · " + deviceLabel(r.UserAgent()) + " · " + ip}
}

// deviceLabel turns a User-Agent into "Android · Chrome" or "Mac · Safari".
func deviceLabel(ua string) string {
	l := strings.ToLower(ua)
	if l == "" {
		return "Unknown device"
	}
	if strings.HasPrefix(l, "curl") || strings.Contains(l, "python") || strings.HasPrefix(l, "go-http") {
		return "Script"
	}
	osName := "Unknown"
	switch {
	case strings.Contains(l, "android"):
		osName = "Android"
	case strings.Contains(l, "iphone"):
		osName = "iPhone"
	case strings.Contains(l, "ipad"):
		osName = "iPad"
	case strings.Contains(l, "cros"):
		osName = "ChromeOS"
	case strings.Contains(l, "windows"):
		osName = "Windows"
	case strings.Contains(l, "macintosh") || strings.Contains(l, "mac os"):
		osName = "Mac"
	case strings.Contains(l, "linux"):
		osName = "Linux"
	}
	browser := "Browser"
	switch {
	case strings.Contains(l, "edg/") || strings.Contains(l, "edga/") || strings.Contains(l, "edgios/"):
		browser = "Edge"
	case strings.Contains(l, "opr/") || strings.Contains(l, "opera"):
		browser = "Opera"
	case strings.Contains(l, "firefox") || strings.Contains(l, "fxios"):
		browser = "Firefox"
	case strings.Contains(l, "chrome") || strings.Contains(l, "crios"):
		browser = "Chrome"
	case strings.Contains(l, "safari"):
		browser = "Safari"
	}
	return osName + " · " + browser
}

// logActivity records one action: a single INSERT, never an error for the caller.
func (h *Hub) logActivity(a actor, action, targetKind, targetID, targetTitle string, detail any) {
	d := "{}"
	if detail != nil {
		if b, err := json.Marshal(detail); err == nil {
			d = string(b)
		}
	}
	if _, err := h.db.Exec(
		`INSERT INTO activity_log(at,actor_kind,actor,actor_id,action,target_kind,target_id,target_title,detail_json)
		VALUES(?,?,?,?,?,?,?,?,?)`,
		now(), a.Kind, clipPlain(a.Name, 300), a.ID, action, targetKind, targetID,
		clipPlain(targetTitle, 300), d,
	); err != nil {
		slog.Warn("activity log", "action", action, "error", err)
	}
}

// pruneActivity drops rows past the retention; it runs at most once a day.
func (h *Hub) pruneActivity() error {
	nowUnix := time.Now().Unix()
	if nowUnix-h.lastActivityPrune.Load() < 24*3600 {
		return nil
	}
	cutoff := time.Now().UTC().AddDate(0, 0, -activityKeepDays).Format(time.RFC3339)
	if _, err := h.db.Exec("DELETE FROM activity_log WHERE at < ?", cutoff); err != nil {
		return err
	}
	h.lastActivityPrune.Store(nowUnix)
	return nil
}

// recordVersion logs a change of the hub's own version since the last start.
func (h *Hub) recordVersion() {
	v := h.Config.Version
	if v == "" {
		return
	}
	var old string
	h.db.QueryRow("SELECT value FROM settings WHERE key='activity.hub_version'").Scan(&old)
	if old == v {
		return
	}
	h.db.Exec(
		"INSERT INTO settings(key,value) VALUES('activity.hub_version',?) "+
			"ON CONFLICT(key) DO UPDATE SET value=excluded.value", v)
	if old != "" {
		h.logActivity(systemActor("deploy"), "hub_version", "hub", "", v, map[string]string{"from": old, "to": v})
	}
}

// ---- request logging -------------------------------------------------------------------------

// activityRec wraps the response writer to learn the status and the start of the reply.
type activityRec struct {
	http.ResponseWriter
	status int
	body   bytes.Buffer
}

func (a *activityRec) WriteHeader(code int) {
	if a.status == 0 {
		a.status = code
	}
	a.ResponseWriter.WriteHeader(code)
}

func (a *activityRec) Write(b []byte) (int, error) {
	if a.status == 0 {
		a.status = 200
	}
	if a.body.Len() < 8192 {
		a.body.Write(b[:min(len(b), 8192-a.body.Len())])
	}
	return a.ResponseWriter.Write(b)
}

func (a *activityRec) Flush() {
	if f, ok := a.ResponseWriter.(http.Flusher); ok {
		f.Flush()
	}
}

func (a *activityRec) Unwrap() http.ResponseWriter { return a.ResponseWriter }

// activityCall is what is known about a mutating request before its handler runs.
type activityCall struct {
	r      *http.Request
	parts  []string
	body   map[string]json.RawMessage // the JSON body, for routes whose action depends on it
	titles map[string]string          // titles of targets the handler may delete or rename
}

func mutating(method string) bool {
	return method == http.MethodPost || method == http.MethodPatch ||
		method == http.MethodPut || method == http.MethodDelete
}

// peeksBody lists the routes whose logged action depends on what the request body says.
func peeksBody(method string, p []string) bool {
	switch {
	case len(p) == 2 && p[0] == "sessions" && (p[1] == "bulk" || method == "PATCH"):
		return true
	case len(p) == 2 && (p[0] == "projects" || p[0] == "workstreams" || p[0] == "todos") &&
		method == "PATCH":
		return true
	case len(p) == 2 && p[0] == "settings" && method == "PUT":
		return true
	}
	return false
}

func titleQuery(kind string) string {
	switch kind {
	case "chat":
		return "SELECT title FROM sessions WHERE id=?"
	case "project":
		return "SELECT name FROM projects WHERE id=?"
	case "workstream":
		return "SELECT name FROM workstreams WHERE id=?"
	case "memory":
		return "SELECT title FROM memories WHERE id=?"
	case "todo":
		return "SELECT title FROM todos WHERE id=?"
	case "routine":
		return "SELECT title FROM routines WHERE id=?"
	}
	return ""
}

func (h *Hub) titleOf(kind, id string) string {
	q := titleQuery(kind)
	if q == "" || id == "" {
		return ""
	}
	var t string
	h.db.QueryRow(q, id).Scan(&t)
	return t
}

// routeTarget names the thing a PATCH or DELETE route acts on.
func routeTarget(method string, p []string) (kind, id string) {
	if len(p) != 2 || (method != "PATCH" && method != "DELETE") {
		return "", ""
	}
	switch p[0] {
	case "sessions":
		return "chat", p[1]
	case "projects":
		return "project", p[1]
	case "workstreams":
		return "workstream", p[1]
	case "memory":
		return "memory", p[1]
	case "todos":
		return "todo", p[1]
	case "routines":
		return "routine", p[1]
	}
	return "", ""
}

func (h *Hub) beginActivity(r *http.Request) *activityCall {
	parts := strings.Split(strings.TrimPrefix(r.URL.Path, "/api/"), "/")
	c := &activityCall{r: r, parts: parts, titles: map[string]string{}}
	if peeksBody(r.Method, parts) && r.Body != nil {
		raw, err := io.ReadAll(io.LimitReader(r.Body, 1<<20))
		rest := r.Body
		r.Body = struct {
			io.Reader
			io.Closer
		}{io.MultiReader(bytes.NewReader(raw), rest), rest}
		if err == nil && len(raw) < 1<<20 {
			json.Unmarshal(raw, &c.body)
		}
	}
	if kind, id := routeTarget(r.Method, parts); kind != "" {
		c.titles[id] = h.titleOf(kind, id)
	}
	if len(parts) == 2 && parts[0] == "sessions" && parts[1] == "bulk" {
		var ids []string
		json.Unmarshal(c.body["ids"], &ids)
		for _, id := range unique(ids) {
			c.titles[id] = h.titleOf("chat", id)
		}
	}
	return c
}

func bodyString(b map[string]json.RawMessage, key string) (string, bool) {
	raw, ok := b[key]
	if !ok {
		return "", false
	}
	var s string
	json.Unmarshal(raw, &s)
	return s, true
}

// replyField reads a string field from the start of a JSON reply.
func replyField(body []byte, keys ...string) string {
	var m map[string]json.RawMessage
	if json.Unmarshal(body, &m) != nil {
		return ""
	}
	for _, k := range keys {
		var s string
		if json.Unmarshal(m[k], &s) == nil && s != "" {
			return s
		}
		var n json.Number
		if json.Unmarshal(m[k], &n) == nil && n != "" {
			return n.String()
		}
	}
	return ""
}

// finishActivity logs the request when it succeeded and is one of the tracked actions.
func (h *Hub) finishActivity(c *activityCall, rec *activityRec) {
	if rec.status >= 300 {
		return
	}
	who := h.userActor(c.r)
	p, method := c.parts, c.r.Method
	log := func(action, kind, id, title string, detail any) {
		h.logActivity(who, action, kind, id, title, detail)
	}
	reply := rec.body.Bytes()
	switch {
	case len(p) == 1 && p[0] == "sessions" && method == "POST":
		log("create", "chat", replyField(reply, "id"), replyField(reply, "title"), nil)
	case len(p) == 2 && p[0] == "sessions" && p[1] == "bulk":
		action, _ := bodyString(c.body, "action")
		var ids []string
		json.Unmarshal(c.body["ids"], &ids)
		failed := map[string]bool{}
		var res struct {
			Failed []struct {
				ID string `json:"id"`
			} `json:"failed"`
		}
		json.Unmarshal(reply, &res)
		for _, f := range res.Failed {
			failed[f.ID] = true
		}
		ids = unique(ids)
		for _, id := range ids {
			if !failed[id] {
				log(action, "chat", id, c.titles[id], map[string]any{"bulk": action, "count": len(ids)})
			}
		}
	case len(p) == 2 && p[0] == "sessions" && method == "PATCH":
		title := c.titles[p[1]]
		did := false
		if v, ok := c.body["archived"]; ok {
			var a bool
			json.Unmarshal(v, &a)
			log(map[bool]string{true: "archive", false: "unarchive"}[a], "chat", p[1], title, nil)
			did = true
		}
		if v, ok := bodyString(c.body, "title"); ok {
			log("rename", "chat", p[1], v, map[string]string{"from": title, "to": v})
			did = true
		}
		if v, ok := bodyString(c.body, "model"); ok {
			log("switch_model", "chat", p[1], title, map[string]string{"model": v})
			did = true
		}
		if v, ok := bodyString(c.body, "agent"); ok {
			log("switch_agent", "chat", p[1], title, map[string]string{"agent": v})
			did = true
		}
		if !did {
			keys := []string{}
			for k := range c.body {
				keys = append(keys, k)
			}
			log("update", "chat", p[1], title, map[string]any{"fields": keys})
		}
	case len(p) == 2 && p[0] == "sessions" && method == "DELETE":
		action := "delete"
		if c.r.URL.Query().Get("incinerate") == "1" {
			action = "incinerate"
		}
		log(action, "chat", p[1], c.titles[p[1]], nil)
	case len(p) == 3 && p[0] == "sessions" && p[2] == "handoff":
		log("handoff", "chat", p[1], h.titleOf("chat", p[1]), nil)
	case len(p) == 3 && p[0] == "deleted" && p[2] == "restore":
		// logged by the restore handler, which knows the title
	case len(p) == 1 && p[0] == "projects" && method == "POST":
		log("create", "project", replyField(reply, "id"), replyField(reply, "name"), nil)
	case len(p) == 2 && p[0] == "projects" && method == "PATCH":
		name, renamed := bodyString(c.body, "name")
		old := c.titles[p[1]]
		if renamed && name != old {
			log("rename", "project", p[1], name, map[string]string{"from": old, "to": name})
		} else {
			log("update", "project", p[1], old, nil)
		}
	case len(p) == 2 && p[0] == "projects" && method == "DELETE":
		log("delete", "project", p[1], c.titles[p[1]], nil)
	case len(p) == 3 && p[0] == "projects" && p[2] == "workstreams" && method == "POST":
		log("create", "workstream", replyField(reply, "id"), replyField(reply, "name"), nil)
	case len(p) == 2 && p[0] == "workstreams" && method == "PATCH":
		name, renamed := bodyString(c.body, "name")
		old := c.titles[p[1]]
		if renamed && name != old {
			log("rename", "workstream", p[1], name, map[string]string{"from": old, "to": name})
		} else {
			log("update", "workstream", p[1], old, nil)
		}
	case len(p) == 2 && p[0] == "workstreams" && method == "DELETE":
		log("delete", "workstream", p[1], c.titles[p[1]], nil)
	case len(p) == 3 && p[0] == "workstreams" && p[2] == "merge":
		log("merge", "workstream", p[1], h.titleOf("workstream", p[1]), nil)
	case len(p) == 3 && p[0] == "projects" && p[2] == "memory" && method == "POST":
		log("remember", "memory", replyField(reply, "id"), replyField(reply, "title"), nil)
	case len(p) == 2 && p[0] == "memory" && method == "PATCH":
		log("update_memory", "memory", p[1], c.titles[p[1]], nil)
	case len(p) == 2 && p[0] == "memory" && method == "DELETE":
		log("forget_memory", "memory", p[1], c.titles[p[1]], nil)
	case len(p) == 3 && p[0] == "projects" && p[2] == "todos" && method == "POST":
		log("todo_add", "todo", replyField(reply, "id"), replyField(reply, "title"), nil)
	case len(p) == 2 && p[0] == "todos" && method == "PATCH":
		action := "todo_update"
		if s, ok := bodyString(c.body, "status"); ok && s == "done" {
			action = "todo_complete"
		}
		log(action, "todo", p[1], c.titles[p[1]], nil)
	case len(p) == 2 && p[0] == "todos" && method == "DELETE":
		log("todo_delete", "todo", p[1], c.titles[p[1]], nil)
	case len(p) == 3 && p[0] == "projects" && p[2] == "routines" && method == "POST":
		log("routine_add", "routine", replyField(reply, "id"), replyField(reply, "title"), nil)
	case len(p) == 2 && p[0] == "routines" && method == "PATCH":
		log("routine_update", "routine", p[1], c.titles[p[1]], nil)
	case len(p) == 2 && p[0] == "routines" && method == "DELETE":
		log("routine_delete", "routine", p[1], c.titles[p[1]], nil)
	case len(p) == 3 && p[0] == "routines" && p[2] == "run":
		log("routine_run", "routine", p[1], h.titleOf("routine", p[1]), nil)
	case len(p) == 1 && p[0] == "tools" && method == "POST":
		name := replyField(reply, "name")
		log("tool_save", "tool", name, name, nil)
	case len(p) == 2 && p[0] == "tools" && method == "PATCH":
		log("tool_save", "tool", p[1], p[1], nil)
	case len(p) == 2 && p[0] == "tools" && method == "DELETE":
		log("tool_delete", "tool", p[1], p[1], nil)
	case len(p) == 2 && p[0] == "settings" && (method == "PUT" || method == "DELETE"):
		keys := []string{}
		for k := range c.body {
			keys = append(keys, k)
		}
		log("settings_change", "settings", p[1], p[1], map[string]any{"reset": method == "DELETE", "fields": keys})
	}
}

// ---- agent tool calls ------------------------------------------------------------------------

var agentActions = map[string][2]string{
	"remember":      {"remember", "memory"},
	"update_memory": {"update_memory", "memory"},
	"forget_memory": {"forget_memory", "memory"},
	"share_note":    {"share_note", "note"},
	"add_todo":      {"todo_add", "todo"},
	"complete_todo": {"todo_complete", "todo"},
	"add_routine":   {"routine_add", "routine"},
	"save_tool":     {"tool_save", "tool"},
	"handoff":       {"handoff", "chat"},
	"split":         {"split", "chat"},
}

// logAgentCall records a successful state-changing tool call made by a chat's agent.
func (h *Hub) logAgentCall(s Session, method string, raw json.RawMessage) {
	spec, ok := agentActions[method]
	if !ok {
		return
	}
	var args map[string]any
	json.Unmarshal(raw, &args)
	str := func(keys ...string) string {
		for _, k := range keys {
			if v, ok := args[k]; ok {
				switch t := v.(type) {
				case string:
					if t != "" {
						return t
					}
				case float64:
					return strconv.FormatFloat(t, 'f', -1, 64)
				}
			}
		}
		return ""
	}
	title := str("title", "name", "text")
	id := str("id", "name")
	h.logActivity(agentActor(s), spec[0], spec[1], id, title, map[string]any{"method": method})
}

// ---- API -------------------------------------------------------------------------------------

func (h *Hub) activityAPI(w http.ResponseWriter, r *http.Request) bool {
	p := strings.TrimPrefix(r.URL.Path, "/api/")
	switch {
	case p == "activity" && r.Method == http.MethodGet:
		out, err := h.activityList(r.URL.Query())
		if err != nil {
			fail(w, 500, err)
		} else {
			respond(w, 200, out)
		}
	case p == "deleted" && r.Method == http.MethodGet:
		out, err := h.deletedChats()
		if err != nil {
			fail(w, 500, err)
		} else {
			respond(w, 200, map[string]any{"chats": out, "keep_days": deletedKeepDays})
		}
	case strings.HasPrefix(p, "deleted/") && strings.HasSuffix(p, "/restore") && r.Method == http.MethodPost:
		id, _ := url.PathUnescape(strings.TrimSuffix(strings.TrimPrefix(p, "deleted/"), "/restore"))
		s, err := h.restoreChat(id)
		if err != nil {
			code := 500
			if err == sql.ErrNoRows {
				code = 404
			}
			fail(w, code, err)
			return true
		}
		h.logActivity(h.userActor(r), "restore", "chat", s.ID, s.Title, nil)
		respond(w, 200, s)
	default:
		return false
	}
	return true
}

func (h *Hub) activityList(q url.Values) (map[string]any, error) {
	limit := 100
	if n, err := strconv.Atoi(q.Get("limit")); err == nil && n > 0 {
		limit = min(n, 500)
	}
	where, args := []string{"1=1"}, []any{}
	if b, err := strconv.ParseInt(q.Get("before"), 10, 64); err == nil && b > 0 {
		where, args = append(where, "id<?"), append(args, b)
	}
	if k := q.Get("kind"); k != "" {
		where, args = append(where, "actor_kind=?"), append(args, k)
	}
	if a := q.Get("action"); a != "" {
		where, args = append(where, "action=?"), append(args, a)
	}
	if t := strings.TrimSpace(q.Get("q")); t != "" {
		like := "%" + strings.NewReplacer(`\`, `\\`, "%", `\%`, "_", `\_`).Replace(t) + "%"
		where = append(where, `(actor LIKE ? ESCAPE '\' OR action LIKE ? ESCAPE '\' OR target_title LIKE ? ESCAPE '\' OR target_id LIKE ? ESCAPE '\')`)
		args = append(args, like, like, like, like)
	}
	args = append(args, limit+1)
	rows, err := h.records(
		`SELECT id,at,actor_kind,actor,actor_id,action,target_kind,target_id,target_title,detail_json
		FROM activity_log WHERE `+strings.Join(where, " AND ")+` ORDER BY id DESC LIMIT ?`, args...)
	if err != nil {
		return nil, err
	}
	more := len(rows) > limit
	if more {
		rows = rows[:limit]
	}
	for _, r := range rows {
		r["detail"] = json.RawMessage(r["detail_json"].(string))
		delete(r, "detail_json")
	}
	return map[string]any{"entries": rows, "more": more}, nil
}

// ---- recently deleted ------------------------------------------------------------------------

func (h *Hub) deletedChats() ([]map[string]any, error) {
	cutoff := time.Now().UTC().AddDate(0, 0, -deletedKeepDays).Format(time.RFC3339)
	rows, err := h.records(
		`SELECT a.session_id,a.project_id,a.title,a.deleted_at,a.event_count,
		COALESCE(p.name,'') AS project,
		COALESCE(json_extract(a.analysis,'$.one_line'),'') AS one_line,
		COALESCE((SELECT l.one_line FROM chat_log l WHERE l.session_id=a.session_id),'') AS log_line
		FROM session_archive a LEFT JOIN projects p ON p.id=a.project_id
		WHERE a.deleted_at>=? ORDER BY a.deleted_at DESC`, cutoff)
	if err != nil {
		return nil, err
	}
	for _, r := range rows {
		if r["one_line"] == "" {
			r["one_line"] = r["log_line"]
		}
		delete(r, "log_line")
		var by, kind string
		h.db.QueryRow(
			`SELECT actor_kind,actor FROM activity_log
			WHERE target_kind='chat' AND target_id=? AND action='delete' ORDER BY id DESC LIMIT 1`,
			r["session_id"]).Scan(&kind, &by)
		r["deleted_by"], r["deleted_by_kind"] = by, kind
	}
	return rows, nil
}

// restoreChat brings a deleted chat back from its archive, asleep, with its transcript.
func (h *Hub) restoreChat(id string) (Session, error) {
	var raw string
	var blob []byte
	var deletedAt string
	if err := h.db.QueryRow(
		"SELECT session,events,deleted_at FROM session_archive WHERE session_id=?", id,
	).Scan(&raw, &blob, &deletedAt); err != nil {
		return Session{}, err
	}
	if t, err := time.Parse(time.RFC3339, deletedAt); err == nil &&
		time.Since(t) > deletedKeepDays*24*time.Hour {
		return Session{}, sql.ErrNoRows
	}
	var s Session
	if err := json.Unmarshal([]byte(raw), &s); err != nil {
		return Session{}, err
	}
	var events []json.RawMessage
	if len(blob) > 0 {
		zr, err := gzip.NewReader(bytes.NewReader(blob))
		if err != nil {
			return Session{}, err
		}
		err = json.NewDecoder(zr).Decode(&events)
		zr.Close()
		if err != nil {
			return Session{}, err
		}
	}
	if h.db.QueryRow("SELECT 1 FROM sessions WHERE id=?", id).Scan(new(int)) == nil {
		return Session{}, fmt.Errorf("chat already exists")
	}
	if _, err := h.project(s.ProjectID); err != nil {
		return Session{}, fmt.Errorf("its project is gone")
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	tx, err := h.db.Begin()
	if err != nil {
		return Session{}, err
	}
	defer tx.Rollback()
	// Keep the real CLI session only when the node has not yet been told to delete it.
	cli := s.CLISessionID
	if cli != "" {
		var pending int
		tx.QueryRow(
			`SELECT COUNT(*) FROM node_cleanup WHERE method='history.delete'
			AND json_extract(params,'$.session_id')=?`, cli).Scan(&pending)
		if pending == 0 {
			cli = ""
		} else if _, err = tx.Exec(
			`DELETE FROM node_cleanup WHERE method='history.delete'
			AND json_extract(params,'$.session_id')=?`, cli); err != nil {
			return Session{}, err
		} else if _, err = tx.Exec(
			"DELETE FROM deleted_cli_sessions WHERE project_id=? AND cli_session_id=?",
			s.ProjectID, cli); err != nil {
			return Session{}, err
		}
	}
	if _, err = tx.Exec(
		"INSERT INTO sessions("+sessionInsertCols+") VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
		s.ID, s.ProjectID, s.NodeID, s.Agent, s.Cwd, s.Title, cli, "sleeping", s.Archived,
		s.Model, s.PermissionMode, s.SystemAppend,
	); err != nil {
		return Session{}, err
	}
	tickets := string(s.TicketKeys)
	if tickets == "" || tickets == "null" {
		tickets = "[]"
	}
	if _, err = tx.Exec(
		`UPDATE sessions SET created_at=?,updated_at=?,summary=?,ticket_keys=?,source=?,
		title_locked=?,classification_locked=?,role_id=?,memory_off=?,auto_approve=?,parent_id=?,spawn=?,
		tokens_total=?,context_tokens=?,
		workstream_id=COALESCE((SELECT id FROM workstreams WHERE id=?),'')
		WHERE id=?`,
		s.CreatedAt, now(), s.Summary, tickets, s.Source, s.TitleLocked, s.ClassificationLocked,
		s.RoleID, s.MemoryOff, s.AutoApprove, s.ParentID, s.Spawn, s.TokensTotal, s.ContextTokens,
		s.WorkstreamID, s.ID,
	); err != nil {
		return Session{}, err
	}
	for i, ev := range events {
		if _, err = tx.Exec(
			`INSERT INTO session_events(session_id,seq,json,metric_agent) VALUES(?,?,?,?)`,
			id, i+1, string(ev), s.Agent); err != nil {
			return Session{}, err
		}
	}
	if _, err = tx.Exec("DELETE FROM session_archive WHERE session_id=?", id); err != nil {
		return Session{}, err
	}
	if _, err = tx.Exec("DELETE FROM chat_log WHERE session_id=?", id); err != nil {
		return Session{}, err
	}
	if err = tx.Commit(); err != nil {
		return Session{}, err
	}
	h.scheduleMetadata(metadataKey{false, id}) // tells the browsers about the chat
	out, err := h.session(id)
	if err == nil {
		go h.writeKnowledge(s.ProjectID)
	}
	return out, err
}

// logBrowserCommand records the commands a person sends over the browser socket that change
// what a chat may do: stopping it and answering a permission prompt.
func (h *Hub) logBrowserCommand(who actor, m proto.Message) {
	var action string
	var detail any
	switch m.Type {
	case "session.stop":
		action = "stop"
	case "session.permission":
		action = "approve"
		if m.Behavior == "deny" {
			action = "deny"
		}
	default:
		return
	}
	var title string
	h.db.QueryRow("SELECT title FROM sessions WHERE id=?", m.SessionID).Scan(&title)
	h.logActivity(who, action, "chat", m.SessionID, title, detail)
}

package hub

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"path/filepath"
	"regexp"
	"strings"
	"time"
	"unicode"

	"github.com/example/switchboard/internal/proto"
)

type Workstream struct {
	ID              string   `json:"id"`
	ProjectID       string   `json:"project_id"`
	Name            string   `json:"name"`
	Slug            string   `json:"slug"`
	Aliases         []string `json:"aliases"`
	Color           string   `json:"color"`
	Description     string   `json:"description"`
	MatchPaths      []string `json:"match_paths"`
	Keywords        []string `json:"keywords"`
	DigestMD        string   `json:"digest_md"`
	DigestUpdatedAt string   `json:"digest_updated_at"`
	Sort            int      `json:"sort"`
	SessionCount    int      `json:"session_count"`
	LiveCount       int      `json:"live_count"`
}

func slug(s string) string {
	var b strings.Builder
	dash := false
	for _, r := range strings.ToLower(s) {
		if unicode.IsLetter(r) || unicode.IsDigit(r) {
			b.WriteRune(r)
			dash = false
		} else if b.Len() > 0 && !dash {
			b.WriteByte('-')
			dash = true
		}
	}
	v := strings.Trim(b.String(), "-")
	if v == "" {
		v = "untitled"
	}
	return v
}
func (h *Hub) workstreams(project string) ([]Workstream, error) {
	rows, err := h.db.Query(
		`SELECT w.id,w.project_id,w.name,w.slug,w.color,w.description,w.match_paths,w.keywords,
  w.digest_md,w.digest_updated_at,w.sort,w.aliases,
  (SELECT count(*) FROM sessions s WHERE s.workstream_id=w.id),
  (SELECT count(*) FROM sessions s
    WHERE s.workstream_id=w.id AND s.status IN ('running','starting','tui'))
FROM workstreams w
WHERE (?='' OR project_id=?)
ORDER BY sort,name`,
		project,
		project,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Workstream{}
	for rows.Next() {
		var w Workstream
		var paths, keys, aliases string
		if err = rows.Scan(
			&w.ID,
			&w.ProjectID,
			&w.Name,
			&w.Slug,
			&w.Color,
			&w.Description,
			&paths,
			&keys,
			&w.DigestMD,
			&w.DigestUpdatedAt,
			&w.Sort,
			&aliases,
			&w.SessionCount,
			&w.LiveCount,
		); err != nil {
			return nil, err
		}
		json.Unmarshal([]byte(aliases), &w.Aliases)
		json.Unmarshal([]byte(paths), &w.MatchPaths)
		json.Unmarshal([]byte(keys), &w.Keywords)
		out = append(out, w)
	}
	return out, rows.Err()
}
func (h *Hub) saveWorkstream(w Workstream) (Workstream, error) {
	if _, err := h.project(w.ProjectID); err != nil {
		return w, err
	}
	w.Name = strings.TrimSpace(w.Name)
	if len(w.Name) > 120 {
		return w, fmt.Errorf("name exceeds 120 bytes")
	}
	if w.Name == "" {
		return w, fmt.Errorf("name required")
	}
	if w.ID == "" {
		w.ID = newID()
	}
	w.Slug = slug(w.Name)
	if w.Slug == "unsorted" {
		return w, fmt.Errorf("Unsorted is reserved")
	}
	if w.Aliases == nil {
		w.Aliases = []string{}
	}
	if w.Color == "" {
		w.Color = h.workstreamColor(w.ProjectID, w.Name)
	}
	if w.MatchPaths == nil {
		w.MatchPaths = []string{}
	}
	var expandErr error
	w.MatchPaths, expandErr = h.siblingPaths(w.ProjectID, w.MatchPaths)
	if expandErr != nil {
		return w, expandErr
	}
	if w.Keywords == nil {
		w.Keywords = []string{}
	}
	_, err := h.db.Exec(
		`INSERT INTO workstreams(id,project_id,name,slug,color,description,match_paths,keywords,`+
			`sort,aliases,manual) VALUES(?,?,?,?,?,?,?,?,?,?,1) ON CONFLICT(id) DO UPDATE SET `+
			`name=excluded.name,slug=excluded.slug,color=excluded.color,`+
			`description=excluded.description,match_paths=excluded.match_paths,`+
			`keywords=excluded.keywords,sort=excluded.sort,aliases=excluded.aliases,manual=1`,
		w.ID,
		w.ProjectID,
		w.Name,
		w.Slug,
		w.Color,
		w.Description,
		string(proto.Raw(w.MatchPaths)),
		string(proto.Raw(w.Keywords)),
		w.Sort,
		string(proto.Raw(unique(w.Aliases))),
	)
	return w, err
}
func (h *Hub) ensureWorkstream(project, name, path string) (string, error) {
	name = strings.TrimSpace(name)
	if len(name) > 120 {
		return "", fmt.Errorf("workstream name exceeds 120 bytes")
	}
	if name == "" || strings.EqualFold(name, "unsorted") {
		return "", nil
	}
	id, err := h.matchingWorkstream(project, name)
	if err != nil {
		return "", err
	}
	if id == "" {
		_, err = h.db.Exec(
			`INSERT INTO workstreams(id,project_id,name,slug,color)
			VALUES(?,?,?,?,?)
			ON CONFLICT(project_id,slug) DO NOTHING`,
			newID(),
			project,
			name,
			slug(name),
			h.workstreamColor(project, name),
		)
		if err != nil {
			return "", err
		}
		if err = h.db.QueryRow(
			"SELECT id FROM workstreams WHERE project_id=? AND slug=?",
			project,
			slug(name),
		).Scan(&id); err != nil {
			return "", err
		}
	}
	if path != "" {
		_, err = h.db.Exec(
			`UPDATE workstreams
			SET match_paths=json_insert(match_paths,'$[#]',?)
			WHERE id=?
			AND NOT EXISTS(SELECT 1 FROM json_each(workstreams.match_paths) WHERE value=?)`,
			path,
			id,
			path,
		)
	}
	if err == nil {
		err = h.backfillSiblingPaths(project)
	}
	return id, err
}

func validTicket(k string) bool { return k != "" && ticketPattern.FindString(k) == k }

var ticketPattern = regexp.MustCompile(`\b[A-Z][A-Z0-9]+-\d+\b`)

func ticketsIn(s string) []string { return unique(ticketPattern.FindAllString(s, -1)) }
func unique(a []string) []string {
	out := []string{}
	seen := map[string]bool{}
	for _, s := range a {
		if !seen[s] {
			out = append(out, s)
			seen[s] = true
		}
	}
	return out
}
func pathUnder(path, root string) bool {
	rel, err := filepath.Rel(root, path)
	return err == nil && rel != ".." && !strings.HasPrefix(rel, "../")
}
func repoName(cwd string, roots []string) (string, string) {
	for _, root := range roots {
		if !pathUnder(cwd, root) {
			continue
		}
		rel, _ := filepath.Rel(root, cwd)
		part := strings.Split(rel, string(filepath.Separator))[0]
		if part == ".worktrees" || strings.Contains(rel, "/.worktrees/") {
			return "", ""
		}
		if part == "." {
			return "", ""
		}
		base := part
		for _, suffix := range []string{"-service", "-svc", "-ui", "-api", "-e2e"} {
			base = strings.TrimSuffix(base, suffix)
		}
		words := strings.Fields(strings.ReplaceAll(strings.ReplaceAll(base, "-", " "), "_", " "))
		for i, w := range words {
			r := []rune(w)
			if len(r) > 0 {
				r[0] = unicode.ToUpper(r[0])
				words[i] = string(r)
			}
		}
		return strings.Join(words, " "), filepath.Join(root, part)
	}
	return "", ""
}

func matchesPath(pattern, cwd string) bool {
	if pathUnder(cwd, pattern) {
		return true
	}
	var recursive *regexp.Regexp
	if strings.Contains(pattern, "**") {
		expression := regexp.QuoteMeta(filepath.ToSlash(pattern))
		expression = strings.ReplaceAll(expression, `\*\*`, ".*")
		expression = strings.ReplaceAll(expression, `\*`, "[^/]*")
		expression = strings.ReplaceAll(expression, `\?`, "[^/]")
		recursive, _ = regexp.Compile("^" + expression + "$")
	}
	for path := filepath.Clean(cwd); ; path = filepath.Dir(path) {
		if match, _ := filepath.Match(pattern, path); match {
			return true
		}
		if recursive != nil && recursive.MatchString(filepath.ToSlash(path)) {
			return true
		}
		if filepath.Dir(path) == path {
			break
		}
	}
	return false
}

func (h *Hub) classify(
	p Project,
	id string,
	tickets []string,
	cwd, text string,
	seed bool,
) (string, []string, error) {
	ws, err := h.workstreams(p.ID)
	if err != nil {
		return "", nil, err
	}
	if id != "" {
		found := false
		for _, w := range ws {
			if w.ID == id {
				found = true
			}
		}
		if !found {
			return "", nil, fmt.Errorf("workstream outside project")
		}
	}
	for _, t := range tickets {
		if !validTicket(t) {
			return "", nil, fmt.Errorf("invalid ticket key")
		}
	}
	if tickets == nil {
		tickets = ticketsIn(text)
	}
	tickets = unique(tickets)
	if id == "" {
		for _, w := range ws {
			match := false
			for _, path := range w.MatchPaths {
				if !filepath.IsAbs(path) {
					path = filepath.Join(p.DefaultCwd, path)
				}
				if matchesPath(path, cwd) {
					match = true
				}
			}
			for _, k := range w.Keywords {
				if k != "" && strings.Contains(strings.ToLower(cwd+" "+text), strings.ToLower(k)) {
					match = true
				}
			}
			if match {
				id = w.ID
				break
			}
		}
	}
	if id == "" {
		id = h.workstreamFromText(p.ID, ws, tickets, text)
	}
	if id == "" && seed {
		var roots []string
		json.Unmarshal(p.ImportRoots, &roots)
		name, path := repoName(cwd, roots)
		id, err = h.ensureWorkstream(p.ID, name, path)
	}
	return id, tickets, err
}
func (h *Hub) sessionList(project, where string, args ...any) ([]Session, error) {
	args = append([]any{project}, args...)
	rows, err := h.db.Query(
		"SELECT "+sessionCols+" FROM sessions WHERE project_id=? AND delete_pending=0 "+where+
			" ORDER BY updated_at DESC",
		args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Session{}
	for rows.Next() {
		s, e := scanSession(rows)
		if e != nil {
			return nil, e
		}
		out = append(out, s)
	}
	return out, rows.Err()
}

func (h *Hub) records(query string, args ...any) ([]map[string]any, error) {
	rows, err := h.db.Query(query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	cols, err := rows.Columns()
	if err != nil {
		return nil, err
	}
	out := []map[string]any{}
	for rows.Next() {
		v := make([]any, len(cols))
		ptr := make([]any, len(cols))
		for i := range v {
			ptr[i] = &v[i]
		}
		if err = rows.Scan(ptr...); err != nil {
			return nil, err
		}
		m := map[string]any{}
		for i, k := range cols {
			if b, ok := v[i].([]byte); ok {
				v[i] = string(b)
			}
			m[k] = v[i]
		}
		out = append(out, m)
	}
	return out, rows.Err()
}
func (h *Hub) knowledge(project string) (any, error) {
	if _, err := h.project(project); err != nil {
		return nil, err
	}
	ws, err := h.workstreams(project)
	if err != nil {
		return nil, err
	}
	tickets, err := h.records("SELECT * FROM tickets WHERE project_id=? ORDER BY key", project)
	if err != nil {
		return nil, err
	}
	sessions, err := h.sessionList(project, "")
	if err != nil {
		return nil, err
	}
	unsorted := 0
	for _, s := range sessions {
		if s.WorkstreamID == "" {
			unsorted++
		}
	}
	for _, t := range tickets {
		ids := []string{}
		for _, s := range sessions {
			var keys []string
			json.Unmarshal(s.TicketKeys, &keys)
			for _, k := range keys {
				if k == t["key"] {
					ids = append(ids, s.ID)
					break
				}
			}
		}
		t["session_ids"] = ids
	}
	return map[string]any{"workstreams": ws, "tickets": tickets, "unsorted_count": unsorted}, nil
}
func (h *Hub) patchSession(id string, body map[string]json.RawMessage) (Session, error) {
	s, restart, err := h.patchSessionRow(id, body)
	if err != nil {
		return s, err
	}
	if restart {
		// The idle agent process keeps the old model or agent until it's stopped; the next message
		// starts the new one. Outside the hub lock: a node call takes it.
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		h.command(ctx, proto.Message{Type: "session.stop", SessionID: id})
		cancel()
	}
	if err = h.writeKnowledge(s.ProjectID); err != nil {
		return s, err
	}
	h.deferDigest(s.ProjectID)
	return s, nil
}

// patchSessionRow applies the change and says whether the chat's idle agent must restart for it.
func (h *Hub) patchSessionRow(
	id string,
	body map[string]json.RawMessage,
) (s Session, restart bool, err error) {
	h.mu.Lock()
	defer h.mu.Unlock()
	defer h.trackMetadata(metadataKey{id: id})()

	s, err = h.session(id)
	if err != nil {
		return s, false, err
	}
	oldRole := s.RoleID
	if raw, ok := body["role_id"]; ok {
		if err = json.Unmarshal(raw, &s.RoleID); err != nil {
			return s, false, err
		}
	}
	if err = h.validateRole(s.ProjectID, s.RoleID); err != nil {
		return s, false, err
	}
	if raw, ok := body["memory_off"]; ok {
		if err = json.Unmarshal(raw, &s.MemoryOff); err != nil {
			return s, false, err
		}
	}
	if raw, ok := body["auto_approve"]; ok {
		if err = json.Unmarshal(raw, &s.AutoApprove); err != nil {
			return s, false, err
		}
	}
	switchTo := ""
	if raw, ok := body["agent"]; ok {
		if err = json.Unmarshal(raw, &switchTo); err != nil {
			return s, false, err
		}
		if switchTo = strings.TrimSpace(switchTo); switchTo == s.Agent {
			switchTo = ""
		}
		if switchTo != "" && (s.Status == "running" || s.Status == "starting") {
			return s, false, fmt.Errorf(
				"wait for the current turn to finish (or stop it) before switching agents",
			)
		}
		if switchTo != "" && !h.nodeHasAgent(s.NodeID, switchTo) {
			return s, false, fmt.Errorf(
				"agent %q is not installed on this chat's machine",
				switchTo,
			)
		}
	}
	modelChanged := false
	if raw, ok := body["model"]; ok {
		var model string
		if err = json.Unmarshal(raw, &model); err != nil {
			return s, false, err
		}
		modelChanged = model != s.Model
		s.Model = strings.TrimSpace(model)
	}
	titleLock, classLock := s.TitleLocked, s.ClassificationLocked
	if raw, ok := body["title"]; ok {
		if err = json.Unmarshal(raw, &s.Title); err != nil {
			return s, false, err
		}
		titleLock = true
	}
	if raw, ok := body["archived"]; ok {
		if err = json.Unmarshal(raw, &s.Archived); err != nil {
			return s, false, err
		}
	}
	if raw, ok := body["starred"]; ok {
		if err = json.Unmarshal(raw, &s.Starred); err != nil {
			return s, false, err
		}
	}
	if raw, ok := body["workstream_id"]; ok {
		if err = json.Unmarshal(raw, &s.WorkstreamID); err != nil {
			return s, false, err
		}
		classLock = true
	}
	var keys []string
	json.Unmarshal(s.TicketKeys, &keys)
	if raw, ok := body["ticket_keys"]; ok {
		if err = json.Unmarshal(raw, &keys); err != nil {
			return s, false, err
		}
		classLock = true
	}
	p, err := h.project(s.ProjectID)
	if err != nil {
		return s, false, err
	}
	if s.WorkstreamID != "" {
		_, _, err = h.classify(p, s.WorkstreamID, keys, s.Cwd, "", false)
		if err != nil {
			return s, false, err
		}
	}
	for _, k := range keys {
		if !validTicket(k) {
			return s, false, fmt.Errorf("invalid ticket key")
		}
	}
	tx, err := h.db.Begin()
	if err != nil {
		return s, false, err
	}
	defer tx.Rollback()
	_, err = tx.Exec(
		"UPDATE sessions SET title=?,archived=?,starred=?,workstream_id=?,ticket_keys=?,title_locked=?,"+
			"classification_locked=?,role_id=?,memory_off=?,model=?,auto_approve=? WHERE id=?",
		s.Title,
		s.Archived,
		s.Starred,
		s.WorkstreamID,
		string(proto.Raw(unique(keys))),
		titleLock,
		classLock,
		s.RoleID,
		s.MemoryOff,
		s.Model,
		s.AutoApprove,
		id,
	)
	if err == nil && s.RoleID != oldRole {
		err = logRole(tx, id, s.RoleID, "change")
	}
	_, moved := body["workstream_id"]
	_, reticketed := body["ticket_keys"]
	if moved || reticketed {
		for _, key := range unique(keys) {
			if err != nil {
				break
			}
			_, err = tx.Exec(
				`INSERT INTO tickets(project_id,key,workstream_id,updated_at)
				VALUES(?,?,?,?)
				ON CONFLICT(project_id,key) DO UPDATE
				SET workstream_id=excluded.workstream_id,updated_at=excluded.updated_at`,
				s.ProjectID,
				key,
				s.WorkstreamID,
				now(),
			)
		}
	}
	if err != nil {
		return s, false, err
	}
	if err = tx.Commit(); err != nil {
		return s, false, err
	}
	if switchTo != "" {
		if err = h.switchAgent(s, switchTo, body["model"] != nil); err != nil {
			return s, false, err
		}
	}
	restart = (modelChanged || switchTo != "") && s.Status == "idle"
	s, err = h.session(id)
	return s, restart, err
}

// deleteSession removes a chat and every chat started from it (handoffs, split tasks), children
// first so their reports still reach a live parent. A normal delete analyzes it one last time and
// archives it so it keeps feeding memory; incinerate (for test chats) skips
// both and also forgets what the chat added (see forgetSession).
func (h *Hub) deleteSession(ctx context.Context, id string, incinerate bool) error {
	return h.deleteTree(ctx, id, incinerate, map[string]bool{})
}

func (h *Hub) deleteTree(
	ctx context.Context,
	id string,
	incinerate bool,
	seen map[string]bool,
) error {
	if seen[id] {
		return nil
	}
	seen[id] = true
	kids, err := h.records(
		"SELECT id FROM sessions WHERE parent_id=? AND id<>? AND delete_pending=0 ORDER BY created_at,rowid",
		id,
		id,
	)
	if err != nil {
		return err
	}
	for _, k := range kids {
		if err = h.deleteTree(ctx, k["id"].(string), incinerate, seen); err != nil {
			return err
		}
	}
	return h.deleteOne(ctx, id, incinerate)
}

func (h *Hub) deleteOne(ctx context.Context, id string, incinerate bool) error {
	s, err := h.session(id)
	if err != nil {
		return err
	}
	h.cancelPending(id) // a chat still waiting for its words or routing stops waiting
	if s.Status == "running" || s.Status == "idle" || s.Status == "starting" {
		h.mu.Lock()
		online := h.nodes[s.NodeID] != nil
		h.mu.Unlock()
		if online {
			if _, err = h.call(
				ctx,
				s.NodeID,
				proto.Message{Type: "session.stop", SessionID: id},
			); err != nil {
				return err
			}
		}
	}
	terms, err := h.records("SELECT term_id FROM terminal_profiles WHERE session_id=?", id)
	if err != nil {
		return err
	}
	for _, t := range terms {
		if err = h.deleteTerminal(ctx, t["term_id"].(string)); err != nil {
			return err
		}
	}
	if incinerate {
		return h.incinerate(s)
	}
	if h.needsFinalAnalysis(s) {
		h.mu.Lock()
		_, err = h.db.Exec("UPDATE sessions SET delete_pending=1 WHERE id=?", id)
		if err == nil {
			h.broadcast(deletedMsg(s))
		}
		h.mu.Unlock()
		if err != nil {
			return err
		}
		if _, e := h.queueAnalysis(id); e != nil {
			return h.finalizeDelete(s)
		}
		return nil
	}
	return h.finalizeDelete(s)
}

func (h *Hub) finalizeDelete(s Session) error { return h.removeSession(s, false) }

func (h *Hub) incinerate(s Session) error { return h.removeSession(s, true) }

func (h *Hub) removeSession(s Session, incinerate bool) error {
	id := s.ID
	logChat := h.settings().Chats.ChatLog
	var facts chatLogFacts
	if logChat {
		facts = h.chatLogFacts(id) // transcript reads happen before the hub lock
	}
	// A deleted chat can be restored for a week, so its CLI transcript on the node stays that
	// long; an incinerated chat is gone by design and its transcript goes right away.
	cleanupAt := ""
	if !incinerate {
		cleanupAt = time.Now().Add(deletedKeepDays * 24 * time.Hour).UTC().Format(time.RFC3339)
	}
	h.mu.Lock()
	tx, err := h.db.Begin()
	if err != nil {
		h.mu.Unlock()
		return err
	}
	if s.CLISessionID != "" {
		_, err = tx.Exec(
			"INSERT OR IGNORE INTO deleted_cli_sessions(project_id,cli_session_id) VALUES(?,?)",
			s.ProjectID,
			s.CLISessionID,
		)
	}
	if err == nil && logChat {
		err = writeChatLog(tx, s, incinerate, facts)
	}
	if err == nil && incinerate {
		err = forgetSession(tx, s)
	} else if err == nil {
		err = archiveSession(tx, s)
	}
	if err == nil {
		_, err = tx.Exec("DELETE FROM sessions WHERE id=?", id)
	}
	if err == nil && s.CLISessionID != "" {
		_, err = tx.Exec(
			"INSERT INTO node_cleanup(node_id,method,params,created_at,next_try) VALUES(?,'history.delete',?,?,?)",
			s.NodeID,
			string(proto.Raw(map[string]string{"agent": s.Agent, "session_id": s.CLISessionID})),
			now(),
			cleanupAt,
		)
	}
	if err == nil {
		err = tx.Commit()
	} else {
		tx.Rollback()
	}
	if err == nil {
		h.broadcast(deletedMsg(s))
	}
	h.mu.Unlock()
	if err == nil {
		var a Analysis
		var raw string
		if h.db.QueryRow("SELECT analysis FROM session_archive WHERE session_id=?", id).
			Scan(&raw) == nil {
			json.Unmarshal([]byte(raw), &a)
		}
		h.reportChild(s, a, true)
		go h.tidyImages()
		err = h.writeKnowledge(s.ProjectID)
		h.deferDigest(s.ProjectID)
		go h.drainNodeCleanup()
	}
	return err
}
func (h *Hub) deleteTerminal(ctx context.Context, id string) error {
	var node, status string
	if err := h.db.QueryRow("SELECT node_id,status FROM terminals WHERE id=?", id).
		Scan(&node, &status); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil // already gone: deleting twice is fine
		}
		return err
	}
	h.mu.Lock()
	online := h.nodes[node] != nil
	h.mu.Unlock()
	if status == "open" && online {
		if _, err := h.call(ctx, node, proto.Message{Type: "term.close", TermID: id}); err != nil {
			return err
		}
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	if err := h.finishTUI(id); err != nil {
		return err
	}
	_, err := h.db.Exec("DELETE FROM terminals WHERE id=?", id)
	if err == nil {
		h.broadcast(proto.Message{Type: "terminal.deleted", ID: id})
	}
	return err
}
func (h *Hub) knowledgeAPI(w http.ResponseWriter, r *http.Request) bool {
	parts := strings.Split(strings.TrimPrefix(r.URL.Path, "/api/"), "/")
	method := r.Method
	var result any
	var err error
	status := 200
	handled := true
	switch {
	case len(parts) == 3 && parts[0] == "workstreams" && parts[2] == "merge" && method == "POST":
		var body struct {
			IntoID string `json:"into_id"`
		}
		err = decode(w, r, &body)
		if err == nil {
			err = h.mergeWorkstreams(parts[1], body.IntoID)
		}
		result = map[string]bool{"ok": err == nil}
	case len(parts) == 1 && parts[0] == "jobs" && method == "GET":
		result = h.jobList()
	case len(parts) == 3 && parts[0] == "projects" &&
		(parts[2] == "workstreams" ||
			parts[2] == "knowledge" ||
			parts[2] == "import" ||
			parts[2] == "digest" ||
			parts[2] == "board" ||
			parts[2] == "reclassify"):
		project := parts[1]
		if _, err = h.project(project); err != nil {
			break
		}
		switch parts[2] {
		case "workstreams":
			if method == "GET" {
				result, err = h.workstreams(project)
			} else if method == "POST" {
				var v Workstream
				err = decode(w, r, &v)
				if err == nil {
					v.ProjectID = project
					v.ID = ""
					result, err = h.saveWorkstream(v)
					status = 201
				}
			} else {
				handled = false
			}
		case "knowledge":
			if method == "GET" {
				result, err = h.knowledge(project)
			} else {
				handled = false
			}
		case "import":
			if method == "POST" {
				var b struct {
					Agent string `json:"agent"`
					Since string `json:"since"`
				}
				if r.ContentLength != 0 {
					err = decode(w, r, &b)
				}
				if err == nil && b.Since != "" {
					if _, e := time.Parse(time.RFC3339, b.Since); e != nil {
						if _, e = time.Parse("2006-01-02", b.Since); e != nil {
							err = fmt.Errorf("since must be a date (2006-01-02) or RFC 3339 time")
						}
					}
				}
				if err == nil {
					result, err = h.startImport(project, b.Agent, b.Since)
					status = 202
				}
			} else {
				handled = false
			}
		case "reclassify":
			if method == "POST" {
				err = h.reclassifyStored(project)
				if err == nil {
					err = h.writeKnowledge(project)
					h.deferDigest(project)
				}
				result = map[string]bool{"ok": err == nil}
			} else {
				handled = false
			}
		case "digest":
			if method == "POST" {
				result = h.startDigest(project)
				status = 202
			} else {
				handled = false
			}
		case "board":
			if method == "GET" {
				result, err = h.records(
					`SELECT *
					FROM board_notes
					WHERE project_id=?
					AND (expires_at='' OR expires_at>strftime('%Y-%m-%dT%H:%M:%SZ','now'))
					AND (?='' OR workstream_id=?)
					AND (?='' OR ticket_key=?)
					ORDER BY id`,
					project,
					r.URL.Query().Get("workstream_id"),
					r.URL.Query().Get("workstream_id"),
					r.URL.Query().Get("ticket"),
					r.URL.Query().Get("ticket"),
				)
			} else if method == "POST" {
				var b Note
				err = decode(w, r, &b)
				if err == nil {
					b.ProjectID = project
					b.AuthorSessionID = ""
					result, err = h.addNote(b)
					status = 201
				}
			} else {
				handled = false
			}
		}
	case len(parts) == 2 && parts[0] == "workstreams" && (method == "PATCH" || method == "DELETE"):
		ws, e := h.workstreams("")
		err = e
		var found *Workstream
		for _, v := range ws {
			if v.ID == parts[1] {
				v := v
				found = &v
				break
			}
		}
		if found == nil && err == nil {
			err = sql.ErrNoRows
		}
		if err != nil {
			break
		}
		if method == "PATCH" {
			id, project := found.ID, found.ProjectID
			err = decode(w, r, found)
			found.ID = id
			found.ProjectID = project
			if err == nil {
				result, err = h.saveWorkstream(*found)
			}
		} else {
			_, err = h.db.Exec("DELETE FROM workstreams WHERE id=?", found.ID)
			result = map[string]bool{"ok": err == nil}
		}
		if err == nil {
			sessions, _ := h.sessionList(found.ProjectID, "")
			h.mu.Lock()
			for _, s := range sessions {
				h.scheduleMetadata(metadataKey{id: s.ID})
			}
			h.mu.Unlock()
			err = h.writeKnowledge(found.ProjectID)
			h.deferDigest(found.ProjectID)
		}
	case len(parts) == 2 && parts[0] == "board" && method == "DELETE":
		var res sql.Result
		res, err = h.db.Exec("DELETE FROM board_notes WHERE id=?", parts[1])
		if err == nil {
			n, _ := res.RowsAffected()
			if n == 0 {
				err = sql.ErrNoRows
			}
		}
		result = map[string]bool{"ok": err == nil}
	case len(parts) == 2 && parts[0] == "sessions" && parts[1] == "bulk" && method == "POST":
		var b struct {
			IDs          []string  `json:"ids"`
			Action       string    `json:"action"`
			WorkstreamID *string   `json:"workstream_id"`
			TicketKeys   *[]string `json:"ticket_keys"`
		}
		err = decode(w, r, &b)
		if err != nil {
			break
		}
		if len(b.IDs) > 1000 {
			err = fmt.Errorf("at most 1000 ids")
			break
		}
		ok := 0
		failed := []map[string]string{}
		for _, id := range unique(b.IDs) {
			var e error
			switch b.Action {
			case "delete":
				e = h.deleteSession(r.Context(), id, false)
			case "incinerate":
				e = h.deleteSession(r.Context(), id, true)
			case "analyze":
				_, e = h.queueAnalysis(id)
			case "archive", "unarchive":
				_, e = h.patchSession(
					id,
					map[string]json.RawMessage{"archived": proto.Raw(b.Action == "archive")},
				)
			case "move":
				patch := map[string]json.RawMessage{}
				if b.WorkstreamID != nil {
					patch["workstream_id"] = proto.Raw(*b.WorkstreamID)
				}
				if b.TicketKeys != nil {
					patch["ticket_keys"] = proto.Raw(*b.TicketKeys)
				}
				_, e = h.patchSession(id, patch)
			default:
				e = fmt.Errorf("unknown bulk action")
			}
			if e != nil {
				failed = append(failed, map[string]string{"id": id, "error": e.Error()})
			} else {
				ok++
			}
		}
		result = map[string]any{"ok": ok, "failed": failed}
	case len(parts) == 2 && parts[0] == "sessions" && method == "PATCH":
		var b map[string]json.RawMessage
		err = decode(w, r, &b)
		if err == nil {
			result, err = h.patchSession(parts[1], b)
		}
	case len(parts) == 2 && parts[0] == "sessions" && method == "DELETE":
		err = h.deleteSession(r.Context(), parts[1], r.URL.Query().Get("incinerate") == "1")
		result = map[string]bool{"ok": err == nil}
	case len(parts) == 2 && parts[0] == "terminals" && method == "DELETE":
		err = h.deleteTerminal(r.Context(), parts[1])
		result = map[string]bool{"ok": err == nil}
	case len(parts) == 3 && parts[0] == "sessions" && parts[2] == "analyze" && method == "POST":
		result, err = h.queueAnalysis(parts[1])
		status = 202
	case len(parts) == 3 && parts[0] == "sessions" && parts[2] == "analysis" && method == "GET":
		if _, err = h.session(parts[1]); err != nil {
			break
		}
		var rows []map[string]any
		rows, err = h.records("SELECT * FROM session_analysis WHERE session_id=?", parts[1])
		if err == nil {
			if len(rows) == 0 {
				result = map[string]any{"session_id": parts[1], "status": "pending", "result": nil}
			} else {
				rows[0]["result"] = json.RawMessage(rows[0]["result"].(string))
				result = rows[0]
			}
		}
	case len(parts) == 3 && parts[0] == "projects" && parts[2] == "archive" && method == "GET":
		var rows []map[string]any
		rows, err = h.records(
			`SELECT session_id,workstream_id,title,cli_session_id,created_at,deleted_at,event_count,analysis
			FROM session_archive
			WHERE project_id=?
			ORDER BY deleted_at DESC`,
			parts[1],
		)
		for _, r := range rows {
			r["analysis"] = json.RawMessage(r["analysis"].(string))
		}
		result = map[string]any{"chats": rows}
	case len(parts) == 2 && parts[0] == "archive" && method == "GET":
		var row []map[string]any
		row, err = h.records(
			`SELECT session_id,project_id,session,analysis,deleted_at
			FROM session_archive
			WHERE session_id=?`,
			parts[1],
		)
		if err == nil && len(row) == 0 {
			err = sql.ErrNoRows
		}
		if err == nil {
			var events []json.RawMessage
			if events, err = h.archivedEvents(parts[1]); err == nil {
				result = map[string]any{
					"session":    json.RawMessage(row[0]["session"].(string)),
					"analysis":   json.RawMessage(row[0]["analysis"].(string)),
					"deleted_at": row[0]["deleted_at"],
					"events":     events,
				}
			}
		}
	default:
		handled = false
	}
	if handled && err == nil && len(parts) == 3 && parts[0] == "projects" &&
		parts[2] == "workstreams" &&
		method == "POST" {
		err = h.writeKnowledge(parts[1])
	}
	if !handled {
		return false
	}
	if err != nil {
		code := 400
		if err == sql.ErrNoRows {
			code = 404
		}
		fail(w, code, err)
	} else {
		respond(w, status, result)
	}
	return true
}
func now() string { return time.Now().UTC().Format(time.RFC3339) }

// deletedMsg tells the browsers a chat is gone; a compressed chat names its replacement in
// Text so an open tab can move there.
func deletedMsg(s Session) proto.Message {
	m := proto.Message{Type: "session.deleted", ID: s.ID}
	if s.CompressState == compressDone && s.CompressInto != "" {
		m.Reason, m.Text = "compressed", s.CompressInto
	}
	return m
}

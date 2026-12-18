package hub

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/example/switchboard/internal/proto"
)

func (h *Hub) api(w http.ResponseWriter, r *http.Request) {
	if mutating(r.Method) {
		call := h.beginActivity(r)
		rec := &activityRec{ResponseWriter: w}
		w = rec
		defer func() { h.finishActivity(call, rec) }()
	}
	if h.activityAPI(w, r) {
		return
	}
	if h.memoryAPI(w, r) {
		return
	}
	if h.youAPI(w, r) {
		return
	}
	if h.knowledgeAPI(w, r) {
		return
	}
	if h.todoAPI(w, r) {
		return
	}
	if h.toolAPI(w, r) {
		return
	}
	if h.childrenAPI(w, r) {
		return
	}
	if h.compressAPI(w, r) {
		return
	}
	if h.handoffAPI(w, r) {
		return
	}
	if h.researchAPI(w, r) {
		return
	}
	if h.portalsAPI(w, r) {
		return
	}
	if h.recipesAPI(w, r) {
		return
	}
	if h.shoppingAPI(w, r) {
		return
	}
	if h.workTicketAPI(w, r) {
		return
	}
	if h.routineAPI(w, r) {
		return
	}
	if h.slackNotesAPI(w, r) {
		return
	}
	if h.errorLogAPI(w, r) {
		return
	}
	if h.chatLogAPI(w, r) {
		return
	}
	if h.settingsAPI(w, r) {
		return
	}
	if h.usageAPI(w, r) {
		return
	}
	if h.pushAPI(w, r) {
		return
	}
	if h.limitsAPI(w, r) {
		return
	}
	if h.slackThreadsAPI(w, r) {
		return
	}
	path := strings.TrimPrefix(r.URL.Path, "/api/")
	parts := strings.Split(path, "/")
	var result any
	var err error
	status := 200
	switch {
	case path == "metrics" && r.Method == "GET":
		h.metricsAPI(w, r)
		return
	case path == "notification-reads" && r.Method == "POST":
		h.readNotifications(w, r)
		return
	case path == "transcribe" && r.Method == "POST":
		h.transcribeAPI(w, r)
		return
	case path == "uploads" && r.Method == "POST":
		h.upload(w, r)
		return
	case len(parts) == 2 && parts[0] == "images" && r.Method == "GET":
		h.image(w, r, parts[1])
		return
	case len(parts) == 2 && parts[0] == "views" && r.Method == "GET":
		h.view(w, r, parts[1])
		return
	case len(parts) == 3 && parts[0] == "nodes" && parts[2] == "slack-file" && r.Method == "GET":
		h.slackFile(w, r, parts[1])
		return
	case path == "ws":
		h.browserWS(w, r)
		return
	case path == "search" && r.Method == "GET":
		result, err = h.search(r.URL.Query().Get("q"))
	case path == "state" && r.Method == "GET":
		result, err = h.state()
	case path == "projects" && r.Method == "POST":
		p := Project{AutoAnalyze: true, AnalysisModel: "sonnet"}
		if err = decode(w, r, &p); err == nil {
			p.ID = newID()
			err = h.saveProject(p, true)
			if err == nil {
				p, err = h.project(p.ID)
			}
			result = p
			status = 201
		}
	case len(parts) == 2 && parts[0] == "projects" && (r.Method == "PATCH" || r.Method == "DELETE"):
		id := parts[1]
		if r.Method == "DELETE" {
			var res sql.Result
			h.mu.Lock()
			err = h.stopProject(id)
			if err == nil {
				res, err = h.db.Exec("DELETE FROM projects WHERE id=?", id)
			}
			h.mu.Unlock()
			if err == nil {
				go h.tidyImages()
				n, _ := res.RowsAffected()
				if n == 0 {
					err = sql.ErrNoRows
				}
			}
			if err == nil {
				err = h.removeKnowledge(id)
			}
			result = map[string]bool{"ok": true}
		} else {
			var p Project
			p, err = h.project(id)
			if err == nil {
				logo := p.Logo
				err = decode(w, r, &p)
				p.ID = id
				p.Logo = logo
				if err == nil {
					err = h.saveProject(p, false)
					if err == nil {
						err = h.writeKnowledge(id)
					}
					result = p
				}
			}
		}
	case len(parts) == 3 && parts[0] == "projects" && parts[2] == "logo" &&
		(r.Method == "POST" || r.Method == "DELETE"):
		h.projectLogo(w, r, parts[1])
		return
	case len(parts) == 3 && parts[0] == "projects" && parts[2] == "notes" &&
		(r.Method == "GET" || r.Method == "PUT"):
		id := parts[1]
		if _, err = h.project(id); err == nil {
			if r.Method == "GET" {
				notes := ""
				err = h.db.QueryRow("SELECT notes_md FROM notes WHERE project_id=?", id).
					Scan(&notes)
				if err == sql.ErrNoRows {
					err = nil
				}
				result = map[string]string{"notes_md": notes}
			} else {
				var body struct {
					Notes string `json:"notes_md"`
				}
				err = decode(w, r, &body)
				if err == nil {
					_, err = h.db.Exec(
						`INSERT INTO notes(project_id,notes_md)
							VALUES(?,?)
							ON CONFLICT(project_id) DO UPDATE
							SET notes_md=excluded.notes_md`,
						id,
						body.Notes,
					)
					result = map[string]string{"notes_md": body.Notes}
				}
			}
		}
	case path == "sessions" && r.Method == "POST":
		var body chatRequest
		if err = decode(w, r, &body); err == nil {
			var bad bool
			body.Async = true
			result, bad, err = h.openChat(r.Context(), body)
			if err == nil {
				status = 201
			} else if bad {
				fail(w, 400, err)
				return
			}
		}
	case len(parts) == 3 && parts[0] == "sessions" && parts[2] == "retry" && r.Method == "POST":
		result, err = h.retryPending(parts[1])
	case len(parts) == 3 && parts[0] == "sessions" && parts[2] == "events" && r.Method == "GET":
		if _, err = h.session(parts[1]); err == nil {
			var before, after int64
			limit := h.Config.HistoryLimit
			q := r.URL.Query()
			if q.Has("before") {
				before, err = strconv.ParseInt(q.Get("before"), 10, 64)
				if err == nil && before <= 0 {
					err = fmt.Errorf("before must be positive")
				}
			}
			if err == nil && q.Has("after") {
				after, err = strconv.ParseInt(q.Get("after"), 10, 64)
				if err == nil && after <= 0 {
					err = fmt.Errorf("after must be positive")
				}
			}
			if err == nil && q.Has("limit") {
				limit, err = strconv.Atoi(q.Get("limit"))
				if err == nil && (limit < 1 || limit > 5000) {
					err = fmt.Errorf("limit must be between 1 and 5000")
				}
			}
			if before > 0 && after > 0 {
				err = fmt.Errorf("before and after are mutually exclusive")
			}
			if err == nil {
				result, err = h.eventPage(parts[1], before, after, limit)
			}
		}
	case len(parts) == 3 && parts[0] == "nodes" && parts[2] == "rpc" && r.Method == "POST":
		var m proto.Message
		err = decode(w, r, &m)
		if err == nil {
			m.Type = "rpc"
			var stale bool
			result, stale, err = h.cachedCallStale(
				r.Context(),
				parts[1],
				m,
				r.URL.Query().Get("fresh") == "1",
			)
			if stale {
				w.Header().Set("X-Cache", "stale")
			}
		}
	case len(parts) == 3 && parts[0] == "nodes" && parts[2] == "wake" && r.Method == "POST":
		// Explicit "turn on": runs the node's wake_cmd and waits for it to reconnect.
		err = h.ensureNode(r.Context(), parts[1])
		result = map[string]any{"ok": err == nil}
	default:
		http.NotFound(w, r)
		return
	}
	if err != nil {
		code := 400
		if err == sql.ErrNoRows {
			code = 404
		}
		fail(w, code, err)
		return
	}
	respond(w, status, result)
}
func title(s string) string {
	r := []rune(s)
	if len(r) > 60 {
		r = r[:60]
	}
	return string(r)
}
func (h *Hub) saveProject(p Project, create bool) error {
	if p.Name == "" || p.NodeID == "" {
		return fmt.Errorf("name and node_id required")
	}
	known := false
	for _, n := range h.Config.Nodes {
		if p.NodeID == n.ID {
			known = true
		}
	}
	if !known {
		return fmt.Errorf("unknown node")
	}
	if len(p.Links) == 0 {
		p.Links = json.RawMessage(`[]`)
	}
	var links []struct {
		Label string `json:"label"`
		URL   string `json:"url"`
	}
	if err := json.Unmarshal(p.Links, &links); err != nil {
		return fmt.Errorf("links must be an array: %w", err)
	}
	if len(p.ImportRoots) == 0 {
		p.ImportRoots = proto.Raw([]string{p.DefaultCwd})
	}
	var roots []string
	if json.Unmarshal(p.ImportRoots, &roots) != nil || roots == nil {
		return fmt.Errorf("import_roots must be an array")
	}
	if p.AnalysisModel == "" {
		p.AnalysisModel = "sonnet"
	}
	var lists []struct {
		ID    string `json:"id"`
		Label string `json:"label"`
	}
	if len(p.GitHubTeam) == 0 || string(p.GitHubTeam) == "null" {
		p.GitHubTeam = json.RawMessage("[]")
	}
	var team []string
	if err := json.Unmarshal(p.GitHubTeam, &team); err != nil {
		return fmt.Errorf("github_team must be a list of GitHub logins")
	}
	if len(p.SlackLists) == 0 || string(p.SlackLists) == "null" {
		p.SlackLists = json.RawMessage("[]")
	}
	if err := json.Unmarshal(p.SlackLists, &lists); err != nil {
		return fmt.Errorf("slack_lists must be [{id,label}]")
	}
	if p.WorkstreamNaming != "repo" {
		p.WorkstreamNaming = "product"
	}
	if p.DigestModel == "" {
		p.DigestModel = "sonnet"
	}
	var err error
	if create {
		_, err = h.db.Exec(
			`INSERT INTO projects(id,name,color,node_id,default_agent,default_cwd,default_permission_mode,
					default_model,links,import_roots,auto_analyze,analysis_model,digest_model,workstream_naming,
					slack_filter,slack_lists,fallback_agent,jira_board,github_team,auto_approve,powers)
				VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
			p.ID,
			p.Name,
			p.Color,
			p.NodeID,
			p.DefaultAgent,
			p.DefaultCwd,
			p.DefaultPermissionMode,
			p.DefaultModel,
			string(p.Links),
			string(p.ImportRoots),
			p.AutoAnalyze,
			p.AnalysisModel,
			p.DigestModel,
			p.WorkstreamNaming,
			p.SlackFilter,
			string(p.SlackLists),
			p.FallbackAgent,
			p.JiraBoard,
			string(p.GitHubTeam),
			p.AutoApprove,
			p.Powers,
		)
	} else {
		_, err = h.db.Exec(
			`UPDATE projects
				SET name=?,color=?,node_id=?,default_agent=?,default_cwd=?,default_permission_mode=?,
					default_model=?,links=?,import_roots=?,auto_analyze=?,analysis_model=?,digest_model=?,
					workstream_naming=?,slack_filter=?,slack_lists=?,fallback_agent=?,jira_board=?,github_team=?,
					auto_approve=?,powers=?
				WHERE id=?`,
			p.Name,
			p.Color,
			p.NodeID,
			p.DefaultAgent,
			p.DefaultCwd,
			p.DefaultPermissionMode,
			p.DefaultModel,
			string(p.Links),
			string(p.ImportRoots),
			p.AutoAnalyze,
			p.AnalysisModel,
			p.DigestModel,
			p.WorkstreamNaming,
			p.SlackFilter,
			string(p.SlackLists),
			p.FallbackAgent,
			p.JiraBoard,
			string(p.GitHubTeam),
			p.AutoApprove,
			p.Powers,
			p.ID,
		)
	}
	// A client that does not know route_with leaves it as it was.
	if err == nil && (p.RouteWith == routeJeff || p.RouteWith == routeQwen) {
		_, err = h.db.Exec("UPDATE projects SET route_with=? WHERE id=?", p.RouteWith, p.ID)
	}
	return err
}
func (h *Hub) state() (any, error) {
	projects, err := h.projects()
	if err != nil {
		return nil, err
	}
	sessions := []Session{}
	rows, err := h.db.Query(
		"SELECT " + sessionCols + " FROM sessions WHERE delete_pending=0 ORDER BY rowid",
	)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		s, e := scanSession(rows)
		if e != nil {
			rows.Close()
			return nil, e
		}
		sessions = append(sessions, s)
	}
	err = rows.Err()
	rows.Close()
	if err != nil {
		return nil, err
	}
	terms := []Terminal{}
	rows, err = h.db.Query(
		"SELECT id,project_id,node_id,cwd,title,status,created_at FROM terminals ORDER BY rowid",
	)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var t Terminal
		if err = rows.Scan(
			&t.ID,
			&t.ProjectID,
			&t.NodeID,
			&t.Cwd,
			&t.Title,
			&t.Status,
			&t.CreatedAt,
		); err != nil {
			rows.Close()
			return nil, err
		}
		terms = append(terms, t)
	}
	err = rows.Err()
	rows.Close()
	if err != nil {
		return nil, err
	}
	routines, err := h.routines("")
	if err != nil {
		return nil, err
	}
	todos, err := h.todos("", "")
	if err != nil {
		return nil, err
	}
	workTickets, err := h.workTickets("")
	if err != nil {
		return nil, err
	}
	nodes := []map[string]any{}
	h.mu.Lock()
	defer h.mu.Unlock()
	for _, n := range h.Config.Nodes {
		var hostname, osname, arch, version, agents, features, skills string
		err = h.db.QueryRow(
			"SELECT hostname,os,arch,version,agents,features,skills FROM nodes WHERE id=?",
			n.ID,
		).
			Scan(&hostname, &osname, &arch, &version, &agents, &features, &skills)
		if err == sql.ErrNoRows {
			agents = "[]"
			features = "[]"
		} else if err != nil {
			return nil, err
		}
		if skills == "" || skills == "null" {
			skills = "[]"
		}
		if agents == "" || agents == "null" {
			agents = "[]"
		}
		if features == "" || features == "null" {
			features = "[]"
		}
		nodes = append(
			nodes,
			map[string]any{
				"id":       n.ID,
				"hostname": hostname,
				"os":       osname,
				"arch":     arch,
				"version":  version,
				"agents":   json.RawMessage(agents),
				"features": json.RawMessage(features),
				"skills":   json.RawMessage(skills),
				"online":   h.nodes[n.ID] != nil,
				"wakeable": len(n.WakeCmd) > 0,
				"update_waiting": h.nodes[n.ID] != nil && h.Config.Version != "" && version != "" &&
					version != h.Config.Version,
			},
		)
	}
	workstreams, e := h.workstreams("")
	if e != nil {
		return nil, e
	}
	return map[string]any{
		"workstreams":  workstreams,
		"projects":     projects,
		"nodes":        nodes,
		"sessions":     sessions,
		"terminals":    terms,
		"todos":        todos,
		"work_tickets": workTickets,
		"routines":     routines,
		// Whether voice notes are available; the composer hides the microphone when not.
		"transcribe_enabled": h.transcribeEnabled(),
		"ai_health":          h.aiHealthState(),
		"gpu":                h.gpu.Snapshot(),
	}, nil
}

func (h *Hub) startSession(
	ctx context.Context,
	s Session,
	prompt string,
	images ...proto.Image,
) error {
	if s.Status == "tui" {
		return fmt.Errorf("session is running in TUI")
	}
	if err := validateImages(images); err != nil {
		return err
	}
	latest, err := h.session(s.ID)
	if err != nil {
		return err
	}
	var keys []string
	json.Unmarshal(latest.TicketKeys, &keys)
	var systemAppend string
	var injectedMeta json.RawMessage
	if s.CLISessionID != "" && latest.ContextAppend != "" {
		// Resuming: the system prompt stays byte-identical so the provider's prompt
		// cache for the conversation is not rewritten.
		systemAppend = latest.ContextAppend
		injectedMeta = json.RawMessage(latest.ContextInjected)
	}
	if systemAppend == "" {
		base := s.SystemAppend
		if latest.Source == "imported" {
			var notes string
			h.db.QueryRow("SELECT notes_md FROM notes WHERE project_id=?", s.ProjectID).Scan(&notes)
			if notes != "" {
				base += "\n\n" + notes
			}
		}
		injected, err := h.memoryContext(latest)
		if err != nil {
			return err
		}
		systemAppend = h.composeContextWithMemory(
			s.ProjectID,
			latest.WorkstreamID,
			keys,
			s.ID,
			base,
			injected,
		)
		injectedMeta = proto.Raw(
			map[string]any{
				"type":       "switchboard_injected",
				"role_id":    injected.RoleID,
				"memory_ids": injected.MemoryIDs,
				"bytes":      injected.Bytes,
			},
		)
		if _, err := h.db.Exec(
			"UPDATE sessions SET context_append=?,context_injected=? WHERE id=?",
			systemAppend,
			string(injectedMeta),
			s.ID,
		); err != nil {
			return err
		}
	}
	var seq int64
	if err := h.db.QueryRow(
		"SELECT COALESCE(MAX(seq),0) FROM session_events WHERE session_id=?",
		s.ID,
	).Scan(&seq); err != nil {
		return err
	}
	if err := h.ensureNode(ctx, s.NodeID); err != nil {
		h.execMetadata(
			false,
			s.ID,
			"UPDATE sessions SET status='exited',background_tasks=0 WHERE id=?",
			s.ID,
		)
		return err
	}
	_, err = h.execMetadata(
		false,
		s.ID,
		"UPDATE sessions SET status='running',hub_started=1 WHERE id=?",
		s.ID,
	)
	if err != nil {
		return err
	}
	var powers bool
	h.db.QueryRow("SELECT powers FROM projects WHERE id=?", s.ProjectID).Scan(&powers)
	_, err = h.call(
		ctx,
		s.NodeID,
		proto.Message{
			Type:           "session.start",
			Powers:         powers,
			Injected:       injectedMeta,
			ContextNotes:   s.ContextNotes,
			Images:         images,
			SessionID:      s.ID,
			Agent:          s.Agent,
			Cwd:            s.Cwd,
			Prompt:         prompt,
			ResumeID:       s.CLISessionID,
			Model:          s.Model,
			PermissionMode: s.PermissionMode,
			SystemAppend:   systemAppend,
			Seq:            seq,
			// Skills switched off in Settings; only the Claude runner honours them.
			DisallowedSkills: h.disallowedSkills(s.NodeID),
		},
	)
	if err != nil {
		h.execMetadata(
			false,
			s.ID,
			"UPDATE sessions SET status='exited',background_tasks=0 WHERE id=?",
			s.ID,
		)
	}
	return err
}
func (h *Hub) command(ctx context.Context, m proto.Message) (any, error) {
	if m.Type != "session.input" {
		return h.commandRaw(ctx, m)
	}
	unlock := h.inputLocks.lock(m.SessionID)
	defer unlock()
	s, err := h.session(m.SessionID)
	if err != nil {
		return nil, err
	}
	if err := h.chatNotStarted(s); err != nil {
		return nil, err
	}
	h.noteWoke(s.ID, m.Text)
	h.sortUnsorted(s, m.Text)
	// The user's messages to a long chat carry a nudge to hand off or split; the hub's own
	// messages (handoff ask, task briefs, plan reports) do not.
	if m.Text != handoffAsk && !strings.HasPrefix(m.Text, "[Switchboard]") &&
		s.Status != "running" {
		m.Text = h.longChatNudge(s) + m.Text
	}
	h.maybeReturnToPrimary(ctx, &m)
	result, err := h.commandRaw(ctx, m)
	if err != nil {
		h.mu.Lock()
		h.db.Exec("UPDATE sessions SET last_note_seen=? WHERE id=?", s.LastNoteSeen, s.ID)
		h.mu.Unlock()
	}
	return result, err
}
func (h *Hub) commandRaw(ctx context.Context, m proto.Message) (any, error) {
	switch m.Type {
	case "ping":
		return map[string]bool{"ok": true}, nil
	case "session.permission":
		s, err := h.session(m.SessionID)
		if err != nil {
			return nil, err
		}
		if m.Behavior != "allow" && m.Behavior != "deny" {
			return nil, fmt.Errorf("invalid permission behavior")
		}
		if err := validateAnswers(m.Answers); err != nil {
			return nil, err
		}
		return h.call(ctx, s.NodeID, m)
	case "session.input", "session.interrupt", "session.stop":
		s, err := h.session(m.SessionID)
		if err != nil {
			return nil, err
		}
		if s.Status == "tui" {
			return nil, fmt.Errorf("session is running in TUI")
		}
		if err := validateImages(m.Images); err != nil {
			return nil, err
		}
		if err := h.validateFiles(m.Files, m.Images); err != nil {
			return nil, err
		}
		if m.Type == "session.input" {
			if err := h.ensureNode(ctx, s.NodeID); err != nil {
				return nil, err
			}
			s, err = h.session(m.SessionID)
			if err != nil {
				return nil, err
			}
		}
		if m.Type == "session.input" {
			var e error
			m.Text, m.ContextNotes, e = h.injectNotes(s, m.Text)
			if e != nil {
				return nil, e
			}
			if m.Text, e = h.withFiles(ctx, s, m.Text, m.Files); e != nil {
				return nil, e
			}
		}
		m.Files = nil
		// "exited" can be stale: a hub restart marks every chat on a connected node exited
		// while the node's agent process lives on, and starting a second one fails with
		// "session already running". So try the live process first; the "process has exited"
		// fallback below starts a new one when it is really gone.
		if m.Type == "session.input" && s.Status != "running" && s.Status != "idle" &&
			s.Status != "exited" {
			s.ContextNotes = m.ContextNotes
			return nil, h.startSession(ctx, s, m.Text, m.Images...)
		}
		result, err := h.call(ctx, s.NodeID, m)
		if m.Type == "session.input" && err != nil &&
			strings.Contains(err.Error(), "process has exited") {
			s.ContextNotes = m.ContextNotes
			return nil, h.startSession(ctx, s, m.Text, m.Images...)
		}
		return result, err
	case "term.open":
		return h.openTerminal(ctx, m)
	case "term.input", "term.resize", "term.close":
		var node string
		if err := h.db.QueryRow(
			"SELECT node_id FROM terminals WHERE id=?",
			m.TermID,
		).Scan(&node); err != nil {
			return nil, err
		}
		return h.call(ctx, node, m)
	case "session.start":
		s, err := h.session(m.SessionID)
		if err != nil {
			return nil, err
		}
		if err := h.chatNotStarted(s); err != nil {
			return nil, err
		}
		if m.Agent != "" {
			s.Agent = m.Agent
		}
		if m.Cwd != "" {
			s.Cwd = m.Cwd
		}
		if m.ResumeID != "" {
			s.CLISessionID = m.ResumeID
		}
		if m.Model != "" {
			s.Model = m.Model
		}
		if m.PermissionMode != "" {
			s.PermissionMode = m.PermissionMode
		}
		if m.SystemAppend != "" {
			s.SystemAppend = m.SystemAppend
		}
		if m.Agent != "" || m.ResumeID != "" || m.Model != "" || m.SystemAppend != "" {
			// An explicit override of how the chat starts: build the prompt again.
			h.db.Exec("UPDATE sessions SET context_append='',context_injected='' WHERE id=?", s.ID)
		}
		if err := h.validateFiles(m.Files, m.Images); err != nil {
			return nil, err
		}
		prompt, err := h.withFiles(ctx, s, m.Prompt, m.Files)
		if err != nil {
			return nil, err
		}
		return nil, h.startSession(ctx, s, prompt, m.Images...)
	default:
		return nil, fmt.Errorf("unknown browser command %q", m.Type)
	}
}

func (h *Hub) stopProject(id string) error {
	rows, err := h.db.Query(
		`SELECT node_id,id,'session.stop'
			FROM sessions
			WHERE project_id=?
			UNION ALL SELECT node_id,id,'term.close'
			FROM terminals
			WHERE project_id=?`,
		id,
		id,
	)
	if err != nil {
		return err
	}
	type target struct{ node, id, kind string }
	var targets []target
	for rows.Next() {
		var t target
		if err = rows.Scan(&t.node, &t.id, &t.kind); err != nil {
			rows.Close()
			return err
		}
		targets = append(targets, t)
	}
	err = rows.Err()
	rows.Close()
	if err != nil {
		return err
	}
	for _, t := range targets {
		if p := h.nodes[t.node]; p != nil {
			m := proto.Message{Type: t.kind}
			if t.kind == "session.stop" {
				m.SessionID = t.id
			} else {
				m.TermID = t.id
			}
			h.queue(p, m)
		}
	}
	return nil
}

// chatRequest is a new chat: the browser's New chat, or a routine run.
type chatRequest struct {
	RoleID         string        `json:"role_id"`
	MemoryOff      bool          `json:"memory_off"`
	WorkstreamID   string        `json:"workstream_id"`
	TicketKeys     []string      `json:"ticket_keys"`
	Images         []proto.Image `json:"images,omitempty"`
	Files          []proto.File  `json:"files,omitempty"`
	ProjectID      string        `json:"project_id"`
	Agent          string        `json:"agent"`
	Cwd            string        `json:"cwd"`
	Prompt         string        `json:"prompt"`
	ResumeID       string        `json:"resume_id"`
	Model          string        `json:"model"`
	PermissionMode string        `json:"permission_mode"`
	SystemAppend   string        `json:"system_append"`
	UseMemory      *bool         `json:"use_memory"`
	InjectNotes    *bool         `json:"inject_notes"`
	// AudioID and AudioType name a voice note the browser uploaded (POST /api/uploads). The chat
	// is created at once, transcribed in the GPU queue, and starts once the words are in; they
	// follow Prompt. AudioPeaks and AudioDuration only draw the note while it waits.
	AudioID       string    `json:"audio_id,omitempty"`
	AudioType     string    `json:"audio_type,omitempty"`
	AudioPeaks    []float64 `json:"audio_peaks,omitempty"`
	AudioDuration float64   `json:"audio_duration,omitempty"`
	// Async lets the chat be created before it starts (set for the browser's POST only):
	// voice transcription and the queued personal router run in the background.
	Async bool `json:"-"`
	// Title overrides the title taken from the prompt (routine runs).
	Title string `json:"-"`
	// ParentID is the chat this one continues (handoff) or the planning chat (task).
	ParentID string `json:"-"`
	// Spawn is "handoff" or "task" for chats started by those tools.
	Spawn string `json:"-"`
	// DependsOn lists the task chats a task waits for; TaskBrief is its first message.
	DependsOn []string `json:"-"`
	TaskBrief string   `json:"-"`
	// Queued creates the chat without starting it (a task waiting for its turn).
	Queued bool `json:"-"`
	// NoRoute skips the local routing model (task chats inherit the planner's scope).
	NoRoute bool `json:"-"`
}

// openChat starts a chat with the project's defaults, notes and workstream
// sorting. bad reports a request error (400) rather than a server error. A voice chat, or a chat
// whose project routes with the queued local router, is created at once and started in the
// background (see chat_pending.go); every other chat is started before this returns.
func (h *Hub) openChat(
	ctx context.Context,
	body chatRequest,
) (result Session, bad bool, err error) {
	if body.AudioID != "" || h.routesLocally(body) {
		return h.openPendingChat(ctx, body)
	}
	return h.launchChat(ctx, body, "", nil)
}

// chatRouter decides a new chat's routing in place of routeChat.
type chatRouter func(
	ctx context.Context, p Project, body chatRequest, workstream string, wantRole, wantWS bool,
) routeOutcome

// launchChat is the start of a chat: defaults, notes, routing, then the agent. existing is the
// id of a chat row that was created earlier (a voice or routing wait); it is filled in rather than
// inserted. route, when set, replaces the Jeff routing.
func (h *Hub) launchChat(
	ctx context.Context,
	body chatRequest,
	existing string,
	route chatRouter,
) (result Session, bad bool, err error) {
	if err == nil {
		err = validateImages(body.Images)
	}
	if err == nil {
		err = h.validateFiles(body.Files, body.Images)
	}
	if err == nil {
		var p Project
		p, err = h.project(body.ProjectID)
		if err == nil {
			if body.Agent == "" {
				body.Agent = p.DefaultAgent
			}
			if body.Cwd == "" {
				body.Cwd = p.DefaultCwd
			}
			modelPicked := body.Model != ""
			if body.Model == "" {
				body.Model = p.DefaultModel
			}
			if body.PermissionMode == "" {
				body.PermissionMode = p.DefaultPermissionMode
			}
			if body.InjectNotes != nil {
				body.UseMemory = body.InjectNotes
			}
			if body.UseMemory == nil || *body.UseMemory {
				var notes string
				e := h.db.QueryRow("SELECT notes_md FROM notes WHERE project_id=?", p.ID).
					Scan(&notes)
				if e == nil {
					if body.SystemAppend != "" {
						body.SystemAppend += "\n\n"
					}
					body.SystemAppend += notes
				} else if e != sql.ErrNoRows {
					err = e
				}
			}
			workstream, tickets, scopeErr := h.classify(
				p,
				body.WorkstreamID,
				body.TicketKeys,
				body.Cwd,
				body.Prompt,
				false,
			)
			if scopeErr != nil {
				return result, true, scopeErr
			}
			if e := h.validateRole(p.ID, body.RoleID); e != nil {
				return result, true, e
			}
			// Routing only fills what the UI left open, and never on a resume.
			var routed routeOutcome
			roleBy := "start"
			if body.ResumeID == "" && !body.NoRoute {
				wantRole, wantWS := body.RoleID == "", body.WorkstreamID == ""
				if route != nil {
					routed = route(ctx, p, body, workstream, wantRole, wantWS)
				} else {
					routed = h.routeChat(
						ctx, p, body.Cwd, body.Prompt, workstream, wantRole, wantWS,
					)
				}
				if wantWS {
					workstream = routed.WorkstreamID
				}
				if wantRole && routed.RoleID != "" {
					body.RoleID, roleBy = routed.RoleID, "jeff"
				}
				if !modelPicked && routed.ModelTier != "" &&
					h.agentKind(p.NodeID, body.Agent) == "claude" {
					body.Model = routed.ModelTier
				}
				if routed.SkillHint != "" {
					body.SystemAppend = strings.TrimSpace(
						body.SystemAppend + "\n\n" + routed.SkillHint,
					)
				}
			}
			s := Session{
				ID:             newID(),
				ProjectID:      p.ID,
				NodeID:         p.NodeID,
				Agent:          body.Agent,
				Cwd:            body.Cwd,
				Title:          firstNonEmptyString(body.Title, title(body.Prompt)),
				CLISessionID:   body.ResumeID,
				Status:         "starting",
				Model:          body.Model,
				PermissionMode: body.PermissionMode,
				SystemAppend:   body.SystemAppend,
			}
			primary, primaryModel := s.Agent, s.Model
			backupAgent, backupModel, until, onBackup := h.backup(p, s.Agent, s.Model)
			if onBackup && body.ResumeID == "" {
				s.Agent, s.Model = backupAgent, backupModel
			} else {
				onBackup = false
			}
			if err == nil && existing != "" {
				s.ID = existing
				_, err = h.execMetadata(
					false,
					s.ID,
					`UPDATE sessions SET agent=?,cwd=?,title=?,cli_session_id=?,status=?,model=?,
						permission_mode=?,system_append=? WHERE id=?`,
					s.Agent,
					s.Cwd,
					s.Title,
					s.CLISessionID,
					s.Status,
					s.Model,
					s.PermissionMode,
					s.SystemAppend,
					s.ID,
				)
			} else if err == nil {
				_, err = h.execMetadata(
					false,
					s.ID,
					"INSERT INTO sessions("+sessionInsertCols+") VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
					s.ID,
					s.ProjectID,
					s.NodeID,
					s.Agent,
					s.Cwd,
					s.Title,
					s.CLISessionID,
					s.Status,
					s.Archived,
					s.Model,
					s.PermissionMode,
					s.SystemAppend,
				)
			}
			if err == nil {
				_, err = h.execMetadata(
					false,
					s.ID,
					`UPDATE sessions SET workstream_id=?,ticket_keys=?,role_id=?,memory_off=?,
					parent_id=?,spawn=?,depends_on=?,task_state=?,task_brief=? WHERE id=?`,
					workstream,
					string(proto.Raw(tickets)),
					body.RoleID,
					body.MemoryOff,
					body.ParentID,
					body.Spawn,
					string(proto.Raw(nonNilStrings(body.DependsOn))),
					taskStateFor(body),
					body.TaskBrief,
					s.ID,
				)
			}
			if err == nil && body.RoleID != "" {
				h.mu.Lock()
				err = logRole(h.db, s.ID, body.RoleID, roleBy)
				h.mu.Unlock()
			}
			if err == nil && routed.Record {
				if e := h.saveRouting(s.ID, routed.Rec); e != nil {
					slog.Warn("routing not recorded", "session", s.ID, "error", e)
				}
			}
			if err == nil && onBackup {
				_, err = h.execMetadata(
					false,
					s.ID,
					`UPDATE sessions
						SET primary_agent=?,primary_model=?,fallback_until=?,fallback_seq=0
						WHERE id=?`,
					primary,
					primaryModel,
					until.UTC().Format(time.RFC3339),
					s.ID,
				)
			}
			prompt := body.Prompt
			if err == nil {
				prompt, err = h.withFiles(ctx, s, prompt, body.Files)
			}
			if err == nil && body.Queued {
				_, err = h.execMetadata(
					false,
					s.ID,
					"UPDATE sessions SET status='sleeping' WHERE id=?",
					s.ID,
				)
				s, _ = h.session(s.ID)
				result = s
			} else if err == nil {
				err = h.startSession(ctx, s, prompt, body.Images...)
				if err == nil && body.Title == "" {
					go h.nameFromSlack(s, body.Prompt)
				}
				s, _ = h.session(s.ID)
				result = s
			}
		}
	}
	return result, false, err
}

func firstNonEmptyString(values ...string) string {
	for _, v := range values {
		if strings.TrimSpace(v) != "" {
			return v
		}
	}
	return ""
}

// validateAnswers bounds the answers to an AskUserQuestion prompt.
func validateAnswers(answers map[string]string) error {
	if len(answers) > 4 {
		return fmt.Errorf("too many answers")
	}
	for q, a := range answers {
		if q == "" || len(q) > 2000 || len(a) > 2000 {
			return fmt.Errorf("answer too long or empty question")
		}
	}
	return nil
}

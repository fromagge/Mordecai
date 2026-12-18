package hub

import (
	"database/sql"
	"embed"
	"encoding/json"
	"github.com/example/switchboard/internal/proto"
	_ "modernc.org/sqlite"
	"os"
	"path/filepath"
)

//go:embed migrations/*.sql
var migrations embed.FS

type Project struct {
	ImportRoots           json.RawMessage `json:"import_roots"`
	AutoAnalyze           bool            `json:"auto_analyze"`
	AutoApprove           bool            `json:"auto_approve"`
	Powers                bool            `json:"powers"`
	RouteWith             string          `json:"route_with"`
	AnalysisModel         string          `json:"analysis_model"`
	DigestModel           string          `json:"digest_model"`
	WorkstreamNaming      string          `json:"workstream_naming"`
	SlackFilter           string          `json:"slack_filter"`
	SlackLists            json.RawMessage `json:"slack_lists"`
	FallbackAgent         string          `json:"fallback_agent"`
	JiraBoard             int             `json:"jira_board"`
	GitHubTeam            json.RawMessage `json:"github_team"`
	Logo                  string          `json:"logo"`
	ID                    string          `json:"id"`
	Name                  string          `json:"name"`
	Color                 string          `json:"color"`
	NodeID                string          `json:"node_id"`
	DefaultAgent          string          `json:"default_agent"`
	DefaultPermissionMode string          `json:"default_permission_mode"`
	DefaultModel          string          `json:"default_model"`
	DefaultCwd            string          `json:"default_cwd"`
	Links                 json.RawMessage `json:"links"`
}
type Session struct {
	ContextAppend        string          `json:"-"`
	ContextInjected      string          `json:"-"`
	ContextTokens        int64           `json:"context_tokens"`
	ParentID             string          `json:"parent_id"`
	Spawn                string          `json:"spawn,omitempty"`
	DependsOn            json.RawMessage `json:"depends_on,omitempty"`
	TaskState            string          `json:"task_state,omitempty"`
	TaskBrief            string          `json:"-"`
	TaskReport           string          `json:"-"`
	PlanState            string          `json:"plan_state,omitempty"`
	CompressState        string          `json:"compress_state,omitempty"`
	CompressInto         string          `json:"compress_into,omitempty"`
	TokensTotal          int64           `json:"tokens_total"`
	NudgedTokens         int64           `json:"-"`
	AttentionSeq         int64           `json:"attention_seq"`
	BackgroundTasks      int             `json:"background_tasks"`
	ReadSeq              int64           `json:"read_seq"`
	RoleID               string          `json:"role_id"`
	MemoryOff            bool            `json:"memory_off"`
	AutoApprove          bool            `json:"auto_approve"`
	PRs                  json.RawMessage `json:"prs"`
	ContextNotes         json.RawMessage `json:"-"`
	WorkstreamID         string          `json:"workstream_id"`
	TicketKeys           json.RawMessage `json:"ticket_keys"`
	Source               string          `json:"source"`
	Summary              string          `json:"summary"`
	AnalysisStatus       string          `json:"analysis_status"`
	ImportPath           string          `json:"import_path"`
	ImportLines          int             `json:"import_lines"`
	ClassificationLocked bool            `json:"classification_locked"`
	TitleLocked          bool            `json:"title_locked"`
	LastNoteSeen         int64           `json:"last_note_seen"`
	ID                   string          `json:"id"`
	ProjectID            string          `json:"project_id"`
	NodeID               string          `json:"node_id"`
	Agent                string          `json:"agent"`
	Cwd                  string          `json:"cwd"`
	Title                string          `json:"title"`
	CLISessionID         string          `json:"cli_session_id"`
	Status               string          `json:"status"`
	Archived             bool            `json:"archived"`
	Starred              bool            `json:"starred"`
	Model                string          `json:"model"`
	PermissionMode       string          `json:"permission_mode"`
	SystemAppend         string          `json:"system_append"`
	CreatedAt            string          `json:"created_at"`
	UpdatedAt            string          `json:"updated_at"`
	LastCostUSD          *float64        `json:"last_cost_usd"`
	PendingPermissions   int             `json:"pending_permissions"`
	// Pending describes a chat that has not started yet (transcribing, routing, or failed
	// before its first turn); nil once the agent runs.
	Pending json.RawMessage `json:"pending,omitempty"`
}
type Terminal struct {
	ID        string `json:"id"`
	ProjectID string `json:"project_id"`
	NodeID    string `json:"node_id"`
	Cwd       string `json:"cwd"`
	Title     string `json:"title"`
	Status    string `json:"status"`
	CreatedAt string `json:"created_at"`
}

// readerConns is the size of the read-only pool. The writer stays one connection (SQLite
// allows one writer), but in WAL mode readers do not wait for it or for each other.
const readerConns = 4

// openReader opens a read-only connection pool on the database openDB created. Hot read
// paths use it so a slow write does not hold up every request behind the one writer.
func openReader(dir string) (*sql.DB, error) {
	path := filepath.Join(dir, "switchboard.db")
	db, err := sql.Open(
		"sqlite",
		"file:"+path+"?mode=ro&_pragma=busy_timeout(5000)&_pragma=query_only(1)",
	)
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(readerConns)
	db.SetMaxIdleConns(readerConns)
	if err = db.Ping(); err != nil {
		db.Close()
		return nil, err
	}
	return db, nil
}

func openDB(dir string) (*sql.DB, error) {
	if err := os.MkdirAll(dir, 0700); err != nil {
		return nil, err
	}
	if err := os.Chmod(dir, 0700); err != nil {
		return nil, err
	}
	path := filepath.Join(dir, "switchboard.db")
	f, err := os.OpenFile(path, os.O_CREATE|os.O_RDWR, 0600)
	if err != nil {
		return nil, err
	}
	if err = f.Chmod(0600); err != nil {
		f.Close()
		return nil, err
	}
	f.Close()
	for _, name := range []string{path + "-wal", path + "-shm"} {
		if err := os.Chmod(name, 0600); err != nil && !os.IsNotExist(err) {
			return nil, err
		}
	}
	for _, name := range []string{"knowledge", "images"} {
		root := filepath.Join(dir, name)
		if err := filepath.WalkDir(root, func(p string, d os.DirEntry, err error) error {
			if os.IsNotExist(err) {
				return nil
			}
			if err != nil {
				return err
			}
			if d.Type()&os.ModeSymlink != 0 {
				return nil
			}
			mode := os.FileMode(0600)
			if d.IsDir() {
				mode = 0700
			}
			return os.Chmod(p, mode)
		}); err != nil {
			return nil, err
		}
	}
	db, err := sql.Open("sqlite", path)
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1)
	for _, q := range []string{
		"PRAGMA foreign_keys=ON",
		"PRAGMA journal_mode=WAL",
		"PRAGMA busy_timeout=5000",
		"PRAGMA synchronous=NORMAL",
	} {
		if _, err = db.Exec(q); err != nil {
			db.Close()
			return nil, err
		}
	}
	if _, err = db.Exec(
		"CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY)",
	); err != nil {
		db.Close()
		return nil, err
	}
	entries, _ := migrations.ReadDir("migrations")
	for _, e := range entries {
		var count int
		if err = db.QueryRow(
			"SELECT count(*) FROM schema_migrations WHERE name=?", e.Name(),
		).Scan(&count); err != nil {
			db.Close()
			return nil, err
		}
		if count > 0 {
			continue
		}
		b, _ := migrations.ReadFile("migrations/" + e.Name())
		tx, e2 := db.Begin()
		if e2 != nil {
			db.Close()
			return nil, e2
		}
		_, e2 = tx.Exec(string(b))
		if e2 == nil {
			_, e2 = tx.Exec("INSERT INTO schema_migrations(name) VALUES(?)", e.Name())
		}
		if e2 != nil {
			tx.Rollback()
			db.Close()
			return nil, e2
		}
		if e2 = tx.Commit(); e2 != nil {
			db.Close()
			return nil, e2
		}
	}
	if _, err = db.Exec(`CREATE TABLE IF NOT EXISTS images(
  id TEXT PRIMARY KEY, media_type TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS slack_files(
  id TEXT PRIMARY KEY, node_id TEXT NOT NULL, media_type TEXT NOT NULL,
  size INTEGER NOT NULL, fetched_at INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS terminal_profiles(
 term_id TEXT PRIMARY KEY REFERENCES terminals(id) ON DELETE CASCADE,
 agent TEXT NOT NULL DEFAULT '', stop_seq INTEGER NOT NULL DEFAULT 0,
 session_id TEXT REFERENCES sessions(id) ON DELETE CASCADE);
 CREATE UNIQUE INDEX IF NOT EXISTS terminal_session
  ON terminal_profiles(session_id) WHERE session_id IS NOT NULL;`); err != nil {
		db.Close()
		return nil, err
	}
	return db, nil
}
func (h *Hub) projects() ([]Project, error) {
	rows, err := h.db.Query(
		"SELECT id,name,color,node_id,default_agent,default_cwd,default_permission_mode," +
			"default_model,links,import_roots,auto_analyze,analysis_model,digest_model," +
			"workstream_naming,slack_filter,slack_lists,logo,fallback_agent,jira_board," +
			"github_team,auto_approve,powers,route_with FROM projects ORDER BY position, rowid",
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Project{}
	for rows.Next() {
		var p Project
		var links, roots, lists, team string
		if err = rows.Scan(
			&p.ID, &p.Name, &p.Color, &p.NodeID, &p.DefaultAgent, &p.DefaultCwd,
			&p.DefaultPermissionMode, &p.DefaultModel, &links, &roots, &p.AutoAnalyze,
			&p.AnalysisModel, &p.DigestModel, &p.WorkstreamNaming, &p.SlackFilter, &lists,
			&p.Logo, &p.FallbackAgent, &p.JiraBoard, &team, &p.AutoApprove, &p.Powers, &p.RouteWith,
		); err != nil {
			return nil, err
		}
		p.Links = json.RawMessage(links)
		p.ImportRoots = json.RawMessage(roots)
		p.SlackLists = json.RawMessage(lists)
		p.GitHubTeam = json.RawMessage(team)
		out = append(out, p)
	}
	return out, rows.Err()
}
func scanSession(s interface{ Scan(...any) error }) (Session, error) {
	var v Session
	var tickets, prs, deps, pending string
	err := s.Scan(
		&v.ID,
		&v.ProjectID,
		&v.NodeID,
		&v.Agent,
		&v.Cwd,
		&v.Title,
		&v.CLISessionID,
		&v.Status,
		&v.Archived,
		&v.Model,
		&v.PermissionMode,
		&v.SystemAppend,
		&v.CreatedAt,
		&v.UpdatedAt,
		&v.LastCostUSD,
		&v.PendingPermissions,
		&v.WorkstreamID,
		&tickets,
		&v.Source,
		&v.Summary,
		&v.AnalysisStatus,
		&v.ImportPath,
		&v.ImportLines,
		&v.ClassificationLocked,
		&v.TitleLocked,
		&v.LastNoteSeen,
		&v.RoleID,
		&v.MemoryOff,
		&prs,
		&v.AttentionSeq,
		&v.ReadSeq,
		&v.AutoApprove,
		&v.BackgroundTasks,
		&v.ContextAppend,
		&v.ContextInjected,
		&v.ContextTokens,
		&v.ParentID,
		&v.Spawn,
		&deps,
		&v.TaskState,
		&v.TaskBrief,
		&v.TaskReport,
		&v.PlanState,
		&v.CompressState,
		&v.CompressInto,
		&v.TokensTotal,
		&v.NudgedTokens,
		&v.Starred,
		&pending,
	)
	if pending != "" {
		v.Pending = json.RawMessage(pending)
	}
	if deps != "" && deps != "[]" {
		v.DependsOn = json.RawMessage(deps)
	}
	v.TicketKeys = json.RawMessage(tickets)
	v.PRs = json.RawMessage(prs)
	return v, err
}

const sessionInsertCols = "id,project_id,node_id,agent,cwd,title,cli_session_id,status," +
	"archived,model,permission_mode,system_append"

const sessionCols = sessionInsertCols +
	",created_at,updated_at,last_cost_usd,pending_permissions,workstream_id,ticket_keys," +
	"source,summary," +
	"COALESCE((SELECT status FROM session_analysis WHERE session_id=sessions.id),'')," +
	"import_path,import_lines,classification_locked,title_locked,last_note_seen,role_id," +
	"memory_off," +
	"COALESCE((SELECT json_group_array(json_object('url',url,'kind',kind)) " +
	"FROM session_prs WHERE session_id=sessions.id),'[]')," +
	"attention_seq,read_seq,auto_approve,background_tasks," +
	"context_append,context_injected,context_tokens,parent_id," +
	"spawn,depends_on,task_state,task_brief,task_report,plan_state,compress_state,compress_into,tokens_total,nudged_tokens,starred," +
	pendingCol

func (h *Hub) session(id string) (Session, error) {
	return scanSession(h.db.QueryRow("SELECT "+sessionCols+" FROM sessions WHERE id=?", id))
}
func (h *Hub) project(id string) (Project, error) {
	var p Project
	var links, roots, lists, team string
	err := h.db.QueryRow(
		"SELECT id,name,color,node_id,default_agent,default_cwd,default_permission_mode,"+
			"default_model,links,import_roots,auto_analyze,analysis_model,digest_model,"+
			"workstream_naming,slack_filter,slack_lists,logo,fallback_agent,jira_board,"+
			"github_team,auto_approve,powers,route_with FROM projects WHERE id=?",
		id,
	).Scan(
		&p.ID, &p.Name, &p.Color, &p.NodeID, &p.DefaultAgent, &p.DefaultCwd,
		&p.DefaultPermissionMode, &p.DefaultModel, &links, &roots, &p.AutoAnalyze,
		&p.AnalysisModel, &p.DigestModel, &p.WorkstreamNaming, &p.SlackFilter, &lists,
		&p.Logo, &p.FallbackAgent, &p.JiraBoard, &team, &p.AutoApprove, &p.Powers, &p.RouteWith,
	)
	p.Links = json.RawMessage(links)
	p.ImportRoots = json.RawMessage(roots)
	p.SlackLists = json.RawMessage(lists)
	p.GitHubTeam = json.RawMessage(team)
	return p, err
}
func (h *Hub) history(id string) ([]proto.Message, error) {
	return h.eventPage(id, 0, 0, h.Config.HistoryLimit)
}

func (h *Hub) eventPage(id string, before, after int64, limit int) ([]proto.Message, error) {
	query := "SELECT seq,json FROM session_events WHERE session_id=?"
	args := []any{id}
	if before > 0 {
		query += " AND seq<?"
		args = append(args, before)
	}
	if after > 0 {
		query += " AND seq>?"
		args = append(args, after)
	}
	if limit <= 0 {
		limit = 500
	}
	if after > 0 {
		query += " ORDER BY seq LIMIT ?"
	} else {
		query += " ORDER BY seq DESC LIMIT ?"
	}
	args = append(args, limit)
	rows, err := h.db.Query(query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]proto.Message, 0, min(limit, 5000))
	for rows.Next() {
		var m proto.Message
		m.Type = "session.event"
		m.SessionID = id
		var raw string
		if err = rows.Scan(&m.Seq, &raw); err != nil {
			return nil, err
		}
		m.Event = annotateTools(json.RawMessage(raw))
		out = append(out, m)
	}
	if after == 0 {
		for i, j := 0, len(out)-1; i < j; i, j = i+1, j-1 {
			out[i], out[j] = out[j], out[i]
		}
	}
	return out, rows.Err()
}

// autoApproves reports whether permission requests in s are answered "allow"
// without asking: set on the chat, or on its project.
func (h *Hub) autoApproves(s Session) bool {
	// A bypassing CLI never asks; a request means policy refused bypass and
	// fell back to default, so answer for the user as bypass would have.
	if s.AutoApprove || s.PermissionMode == "bypassPermissions" {
		return true
	}
	var on bool
	h.db.QueryRow("SELECT auto_approve FROM projects WHERE id=?", s.ProjectID).Scan(&on)
	return on
}

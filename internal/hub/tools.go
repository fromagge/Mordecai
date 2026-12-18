package hub

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"regexp"
	"sort"
	"strings"

	"github.com/example/switchboard/internal/proto"
)

const (
	maxToolMD      = 64 << 10
	maxToolFiles   = 256 << 10
	maxProjectTool = 100
)

var toolNameRe = regexp.MustCompile(`^[a-z0-9]+(-[a-z0-9]+)*$`)

type ToolChat struct {
	ChatID string `json:"chat_id"`
	Title  string `json:"title"`
}

type ToolChatRef struct {
	ChatID  string `json:"chat_id"`
	Title   string `json:"title"`
	At      string `json:"at"`
	Deleted bool   `json:"deleted,omitempty"`
}

type ToolVersion struct {
	Version   int    `json:"version"`
	Note      string `json:"note"`
	Detail    string `json:"detail"`
	ChatID    string `json:"chat_id"`
	ChatTitle string `json:"chat_title"`
	At        string `json:"at"`
}

type ToolFileInfo struct {
	Name string `json:"name"`
	Size int    `json:"size"`
}

// ToolSummary is one row of GET /api/tools.
type ToolSummary struct {
	Name      string   `json:"name"`
	Summary   string   `json:"summary"`
	Scope     string   `json:"scope"`
	ProjectID string   `json:"project_id"`
	Platforms []string `json:"platforms"`
	Version   int      `json:"version"`
	Uses30d   int      `json:"uses_30d"`
	UpdatedAt string   `json:"updated_at"`
	UpdatedBy ToolChat `json:"updated_by"`
}

// Tool is GET /api/tools/{name}.
type Tool struct {
	ToolSummary
	ToolMD   string         `json:"tool_md"`
	Run      string         `json:"run"`
	Files    []ToolFileInfo `json:"files"`
	Versions []ToolVersion  `json:"versions"`
	UsedBy   []ToolChatRef  `json:"used_by"`
}

type toolRow struct {
	ToolSummary
	toolMD, run string
	files       map[string]string
}

const toolSelect = `SELECT t.name,t.summary,t.scope,t.project_id,t.platforms,t.tool_md,t.run,t.files,
 COALESCE((SELECT MAX(version) FROM tool_versions v WHERE v.name=t.name),1),
 (SELECT COUNT(*) FROM tool_uses u WHERE u.name=t.name AND u.at>=strftime('%Y-%m-%dT%H:%M:%SZ','now','-30 days')),
 t.updated_at,
 COALESCE((SELECT v.session_id FROM tool_versions v WHERE v.name=t.name ORDER BY v.version DESC LIMIT 1),''),
 COALESCE((SELECT s.title FROM tool_versions v JOIN sessions s ON s.id=v.session_id
   WHERE v.name=t.name ORDER BY v.version DESC LIMIT 1),'')
 FROM tools t`

func scanToolRow(row interface{ Scan(...any) error }) (toolRow, error) {
	var t toolRow
	var platforms, files string
	err := row.Scan(&t.Name, &t.Summary, &t.Scope, &t.ProjectID, &platforms, &t.toolMD, &t.run,
		&files, &t.Version, &t.Uses30d, &t.UpdatedAt, &t.UpdatedBy.ChatID, &t.UpdatedBy.Title)
	if err != nil {
		return t, err
	}
	t.Platforms = []string{}
	json.Unmarshal([]byte(platforms), &t.Platforms)
	t.files = map[string]string{}
	json.Unmarshal([]byte(files), &t.files)
	if t.UpdatedBy.ChatID == "" {
		t.UpdatedBy.Title = "You"
	}
	return t, nil
}

func (h *Hub) toolRow(name string) (toolRow, error) {
	return scanToolRow(h.db.QueryRow(toolSelect+" WHERE t.name=?", name))
}

// toolRows lists tools; project "" means all, else shared plus that project's.
func (h *Hub) toolRows(project string) ([]toolRow, error) {
	rows, err := h.db.Query(
		toolSelect+" WHERE (?='' OR t.scope='shared' OR t.project_id=?) ORDER BY t.name",
		project,
		project,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []toolRow{}
	for rows.Next() {
		t, err := scanToolRow(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, t)
	}
	return out, rows.Err()
}

func (h *Hub) toolFull(name string) (Tool, error) {
	r, err := h.toolRow(name)
	if err != nil {
		return Tool{}, err
	}
	t := Tool{
		ToolSummary: r.ToolSummary,
		ToolMD:      r.toolMD,
		Run:         r.run,
		Files:       []ToolFileInfo{},
		Versions:    []ToolVersion{},
		UsedBy:      []ToolChatRef{},
	}
	for n, c := range r.files {
		t.Files = append(t.Files, ToolFileInfo{Name: n, Size: len(c)})
	}
	sort.Slice(t.Files, func(i, j int) bool { return t.Files[i].Name < t.Files[j].Name })
	vrows, err := h.db.Query(
		`SELECT v.version,v.note,v.detail,v.session_id,COALESCE(s.title,''),v.at
 FROM tool_versions v LEFT JOIN sessions s ON s.id=v.session_id
 WHERE v.name=? ORDER BY v.version DESC`, name)
	if err != nil {
		return t, err
	}
	defer vrows.Close()
	for vrows.Next() {
		var v ToolVersion
		if err := vrows.Scan(&v.Version, &v.Note, &v.Detail, &v.ChatID, &v.ChatTitle, &v.At); err != nil {
			return t, err
		}
		if v.ChatID == "" {
			v.ChatTitle = "You"
		}
		t.Versions = append(t.Versions, v)
	}
	if err := vrows.Err(); err != nil {
		return t, err
	}
	uses, err := h.chatUsesFor(useToolbox, name, 10)
	if err != nil {
		return t, err
	}
	for _, u := range uses {
		t.UsedBy = append(t.UsedBy,
			ToolChatRef{ChatID: u.ChatID, Title: u.Title, At: u.LastAt, Deleted: u.Deleted})
	}
	return t, nil
}

// toolInput is a validated write; platforms/files nil mean "keep".
type toolInput struct {
	name, summary, scope, projectID, toolMD, run string
	platforms                                    []string
	files                                        map[string]string
}

func validToolName(name string) error {
	if len(name) > 64 || !toolNameRe.MatchString(name) {
		return fmt.Errorf("Names are lowercase words joined by hyphens")
	}
	return nil
}

func (h *Hub) validTool(in toolInput) error {
	if err := validToolName(in.name); err != nil {
		return err
	}
	if n := len(strings.TrimSpace(in.summary)); n < 1 || len(in.summary) > 200 {
		return fmt.Errorf("summary must contain 1–200 bytes")
	}
	switch in.scope {
	case "shared":
	case "project":
		if _, err := h.project(in.projectID); err != nil {
			return fmt.Errorf("a project tool needs an existing project")
		}
	default:
		return fmt.Errorf("scope must be shared or project")
	}
	if len(in.platforms) == 0 {
		return fmt.Errorf("pick at least one platform")
	}
	for _, p := range in.platforms {
		if p != "linux" && p != "macos" {
			return fmt.Errorf("platforms must be linux or macos")
		}
	}
	if len(in.toolMD) > maxToolMD {
		return fmt.Errorf("TOOL.md must be at most %d bytes", maxToolMD)
	}
	total := 0
	for n, c := range in.files {
		if n == "" || n == "." || n == ".." || strings.ContainsAny(n, `/\`) ||
			strings.Contains(n, "..") || strings.ContainsRune(n, 0) {
			return fmt.Errorf("invalid file name %q", n)
		}
		total += len(c)
	}
	if total > maxToolFiles {
		return fmt.Errorf("files must total at most %d bytes", maxToolFiles)
	}
	return nil
}

func normalPlatforms(p []string) []string {
	seen := map[string]bool{}
	out := []string{}
	for _, v := range p {
		if !seen[v] {
			seen[v] = true
			out = append(out, v)
		}
	}
	sort.Strings(out)
	return out
}

// writeTool creates the tool (version 1) or, when it exists, updates it. bump adds a version row.
func (h *Hub) writeTool(
	in toolInput,
	create, bump bool,
	note, detail, session string,
) (Tool, error) {
	if in.scope == "shared" {
		in.projectID = ""
	}
	in.platforms = normalPlatforms(in.platforms)
	if err := h.validTool(in); err != nil {
		return Tool{}, err
	}
	platforms, _ := json.Marshal(in.platforms)
	files := in.files
	if files == nil {
		files = map[string]string{}
	}
	filesJSON, _ := json.Marshal(files)
	h.mu.Lock()
	tx, err := h.db.Begin()
	if err != nil {
		h.mu.Unlock()
		return Tool{}, err
	}
	err = func() error {
		var exists int
		tx.QueryRow("SELECT COUNT(*) FROM tools WHERE name=?", in.name).Scan(&exists)
		if create {
			if exists > 0 {
				return fmt.Errorf("A tool named %s already exists", in.name)
			}
			if _, err := tx.Exec(
				"INSERT INTO tools(name,summary,scope,project_id,platforms,tool_md,run,files) "+
					"VALUES(?,?,?,?,?,?,?,?)",
				in.name, in.summary, in.scope, in.projectID, string(platforms), in.toolMD, in.run,
				string(filesJSON),
			); err != nil {
				return err
			}
			_, err := tx.Exec(
				"INSERT INTO tool_versions(name,version,note,detail,session_id) VALUES(?,1,?,?,?)",
				in.name, note, detail, session,
			)
			return err
		}
		if exists == 0 {
			return sql.ErrNoRows
		}
		if _, err := tx.Exec(
			"UPDATE tools SET summary=?,scope=?,project_id=?,platforms=?,tool_md=?,run=?,files=?,"+
				"updated_at=strftime('%Y-%m-%dT%H:%M:%SZ','now') WHERE name=?",
			in.summary, in.scope, in.projectID, string(platforms), in.toolMD, in.run,
			string(filesJSON), in.name,
		); err != nil {
			return err
		}
		if !bump {
			return nil
		}
		_, err := tx.Exec(
			"INSERT INTO tool_versions(name,version,note,detail,session_id) "+
				"SELECT ?,COALESCE(MAX(version),0)+1,?,?,? FROM tool_versions WHERE name=?",
			in.name, note, detail, session, in.name,
		)
		return err
	}()
	if err == nil {
		err = tx.Commit()
	} else {
		tx.Rollback()
	}
	h.mu.Unlock()
	if err != nil {
		return Tool{}, err
	}
	t, err := h.toolFull(in.name)
	if err != nil {
		return t, err
	}
	h.broadcast(proto.Message{Type: "tool.updated", ID: in.name})
	return t, nil
}

func (h *Hub) deleteTool(name string) error {
	h.mu.Lock()
	defer h.mu.Unlock()
	tx, err := h.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	res, err := tx.Exec("DELETE FROM tools WHERE name=?", name)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	for _, q := range []string{
		"DELETE FROM tool_versions WHERE name=?",
		"DELETE FROM tool_uses WHERE name=?",
	} {
		if _, err := tx.Exec(q, name); err != nil {
			return err
		}
	}
	if err := tx.Commit(); err != nil {
		return err
	}
	h.broadcast(proto.Message{Type: "tool.deleted", ID: name})
	return nil
}

func (h *Hub) recordToolUse(name, session string) {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.db.Exec("INSERT INTO tool_uses(name,session_id) VALUES(?,?)", name, session)
}

func toolSummaries(rows []toolRow) []ToolSummary {
	out := make([]ToolSummary, 0, len(rows))
	for _, r := range rows {
		out = append(out, r.ToolSummary)
	}
	return out
}

func (h *Hub) toolAPI(w http.ResponseWriter, r *http.Request) bool {
	parts := strings.Split(strings.TrimPrefix(r.URL.Path, "/api/"), "/")
	if parts[0] != "tools" || len(parts) > 4 {
		return false
	}
	for i := range parts {
		if u, err := url.PathUnescape(parts[i]); err == nil {
			parts[i] = u
		}
	}
	var result any
	var err error
	status := 200
	switch {
	case len(parts) == 1 && r.Method == "GET":
		var rows []toolRow
		if rows, err = h.toolRows(r.URL.Query().Get("project")); err == nil {
			result = toolSummaries(rows)
		}
	case len(parts) == 1 && r.Method == "POST":
		var body struct {
			Name      string   `json:"name"`
			Summary   string   `json:"summary"`
			Scope     string   `json:"scope"`
			ProjectID string   `json:"project_id"`
			Platforms []string `json:"platforms"`
			ToolMD    string   `json:"tool_md"`
		}
		if err = decode(w, r, &body); err == nil {
			result, err = h.writeTool(toolInput{
				name: body.Name, summary: body.Summary, scope: body.Scope,
				projectID: body.ProjectID, platforms: body.Platforms, toolMD: body.ToolMD,
				run: body.Name,
			}, true, true, "Created by hand", "", "")
			status = 201
		}
	case len(parts) == 2 && r.Method == "GET":
		result, err = h.toolFull(parts[1])
	case len(parts) == 4 && parts[2] == "files" && r.Method == "GET":
		var row toolRow
		if row, err = h.toolRow(parts[1]); err == nil {
			content, ok := row.files[parts[3]]
			if !ok {
				err = sql.ErrNoRows
			}
			result = map[string]string{"content": content}
		}
	case len(parts) == 2 && r.Method == "DELETE":
		if err = h.deleteTool(parts[1]); err == nil {
			result = map[string]bool{"ok": true}
		}
	case len(parts) == 2 && r.Method == "PATCH":
		result, err = h.patchTool(w, r, parts[1])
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

func (h *Hub) patchTool(w http.ResponseWriter, r *http.Request, name string) (Tool, error) {
	cur, err := h.toolRow(name)
	if err != nil {
		return Tool{}, err
	}
	var body struct {
		Summary   *string   `json:"summary"`
		Scope     *string   `json:"scope"`
		ProjectID *string   `json:"project_id"`
		Platforms *[]string `json:"platforms"`
		ToolMD    *string   `json:"tool_md"`
	}
	if err := decode(w, r, &body); err != nil {
		return Tool{}, err
	}
	in := toolInput{
		name: name, summary: cur.Summary, scope: cur.Scope, projectID: cur.ProjectID,
		platforms: cur.Platforms, toolMD: cur.toolMD, run: cur.run, files: cur.files,
	}
	bump := false
	if body.Summary != nil && *body.Summary != cur.Summary {
		in.summary, bump = *body.Summary, true
	}
	if body.ToolMD != nil && *body.ToolMD != cur.toolMD {
		in.toolMD, bump = *body.ToolMD, true
	}
	if body.Platforms != nil {
		in.platforms = *body.Platforms
		if strings.Join(normalPlatforms(*body.Platforms), ",") !=
			strings.Join(normalPlatforms(cur.Platforms), ",") {
			bump = true
		}
	}
	if body.Scope != nil {
		in.scope = *body.Scope
	}
	if body.ProjectID != nil {
		in.projectID = *body.ProjectID
	}
	// A scope-only change does not add a version.
	return h.writeTool(in, false, bump, "Edited by hand", "", "")
}

// toolVisible reports whether a chat in project may see the tool.
func toolVisible(t toolRow, project string) bool {
	return t.Scope == "shared" || t.ProjectID == project
}

// savedTool is what save_tool answers: the tool plus a reminder that the repo is its source.
type savedTool struct {
	Tool
	Reminder string `json:"reminder"`
}

func repoToolReminder(name string) string {
	return "Also commit this change to tools/" + name + "/ in the Mordecai repo (TOOL.md, " +
		"tool.json and the script files); the repo copy is the source of truth, and a later " +
		"repo change replaces this saved version."
}

func (h *Hub) toolCall(s Session, method string, raw json.RawMessage) (any, error) {
	var p struct {
		Name      string            `json:"name"`
		Summary   string            `json:"summary"`
		Scope     string            `json:"scope"`
		Platforms []string          `json:"platforms"`
		ToolMD    string            `json:"tool_md"`
		Run       string            `json:"run"`
		Files     map[string]string `json:"files"`
		Note      string            `json:"note"`
		Detail    string            `json:"detail"`
	}
	if len(raw) > 0 {
		if err := json.Unmarshal(raw, &p); err != nil {
			return nil, err
		}
	}
	switch method {
	case "list_tools":
		rows, err := h.toolRows(s.ProjectID)
		if err != nil {
			return nil, err
		}
		out := []map[string]any{}
		for _, t := range rows {
			out = append(out, map[string]any{
				"name": t.Name, "summary": t.Summary, "scope": t.Scope,
				"platforms": t.Platforms, "run": t.run, "version": t.Version,
			})
		}
		return out, nil
	case "get_tool":
		cur, err := h.toolRow(p.Name)
		if err != nil || !toolVisible(cur, s.ProjectID) {
			return nil, fmt.Errorf("no tool named %s", p.Name)
		}
		h.recordToolUse(cur.Name, s.ID)
		return map[string]any{
			"name": cur.Name, "summary": cur.Summary, "scope": cur.Scope,
			"platforms": cur.Platforms, "version": cur.Version, "tool_md": cur.toolMD,
			"run": cur.run, "files": cur.files,
		}, nil
	case "save_tool":
		if p.Scope != "" && p.Scope != "project" && p.Scope != "shared" {
			return nil, fmt.Errorf("scope must be project or shared")
		}
		in := toolInput{
			name: p.Name, summary: p.Summary, scope: p.Scope, projectID: s.ProjectID,
			platforms: p.Platforms, toolMD: p.ToolMD, run: p.Run, files: p.Files,
		}
		if in.scope == "" {
			in.scope = "project"
		}
		note := strings.TrimSpace(p.Note)
		cur, err := h.toolRow(p.Name)
		switch {
		case err == sql.ErrNoRows:
			if in.platforms == nil {
				in.platforms = []string{"linux", "macos"}
			}
			if note == "" {
				note = "First version"
			}
			t, err := h.writeTool(in, true, true, note, p.Detail, s.ID)
			return savedTool{t, repoToolReminder(p.Name)}, err
		case err != nil:
			return nil, err
		case !toolVisible(cur, s.ProjectID):
			return nil, fmt.Errorf("no tool named %s", p.Name)
		}
		// Pulling a shared tool into one project would hide it from every other project;
		// only the user does that, from the Toolbox.
		if cur.Scope == "shared" && p.Scope == "project" {
			return nil, fmt.Errorf(
				"%s is shared; only the user can move it into one project",
				p.Name,
			)
		}
		if p.Scope == "" {
			in.scope, in.projectID = cur.Scope, cur.ProjectID
		}
		if in.summary == "" {
			in.summary = cur.Summary
		}
		if in.platforms == nil {
			in.platforms = cur.Platforms
		}
		if in.toolMD == "" {
			in.toolMD = cur.toolMD
		}
		if in.run == "" {
			in.run = cur.run
		}
		if in.files == nil {
			in.files = cur.files
		}
		if note == "" {
			note = "Updated"
		}
		t, err := h.writeTool(in, false, true, note, p.Detail, s.ID)
		return savedTool{t, repoToolReminder(p.Name)}, err
	}
	return nil, fmt.Errorf("unknown hub method")
}

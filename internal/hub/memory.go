package hub

import (
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"log"
	"path/filepath"
	"regexp"
	"sort"
	"strings"

	"github.com/example/switchboard/internal/proto"
)

type Memory struct {
	UpstreamHash     string   `json:"-"`
	ID               string   `json:"id"`
	ProjectID        string   `json:"project_id"`
	WorkstreamID     string   `json:"workstream_id"`
	SessionID        string   `json:"session_id"`
	Scope            string   `json:"scope"`
	Kind             string   `json:"kind"`
	Title            string   `json:"title"`
	CLIName          string   `json:"cli_name"`
	BodyMD           string   `json:"body_md"`
	Source           string   `json:"source"`
	SourceSessionIDs []string `json:"source_session_ids"`
	SourcePath       string   `json:"source_path"`
	Pinned           bool     `json:"pinned"`
	Enabled          bool     `json:"enabled"`
	Confidence       float64  `json:"confidence"`
	CreatedAt        string   `json:"created_at"`
	UpdatedAt        string   `json:"updated_at"`
	Hash             string   `json:"hash"`
	UserEdited       bool     `json:"user_edited"`
	UpdatedUpstream  bool     `json:"updated_upstream"`
	UseCount         int      `json:"use_count"`
	LastUsedAt       string   `json:"last_used_at"`
	SimilarIDs       []string `json:"similar_ids"`
	ConflictIDs      []string `json:"conflict_ids"`
}
type Role struct {
	ID               string   `json:"id"`
	ProjectID        string   `json:"project_id"`
	Name             string   `json:"name"`
	Description      string   `json:"description"`
	InstructionsMD   string   `json:"instructions_md"`
	WorkstreamIDs    []string `json:"workstream_ids"`
	IsProjectDefault bool     `json:"is_project_default"`
	Source           string   `json:"source"`
	Enabled          bool     `json:"enabled"`
	CreatedAt        string   `json:"created_at"`
	UpdatedAt        string   `json:"updated_at"`
}

var secretPatterns = []*regexp.Regexp{
	regexp.MustCompile(
		`(?is)-----BEGIN [A-Z ]*PRIVATE KEY-----.*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)`,
	),
	credentialPattern,
	regexp.MustCompile(`(?i)\b[a-z][a-z0-9+.-]*://[^\s/@:]*:[^\s/@]+@`),
	regexp.MustCompile(
		`(?i)(?:["']?\b(?:[a-z0-9_-]*(?:password|passwd|pwd|token|secret|api[_-]?key|access[_-]?key|` +
			`authorization)[a-z0-9_-]*)["']?\s*[:=]\s*)` +
			`(?:"[^"\r\n]*"|'[^'\r\n]*'|[^\s,;\r\n]+)`,
	),
	regexp.MustCompile(`(?i)\b[^\s:@/]+:[^\s@]+@(?:tcp|unix)\([^)]*\)`),
	regexp.MustCompile(`(?i)\bBearer\s+[a-z0-9._~+/-]+=*`),
}

func scrubMemory(s string) string {
	for _, re := range secretPatterns {
		s = re.ReplaceAllString(s, "[REDACTED]")
	}
	return s
}
func memoryHash(kind, body string) string {
	v := sha256.Sum256([]byte(kind + "\n" + strings.TrimSpace(body)))
	return hex.EncodeToString(v[:])
}
func validKind(k string) bool {
	return strings.Contains(
		"|preference|rule|fact|gotcha|procedure|reference|person|environment|",
		"|"+k+"|",
	) &&
		k != ""
}
func (h *Hub) validateRole(project, id string) error {
	if id == "" {
		return nil
	}
	var p string
	if err := h.db.QueryRow("SELECT project_id FROM roles WHERE id=?", id).Scan(&p); err != nil {
		return err
	}
	if p != project {
		return fmt.Errorf("role outside project")
	}
	return nil
}

// liveSourceSessions drops source chats that were deleted since the memory was learned, so
// the memory stays editable; validateMemoryScope still rejects chats from another project.
func (h *Hub) liveSourceSessions(ids []string) []string {
	out := []string{}
	for _, id := range ids {
		if _, err := h.session(id); err != sql.ErrNoRows {
			out = append(out, id)
		}
	}
	return out
}

// deleteMemory removes a memory. A deleted chat note is also remembered as dismissed, because
// the memory refresh rebuilds chat notes from each chat's analysis and would bring it back.
func (h *Hub) deleteMemory(m Memory) error {
	tx, err := h.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err = tx.Exec("DELETE FROM memories WHERE id=?", m.ID); err != nil {
		return err
	}
	if m.Scope == "chat" {
		if _, err = tx.Exec(
			`INSERT OR IGNORE INTO memory_dismissed(project_id,session_id,hash,at)
			VALUES(?,?,?,?)`,
			m.ProjectID, m.SessionID, m.Hash, now(),
		); err != nil {
			return err
		}
	}
	return tx.Commit()
}

// chatNoteDismissed reports whether someone deleted this chat note before.
func (h *Hub) chatNoteDismissed(project, session, kind, body string) bool {
	var n int
	h.db.QueryRow(
		"SELECT COUNT(*) FROM memory_dismissed WHERE project_id=? AND session_id=? AND hash=?",
		project, session, memoryHash(kind, scrubMemory(strings.TrimSpace(body))),
	).Scan(&n)
	return n > 0
}

func (h *Hub) validateMemoryScope(m Memory) error {
	if _, err := h.project(m.ProjectID); err != nil {
		return err
	}
	switch m.Scope {
	case "project":
		if m.WorkstreamID != "" || m.SessionID != "" {
			return fmt.Errorf("project scope cannot have a workstream or chat")
		}
	case "workstream":
		var p string
		if m.WorkstreamID == "" || m.SessionID != "" {
			return fmt.Errorf("workstream scope requires only workstream_id")
		}
		if err := h.db.QueryRow(
			"SELECT project_id FROM workstreams WHERE id=?",
			m.WorkstreamID,
		).Scan(&p); err != nil {
			return err
		}
		if p != m.ProjectID {
			return fmt.Errorf("workstream outside project")
		}
	case "chat":
		s, err := h.session(m.SessionID)
		if err != nil {
			return err
		}
		if s.ProjectID != m.ProjectID {
			return fmt.Errorf("chat outside project")
		}
		if m.WorkstreamID != "" {
			return fmt.Errorf("chat scope uses session_id only")
		}
	default:
		return fmt.Errorf("invalid memory scope")
	}
	for _, id := range m.SourceSessionIDs {
		s, err := h.session(id)
		if err != nil {
			return err
		}
		if s.ProjectID != m.ProjectID {
			return fmt.Errorf("source chat outside project")
		}
	}
	return nil
}
func (h *Hub) saveMemory(m Memory, user bool) (Memory, error) {
	h.knowledgeJobs.memoryMu.Lock()
	defer h.knowledgeJobs.memoryMu.Unlock()
	if !validKind(m.Kind) {
		return m, fmt.Errorf("invalid memory kind")
	}
	m.SourceSessionIDs = h.liveSourceSessions(m.SourceSessionIDs)
	if err := h.validateMemoryScope(m); err != nil {
		return m, err
	}
	m.Title = scrubMemory(strings.TrimSpace(m.Title))
	m.BodyMD = scrubMemory(strings.TrimSpace(m.BodyMD))
	m.SourcePath = scrubMemory(m.SourcePath)
	m.CLIName = scrubMemory(m.CLIName)
	if m.Title == "" || len(m.Title) > 240 || m.BodyMD == "" || len(m.BodyMD) > 256<<10 {
		return m, fmt.Errorf("memory needs a title (1–240 bytes) and body (1–262144 bytes)")
	}
	if m.Confidence < 0 || m.Confidence > 1 {
		return m, fmt.Errorf("confidence must be between 0 and 1")
	}
	if m.SourceSessionIDs == nil {
		m.SourceSessionIDs = []string{}
	}
	m.SourceSessionIDs = unique(m.SourceSessionIDs)
	if m.Source == "" {
		m.Source = "user"
	}
	if user {
		m.UserEdited = true
	}
	m.Hash = memoryHash(m.Kind, m.BodyMD)
	if m.SourcePath != "" {
		m.UpstreamHash = memoryHash(m.Kind+"|"+m.Title, m.BodyMD)
	}
	if m.ID == "" {
		if m.SourcePath != "" {
			h.db.QueryRow(
				"SELECT id FROM memories WHERE project_id=? AND source_path=?",
				m.ProjectID,
				m.SourcePath,
			).Scan(&m.ID)
		} else {
			h.db.QueryRow(
				`SELECT id FROM memories
				WHERE project_id=? AND scope=? AND workstream_id=? AND session_id=? AND hash=?
				AND source_path=''`,
				m.ProjectID,
				m.Scope,
				m.WorkstreamID,
				m.SessionID,
				m.Hash,
			).Scan(&m.ID)
		}
	}
	if m.ID != "" {
		old, err := h.memory(m.ID)
		if err != nil {
			return m, err
		}
		if old.ProjectID != m.ProjectID {
			return m, fmt.Errorf("memory outside project")
		}
		if !user && (old.UserEdited || old.Source == "user") {
			if m.Source == "cli" && old.Source == "cli" && old.CLIName != m.CLIName {
				if _, err = h.db.Exec(
					"UPDATE memories SET cli_name=? WHERE id=?",
					m.CLIName,
					old.ID,
				); err != nil {
					return old, err
				}
				old.CLIName = m.CLIName
				h.memoryPush(old.ProjectID, false)
			}
			if old.UpstreamHash != m.UpstreamHash {
				_, err = h.db.Exec(
					"UPDATE memories SET updated_upstream=1,upstream_hash=? WHERE id=?",
					m.UpstreamHash,
					old.ID,
				)
				if err == nil {
					old.UpdatedUpstream = true
					h.memoryPush(old.ProjectID, false)
				}
			}
			return old, err
		}
		if !user && m.SourcePath == "" {
			m.SourceSessionIDs = h.liveSourceSessions(
				unique(append(old.SourceSessionIDs, m.SourceSessionIDs...)),
			)
		}
		if user {
			m.UpstreamHash = old.UpstreamHash
			m.UpdatedUpstream = false
		}
		m.CreatedAt = old.CreatedAt
	} else {
		m.ID = newID()
		m.CreatedAt = now()
	}
	m.UpdatedAt = now()
	_, err := h.db.Exec(
		`INSERT INTO memories(
			id,project_id,workstream_id,session_id,scope,kind,title,body_md,source,
			source_session_ids,source_path,pinned,enabled,confidence,created_at,updated_at,hash,
			user_edited,updated_upstream,upstream_hash,cli_name
		)
		VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
		ON CONFLICT(id) DO UPDATE SET
			workstream_id=excluded.workstream_id,
			session_id=excluded.session_id,
			scope=excluded.scope,
			kind=excluded.kind,
			title=excluded.title,
			body_md=excluded.body_md,
			source=excluded.source,
			source_session_ids=excluded.source_session_ids,
			source_path=excluded.source_path,
			pinned=excluded.pinned,
			enabled=excluded.enabled,
			confidence=excluded.confidence,
			updated_at=excluded.updated_at,
			hash=excluded.hash,
			user_edited=excluded.user_edited,
			updated_upstream=excluded.updated_upstream,
			upstream_hash=excluded.upstream_hash,
			cli_name=excluded.cli_name`,
		m.ID,
		m.ProjectID,
		m.WorkstreamID,
		m.SessionID,
		m.Scope,
		m.Kind,
		m.Title,
		m.BodyMD,
		m.Source,
		string(proto.Raw(m.SourceSessionIDs)),
		m.SourcePath,
		m.Pinned,
		m.Enabled,
		m.Confidence,
		m.CreatedAt,
		m.UpdatedAt,
		m.Hash,
		m.UserEdited,
		m.UpdatedUpstream,
		m.UpstreamHash,
		m.CLIName,
	)
	if err == nil {
		h.memoryPush(m.ProjectID, false)
	}
	return m, err
}

const memoryCols = "id,project_id,workstream_id,session_id,scope,kind,title,body_md,source," +
	"source_session_ids,source_path,pinned,enabled,confidence,created_at,updated_at,hash," +
	"user_edited,updated_upstream,upstream_hash,cli_name,use_count,last_used_at"

func scanMemory(row interface{ Scan(...any) error }) (Memory, error) {
	m := Memory{SimilarIDs: []string{}, ConflictIDs: []string{}}
	var ids string
	err := row.Scan(
		&m.ID,
		&m.ProjectID,
		&m.WorkstreamID,
		&m.SessionID,
		&m.Scope,
		&m.Kind,
		&m.Title,
		&m.BodyMD,
		&m.Source,
		&ids,
		&m.SourcePath,
		&m.Pinned,
		&m.Enabled,
		&m.Confidence,
		&m.CreatedAt,
		&m.UpdatedAt,
		&m.Hash,
		&m.UserEdited,
		&m.UpdatedUpstream,
		&m.UpstreamHash,
		&m.CLIName,
		&m.UseCount,
		&m.LastUsedAt,
	)
	json.Unmarshal([]byte(ids), &m.SourceSessionIDs)
	return m, err
}

// touchMemories counts a deliberate agent use. Injection at chat start does not count.
func (h *Hub) touchMemories(ids []string) {
	if len(ids) == 0 {
		return
	}
	marks := strings.TrimSuffix(strings.Repeat("?,", len(ids)), ",")
	args := []any{now()}
	for _, id := range ids {
		args = append(args, id)
	}
	if _, err := h.db.Exec(
		"UPDATE memories SET use_count=use_count+1,last_used_at=? WHERE id IN ("+marks+")", args...,
	); err != nil {
		log.Printf("touch memories: %v", err)
	}
}
func (h *Hub) memory(id string) (Memory, error) {
	return scanMemory(h.db.QueryRow("SELECT "+memoryCols+" FROM memories WHERE id=?", id))
}
func (h *Hub) memories(project, scope, ws, session, q string) ([]Memory, error) {
	query := "SELECT " + memoryCols + " FROM memories WHERE project_id=?"
	args := []any{project}
	for _, f := range []struct{ k, v string }{
		{"scope", scope},
		{"workstream_id", ws},
		{"session_id", session},
	} {
		if f.v != "" {
			query += " AND " + f.k + "=?"
			args = append(args, f.v)
		}
	}
	if len(q) > 1000 {
		return nil, fmt.Errorf("query exceeds 1000 bytes")
	}
	if strings.TrimSpace(q) != "" {
		query += " AND id IN (SELECT id FROM memories_fts WHERE memories_fts MATCH ?)"
		args = append(args, `"`+strings.ReplaceAll(q, `"`, `""`)+`"`)
	}
	rows, err := h.reader().Query(query+" ORDER BY pinned DESC,updated_at DESC,id", args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Memory{}
	for rows.Next() {
		m, e := scanMemory(rows)
		if e != nil {
			return nil, e
		}
		out = append(out, m)
	}
	return out, rows.Err()
}
func (h *Hub) roles(project string) ([]Role, error) {
	rows, err := h.db.Query(
		`SELECT id,project_id,name,description,instructions_md,workstream_ids,is_project_default,
			source,enabled,created_at,updated_at
		FROM roles WHERE project_id=?
		ORDER BY updated_at DESC,id`,
		project,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Role{}
	for rows.Next() {
		var r Role
		var ids string
		if err = rows.Scan(
			&r.ID,
			&r.ProjectID,
			&r.Name,
			&r.Description,
			&r.InstructionsMD,
			&ids,
			&r.IsProjectDefault,
			&r.Source,
			&r.Enabled,
			&r.CreatedAt,
			&r.UpdatedAt,
		); err != nil {
			return nil, err
		}
		json.Unmarshal([]byte(ids), &r.WorkstreamIDs)
		out = append(out, r)
	}
	return out, rows.Err()
}
func (h *Hub) role(id string) (Role, error) {
	var p string
	if err := h.db.QueryRow("SELECT project_id FROM roles WHERE id=?", id).Scan(&p); err != nil {
		return Role{}, err
	}
	roles, err := h.roles(p)
	for _, r := range roles {
		if r.ID == id {
			return r, err
		}
	}
	return Role{}, sql.ErrNoRows
}
func (h *Hub) saveRole(r Role, user bool) (Role, error) {
	h.knowledgeJobs.memoryMu.Lock()
	defer h.knowledgeJobs.memoryMu.Unlock()
	if _, err := h.project(r.ProjectID); err != nil {
		return r, err
	}
	r.Name = scrubMemory(strings.TrimSpace(r.Name))
	r.Description = scrubMemory(r.Description)
	r.InstructionsMD = scrubMemory(strings.TrimSpace(r.InstructionsMD))
	if r.Name == "" || len(r.Name) > 120 || r.InstructionsMD == "" ||
		len(r.InstructionsMD) > 16384 ||
		len(r.Description) > 4000 {
		return r, fmt.Errorf("invalid role name or instructions")
	}
	if r.WorkstreamIDs == nil {
		r.WorkstreamIDs = []string{}
	}
	r.WorkstreamIDs = unique(r.WorkstreamIDs)
	for _, id := range r.WorkstreamIDs {
		if err := h.validateMemoryScope(
			Memory{ProjectID: r.ProjectID, Scope: "workstream", WorkstreamID: id},
		); err != nil {
			return r, err
		}
	}
	if r.ID != "" {
		old, err := h.role(r.ID)
		if err != nil {
			return r, err
		}
		if old.ProjectID != r.ProjectID {
			return r, fmt.Errorf("role outside project")
		}
		if !user && old.Source == "user" {
			return old, nil
		}
		r.CreatedAt = old.CreatedAt
	} else {
		r.ID = newID()
		r.CreatedAt = now()
	}
	if !user {
		existing, err := h.roles(r.ProjectID)
		if err != nil {
			return r, err
		}
		for _, old := range existing {
			if old.Source != "user" {
				continue
			}
			if old.IsProjectDefault && old.Enabled {
				r.IsProjectDefault = false
			}
			for _, occupied := range old.WorkstreamIDs {
				filtered := []string{}
				for _, id := range r.WorkstreamIDs {
					if id != occupied {
						filtered = append(filtered, id)
					}
				}
				r.WorkstreamIDs = filtered
			}
		}
	}
	if user {
		r.Source = "user"
	}
	if r.Source == "" {
		r.Source = "generated"
	}
	r.UpdatedAt = now()
	tx, err := h.db.Begin()
	if err != nil {
		return r, err
	}
	defer tx.Rollback()
	if r.Enabled && r.IsProjectDefault {
		if _, err = tx.Exec(
			"UPDATE roles SET is_project_default=0 WHERE project_id=? AND id<>?",
			r.ProjectID,
			r.ID,
		); err != nil {
			return r, err
		}
	}
	if r.Enabled {
		for _, id := range r.WorkstreamIDs {
			if _, err = tx.Exec(
				`UPDATE roles SET workstream_ids=COALESCE(
					(SELECT json_group_array(value) FROM json_each(roles.workstream_ids) WHERE value<>?),
					'[]'
				)
				WHERE project_id=? AND id<>?`,
				id,
				r.ProjectID,
				r.ID,
			); err != nil {
				return r, err
			}
		}
	}
	_, err = tx.Exec(
		`INSERT INTO roles(
			id,project_id,name,description,instructions_md,workstream_ids,is_project_default,source,
			enabled,created_at,updated_at
		)
		VALUES(?,?,?,?,?,?,?,?,?,?,?)
		ON CONFLICT(id) DO UPDATE SET
			name=excluded.name,
			description=excluded.description,
			instructions_md=excluded.instructions_md,
			workstream_ids=excluded.workstream_ids,
			is_project_default=excluded.is_project_default,
			source=excluded.source,
			enabled=excluded.enabled,
			updated_at=excluded.updated_at`,
		r.ID,
		r.ProjectID,
		r.Name,
		r.Description,
		r.InstructionsMD,
		string(proto.Raw(r.WorkstreamIDs)),
		r.IsProjectDefault,
		r.Source,
		r.Enabled,
		r.CreatedAt,
		r.UpdatedAt,
	)
	if err == nil {
		err = tx.Commit()
	}
	if err == nil {
		h.memoryPush(r.ProjectID, true)
	}
	return r, err
}
func (h *Hub) memoryPush(project string, roles bool) {
	kind := "memory.updated"
	if roles {
		kind = "roles.updated"
	}
	h.mu.Lock()
	h.broadcast(proto.Message{Type: kind, ProjectID: project})
	h.mu.Unlock()
}
func (h *Hub) remember(s Session, scope, kind, text string) (Memory, error) {
	if kind == "" {
		kind = "fact"
	}
	m := Memory{
		ProjectID:        s.ProjectID,
		Scope:            scope,
		Kind:             kind,
		Title:            clip(strings.SplitN(strings.TrimSpace(text), "\n", 2)[0], 120),
		BodyMD:           text,
		Source:           "tool",
		SourceSessionIDs: []string{s.ID},
		Enabled:          true,
		Confidence:       1,
	}
	if scope == "workstream" {
		m.WorkstreamID = s.WorkstreamID
	}
	if scope == "chat" {
		m.SessionID = s.ID
	}
	m, err := h.saveMemory(m, false)
	if err == nil {
		err = h.writeKnowledge(s.ProjectID)
	}
	return m, err
}

// rememberResult returns the saved memory, plus near-duplicates when there are any.
func (h *Hub) rememberResult(s Session, scope, kind, text string) (any, error) {
	m, err := h.remember(s, scope, kind, text)
	if err != nil {
		return m, err
	}
	m.SimilarIDs, m.ConflictIDs = []string{}, []string{}
	similar := []map[string]string{}
	if flags := h.memoryFlags(m.ProjectID)[m.ID]; len(flags.Similar) > 0 {
		for _, id := range flags.Similar {
			if other, e := h.memory(id); e == nil {
				similar = append(similar, map[string]string{"id": id, "title": other.Title})
			}
		}
	}
	if len(similar) == 0 {
		return m, nil
	}
	return struct {
		Memory
		Similar []map[string]string `json:"similar"`
		Hint    string              `json:"hint"`
	}{m, similar, "Looks like an existing memory; prefer update_memory on it and forget this one."}, nil
}

type InjectionScope struct {
	Scope      string   `json:"scope"`
	Name       string   `json:"name"`
	Included   int      `json:"included"`
	Omitted    int      `json:"omitted"`
	OmittedIDs []string `json:"omitted_ids"`
}

type Injection struct {
	Scopes    []InjectionScope `json:"scopes"`
	RoleID    string           `json:"role_id"`
	MemoryIDs []string         `json:"memory_ids"`
	Bytes     int              `json:"bytes"`
	Text      string           `json:"text"`
}

func (h *Hub) memoryContext(s Session) (Injection, error) {
	out := Injection{MemoryIDs: []string{}, Scopes: []InjectionScope{}}
	if s.ID != "" {
		latest, err := h.session(s.ID)
		if err != nil {
			return out, err
		}
		s = latest
	}
	if s.MemoryOff {
		return out, nil
	}
	roles, err := h.roles(s.ProjectID)
	if err != nil {
		return out, err
	}
	var selected *Role
	for i := range roles {
		r := &roles[i]
		if !r.Enabled {
			continue
		}
		if r.ID == s.RoleID {
			selected = r
			break
		}

		for _, ws := range r.WorkstreamIDs {
			if ws == s.WorkstreamID && ws != "" {
				selected = r
				break
			}
		}
		if selected == nil && r.IsProjectDefault {
			selected = r
		}
	}
	if selected == nil || selected.ID != s.RoleID {
		for i := range roles {
			r := &roles[i]
			if !r.Enabled {
				continue
			}
			for _, id := range r.WorkstreamIDs {
				if id == s.WorkstreamID && id != "" {
					selected = r
					break
				}
			}
		}
	}
	var b strings.Builder
	if selected != nil {
		out.RoleID = selected.ID
		b.WriteString(roleText(selected.Name, selected.InstructionsMD))
	}
	memories, err := h.memories(s.ProjectID, "", "", "", "")
	if err != nil {
		return out, err
	}
	wsname := "Workstream"
	if s.WorkstreamID != "" {
		h.db.QueryRow("SELECT name FROM workstreams WHERE id=?", s.WorkstreamID).Scan(&wsname)
	}
	var terms []string
	json.Unmarshal(s.TicketKeys, &terms)
	terms = append(terms, filepath.Base(s.Cwd))
	if project, e := h.project(s.ProjectID); e == nil {
		var roots []string
		json.Unmarshal(project.ImportRoots, &roots)
		if len(roots) == 0 {
			roots = []string{project.DefaultCwd}
		}
		if _, repo := repoName(s.Cwd, roots); repo != "" {
			terms = append(terms, filepath.Base(repo))
		}
	}
	if s.WorkstreamID != "" {
		terms = append(terms, wsname)
	}
	relevant := func(m Memory) bool {
		text := strings.ToLower(m.Title + " " + m.BodyMD)
		for _, term := range terms {
			if term != "" && term != "." && strings.Contains(text, strings.ToLower(term)) {
				return true
			}
		}
		return false
	}
	priority := map[string]int{
		"rule":        0,
		"preference":  0,
		"gotcha":      1,
		"procedure":   2,
		"environment": 3,
		"reference":   4,
		"person":      5,
		"fact":        6,
	}
	sort.SliceStable(memories, func(i, j int) bool {
		a, c := memories[i], memories[j]
		if a.Pinned != c.Pinned {
			return a.Pinned
		}
		if priority[a.Kind] != priority[c.Kind] {
			return priority[a.Kind] < priority[c.Kind]
		}
		if relevant(a) != relevant(c) {
			return relevant(a)
		}
		if fa, fc := memoryFreshness(a), memoryFreshness(c); fa != fc {
			return fa > fc
		}
		return a.UseCount > c.UseCount
	})
	memories = append(memories, h.youAsMemories("WHERE status='active' AND enabled=1")...)
	shares := []int{youShare, 3500, 2500, 2000}
	carry := max(0, 2000-b.Len())
	for index, scope := range []string{"you", "project", "workstream", "chat"} {
		name := "Project"
		if scope == "you" {
			name = "About you"
		}
		if scope == "workstream" {
			name = wsname
		}
		if scope == "chat" {
			name = "This chat"
		}
		stats := InjectionScope{Scope: scope, Name: name, OmittedIDs: []string{}}
		header := "\n# " + name + " memory\n"
		if scope == "you" {
			header = "\n# About you\n"
		}
		if scope == "chat" {
			header = "\n# This chat's memory\n"
		}
		available := shares[index] + carry
		used := 0
		for _, m := range memories {
			if !m.Enabled || m.Scope != scope {
				continue
			}
			if scope == "workstream" && (s.WorkstreamID == "" || m.WorkstreamID != s.WorkstreamID) {
				continue
			}
			if scope == "chat" && (s.ID == "" || m.SessionID != s.ID) {
				continue
			}
			entry := memoryExcerpt("- **"+m.Title+"** ("+m.Kind+"): "+m.BodyMD, m.ID, 899) + "\n"
			prefix := ""
			if stats.Included == 0 {
				prefix = header
			}
			if used+len(prefix)+len(entry) > available {
				stats.Omitted++
				stats.OmittedIDs = append(stats.OmittedIDs, m.ID)
				continue
			}
			b.WriteString(prefix + entry)
			used += len(prefix) + len(entry)
			stats.Included++
			out.MemoryIDs = append(out.MemoryIDs, m.ID)
		}
		carry = available - used
		out.Scopes = append(out.Scopes, stats)
	}
	out.Text = b.String()
	out.Bytes = len(out.Text)
	return out, nil
}

// roleCap bounds the role in the injection. Long roles end at a whole line, never
// mid-sentence, so a reader can tell the role ends there.
const roleCap = 8000

func roleText(name, instructions string) string {
	text := "# Role: " + name + "\n" + instructions
	if len(text) > roleCap {
		text = clip(text, roleCap)
		if cut := strings.LastIndex(text, "\n"); cut > 0 {
			text = text[:cut]
		}
		text += "\n(Role shortened; read the full role in Memory → Roles.)"
	}
	return text + "\n\n"
}

func scrubMemoryJSON(value any) string {
	var tree any
	if json.Unmarshal(proto.Raw(value), &tree) != nil {
		return "{}"
	}
	var walk func(any) any
	walk = func(v any) any {
		switch x := v.(type) {
		case string:
			return scrubMemory(x)
		case []any:
			for i := range x {
				x[i] = walk(x[i])
			}
		case map[string]any:
			for key, v := range x {
				x[key] = walk(v)
			}
		}
		return v
	}
	return string(proto.Raw(walk(tree)))
}

func memoryExcerpt(text, id string, limit int) string {
	if len(text) <= limit {
		return text
	}
	suffix := "… (full text: memory id " + id + ", use the switchboard `read_memory` tool)"
	head := clip(text, limit-len(suffix))
	boundary := strings.LastIndex(head, "\n")
	for _, sep := range []string{". ", "! ", "? "} {
		if at := strings.LastIndex(head, sep); at > boundary {
			boundary = at + 1
		}
	}
	if boundary > 0 {
		head = head[:boundary]
	}
	return strings.TrimSpace(head) + suffix
}

// agentMemory loads a memory an agent may rewrite or delete: one in its project that the user
// didn't write, pin or edit, and that isn't mirrored from a CLI memory file.
func (h *Hub) agentMemory(s Session, id string) (Memory, error) {
	m, err := h.memory(id)
	if err != nil {
		return m, err
	}
	switch {
	case m.ProjectID != s.ProjectID:
		return m, fmt.Errorf("memory outside project")
	case m.Pinned || m.UserEdited || m.Source == "user":
		return m, fmt.Errorf("the user wrote, edited or pinned this memory; ask them to change it")
	case m.SourcePath != "":
		return m, fmt.Errorf(
			"this memory mirrors the file %s; edit or delete that file",
			m.SourcePath,
		)
	}
	return m, nil
}

func (h *Hub) updateMemoryTool(s Session, id, title, text string) (Memory, error) {
	m, err := h.agentMemory(s, id)
	if err != nil {
		return m, err
	}
	text = strings.TrimSpace(text)
	if text == "" {
		return m, fmt.Errorf("text required")
	}
	if title = strings.TrimSpace(title); title == "" {
		title = clip(strings.SplitN(text, "\n", 2)[0], 120)
	}
	m.Title, m.BodyMD = title, text
	m.SourceSessionIDs = append(m.SourceSessionIDs, s.ID)
	if m, err = h.saveMemory(m, false); err != nil {
		return m, err
	}
	h.touchMemories([]string{m.ID})
	return m, h.writeKnowledge(s.ProjectID)
}

func (h *Hub) forgetMemoryTool(s Session, id string) (map[string]bool, error) {
	m, err := h.agentMemory(s, id)
	if err != nil {
		return nil, err
	}
	if err = h.deleteMemory(m); err != nil {
		return nil, err
	}
	h.memoryPush(s.ProjectID, false)
	return map[string]bool{"ok": true}, h.writeKnowledge(s.ProjectID)
}

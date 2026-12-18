package hub

import (
	"context"
	"crypto/sha256"
	"database/sql"
	_ "embed"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"path/filepath"
	"strings"
	"time"

	"github.com/example/switchboard/internal/proto"
)

//go:embed memory_schema.json
var memorySchema json.RawMessage

//go:embed prompts/memory.md
var memoryPrompt string

// startMemory generates memories from chat analyses. Automatic runs skip the workstreams whose
// analyses haven't changed since they were last read; refreshAll (asked for by hand) reads all.
func (h *Hub) startMemory(project string, refreshAll bool) (Job, error) {
	return h.startMemoryJob(
		project,
		"memory",
		"",
		func(ctx context.Context, p Project, j *Job) error {
			return h.generateMemory(ctx, p, j, refreshAll)
		},
	)
}
func (h *Hub) startMemoryImport(project, agent string) (Job, error) {
	return h.startMemoryJob(
		project,
		"memory_import",
		agent,
		func(ctx context.Context, p Project, j *Job) error {
			n, err := h.importCLIMemory(ctx, p, agent)
			j.Total = n
			j.Done = n
			return err
		},
	)
}

func (h *Hub) startMemoryJob(
	project, kind, agent string,
	run func(context.Context, Project, *Job) error,
) (Job, error) {
	p, err := h.project(project)
	if err != nil {
		return Job{}, err
	}
	k := &h.knowledgeJobs
	k.mu.Lock()
	for _, j := range k.jobs {
		if j.ProjectID == project && j.Kind == kind &&
			(j.Status == "running" || j.Status == "paused") {
			k.mu.Unlock()
			return j, nil
		}
	}
	if k.ctx == nil || k.ctx.Err() != nil {
		k.mu.Unlock()
		return Job{}, fmt.Errorf("hub closing")
	}
	j := Job{
		CreatedAt: time.Now().UTC().Format(time.RFC3339Nano),
		created:   time.Now().UnixNano(),
		ID:        newID(),
		Kind:      kind,
		ProjectID: project,
		Status:    "running",
	}
	k.jobs[j.ID] = j
	k.wg.Add(1)
	k.mu.Unlock()
	h.publishJob(j)
	go func(j Job) {
		defer k.wg.Done()
		err := run(context.WithValue(k.ctx, usageJobID{}, j.ID), p, &j)
		if kind == "memory" {
			k.mu.Lock()
			if err != nil && k.ctx.Err() == nil {
				if k.memoryFailed == nil {
					k.memoryFailed = map[string]time.Time{}
				}
				k.memoryFailed[project] = time.Now()
			} else {
				delete(k.memoryFailed, project)
			}
			k.mu.Unlock()
		}
		h.finishJob(&j, err)
	}(j)
	return j, nil
}
func parseCLIMemory(content, path string) (title, kind, body, cliName string) {
	kind = "fact"
	title = ""
	body = content
	normalized := strings.ReplaceAll(content, "\r\n", "\n")
	if strings.HasPrefix(normalized, "---\n") {
		if end := strings.Index(normalized[4:], "\n---"); end >= 0 {
			front := normalized[4 : 4+end]
			body = strings.TrimSpace(normalized[4+end+4:])
			var description string
			for _, line := range strings.Split(front, "\n") {
				parts := strings.SplitN(strings.TrimSpace(line), ":", 2)
				if len(parts) != 2 {
					continue
				}
				value := strings.Trim(strings.TrimSpace(parts[1]), `"'`)
				switch parts[0] {
				case "name":
					if value != "" {
						cliName = value
					}
				case "description":
					description = value
				case "type", "metadata.type":
					switch value {
					case "user":
						kind = "preference"
					case "feedback":
						kind = "rule"
					case "reference":
						kind = "reference"
					case "project":
						kind = "fact"
					}
				}
			}
			if description != "" {
				title = description
			}
		}
	}
	if title == "" {
		title = cliName
	}
	if title == "" {
		for _, line := range strings.Split(body, "\n") {
			if line = strings.TrimSpace(strings.TrimLeft(strings.TrimSpace(line), "#")); line != "" {
				title = line
				break
			}
		}
	}
	if strings.EqualFold(filepath.Base(path), "CLAUDE.md") {
		title = "CLAUDE.md · " + filepath.Base(filepath.Dir(path))
	}
	return title, kind, body, cliName
}
func (h *Hub) importCLIMemory(ctx context.Context, p Project, agent string) (int, error) {
	if agent == "" {
		agent = p.DefaultAgent
	}
	var roots []string
	json.Unmarshal(p.ImportRoots, &roots)
	if len(roots) == 0 {
		roots = []string{p.DefaultCwd}
	}
	inventory, err := h.call(
		ctx,
		p.NodeID,
		proto.Message{
			Type:   "rpc",
			Method: "history.list",
			Params: proto.Raw(map[string]any{"agent": agent, "roots": roots}),
		},
	)
	if err != nil {
		return 0, err
	}
	var listing struct {
		Repos []string `json:"repos"`
		Roots []string `json:"roots"`
	}
	if err = json.Unmarshal(inventory, &listing); err != nil {
		return 0, err
	}
	if len(listing.Roots) > 0 {
		roots = listing.Roots
	}
	if err = h.saveCandidates(p.ID, listing.Repos, roots); err != nil {
		return 0, err
	}
	raw, err := h.call(
		ctx,
		p.NodeID,
		proto.Message{
			Type:   "rpc",
			Method: "memory.list",
			Params: proto.Raw(map[string]any{"agent": agent, "roots": roots}),
		},
	)
	if err != nil {
		return 0, err
	}
	var files []struct {
		Path    string `json:"path"`
		Cwd     string `json:"cwd"`
		Content string `json:"content"`
		Mtime   string `json:"mtime"`
	}
	if err = json.Unmarshal(raw, &files); err != nil {
		return 0, err
	}
	ws, err := h.workstreams(p.ID)
	if err != nil {
		return 0, err
	}
	n := 0
	for _, f := range files {
		if strings.EqualFold(f.Path[strings.LastIndex(f.Path, "/")+1:], "MEMORY.md") {
			continue
		}
		name, kind, body, cliName := parseCLIMemory(f.Content, f.Path)
		if strings.TrimSpace(body) == "" {
			continue
		}
		m := Memory{
			ProjectID:  p.ID,
			Scope:      "project",
			Kind:       kind,
			Title:      clipText(name, 240),
			CLIName:    cliName,
			BodyMD:     body,
			Source:     "cli",
			SourcePath: f.Path,
			Enabled:    true,
			Confidence: 1,
		}
		best := 0
		for _, w := range ws {
			for _, path := range w.MatchPaths {
				if !filepath.IsAbs(path) {
					path = filepath.Join(p.DefaultCwd, path)
				}
				if path != "" && matchesPath(path, f.Cwd) && len(path) > best {
					m.Scope = "workstream"
					m.WorkstreamID = w.ID
					best = len(path)
				}
			}
		}
		if _, err = h.saveMemory(m, false); err != nil {
			return n, err
		}
		n++
	}
	return n, h.writeKnowledge(p.ID)
}
func (h *Hub) chatMemories(s Session, a Analysis) error {
	for _, group := range []struct {
		kind  string
		items []string
	}{{"fact", a.Learnings}, {"gotcha", a.Gotchas}} {
		for _, body := range group.items {
			if strings.TrimSpace(body) == "" ||
				h.chatNoteDismissed(s.ProjectID, s.ID, group.kind, body) {
				continue
			}
			_, err := h.saveMemory(
				Memory{
					ProjectID:        s.ProjectID,
					SessionID:        s.ID,
					Scope:            "chat",
					Kind:             group.kind,
					Title:            chatMemoryTitle(body),
					BodyMD:           body,
					Source:           "generated",
					SourceSessionIDs: []string{s.ID},
					Enabled:          true,
					Confidence:       0.8,
				},
				false,
			)
			if err != nil {
				return err
			}
		}
	}
	return nil
}
func (h *Hub) generateMemory(ctx context.Context, p Project, j *Job, refreshAll bool) error {
	ws, err := h.workstreams(p.ID)
	if err != nil {
		return err
	}
	targets := []Workstream{{}}
	targets = append(targets, ws...)
	j.Total = len(targets)
	var consumed, consumedImports int
	h.db.QueryRow(
		"SELECT new_analyses,import_pending FROM memory_generation WHERE project_id=?",
		p.ID,
	).
		Scan(&consumed, &consumedImports)
	for _, target := range targets {
		analyses, err := h.records(
			`SELECT s.id AS session_id,s.title,s.workstream_id,a.result,0 AS archived
			FROM session_analysis a
			JOIN sessions s ON s.id=a.session_id
			WHERE s.project_id=? AND a.status='done' AND a.result<>'{}'
				AND (?='' OR s.workstream_id=?)
			UNION ALL
			SELECT session_id,title,workstream_id,analysis,1
			FROM session_archive
			WHERE project_id=? AND analysis<>'{}' AND (?='' OR workstream_id=?)
			ORDER BY 1`,
			p.ID,
			target.ID,
			target.ID,
			p.ID,
			target.ID,
			target.ID,
		)
		if err != nil {
			return err
		}
		for _, a := range analyses {
			raw := a["result"].(string)
			a["result"] = json.RawMessage(raw)
			archived := a["archived"] != int64(0)
			delete(a, "archived")
			if target.ID == "" && !archived {
				var analysis Analysis
				if err = json.Unmarshal([]byte(raw), &analysis); err != nil {
					return err
				}
				s, e := h.session(a["session_id"].(string))
				if e != nil {
					return e
				}
				if err = h.chatMemories(s, analysis); err != nil {
					return err
				}
			}
		}
		fingerprint := analysesFingerprint(analyses)
		var last string
		h.db.QueryRow(
			"SELECT fingerprint FROM memory_targets WHERE project_id=? AND workstream_id=?",
			p.ID,
			target.ID,
		).
			Scan(&last)
		if !refreshAll && last == fingerprint {
			j.Done++
			h.publishJob(*j)
			continue
		}
		existing, err := h.memories(p.ID, "", "", "", "")
		if err != nil {
			return err
		}
		existing = append(
			existing,
			h.youAsMemories("WHERE status IN ('active','suggested') AND enabled=1")...,
		)
		roles, err := h.roles(p.ID)
		if err != nil {
			return err
		}
		input := memoryInput(target, analyses, ws, existing, roles)
		raw, err := h.analyzeCall(
			withUsage(ctx, p.ID, "memory"),
			p.NodeID,
			proto.Message{
				Type:   "rpc",
				Method: "analyze",
				Params: proto.Raw(
					map[string]any{
						"agent":       p.DefaultAgent,
						"model":       p.AnalysisModel,
						"system":      memoryPrompt,
						"input":       input,
						"json_schema": memorySchema,
					},
				),
			},
		)
		if err != nil {
			return err
		}
		var reply struct {
			Result struct {
				Memories []struct {
					Memory
					Workstream string `json:"workstream"`
				} `json:"memories"`
				Roles []struct {
					Role
					Workstreams []string   `json:"workstreams"`
					Moved       []RoleMove `json:"moved"`
				} `json:"roles"`
			} `json:"result"`
		}
		if err = json.Unmarshal(raw, &reply); err != nil {
			return err
		}
		if reply.Result.Memories == nil || reply.Result.Roles == nil {
			return fmt.Errorf("memory generation returned invalid result")
		}
		for _, item := range reply.Result.Memories {
			m := item.Memory
			if m.Scope == "you" {
				if _, _, err = h.youInsert(YouMemory{
					Kind:      m.Kind,
					Title:     m.Title,
					BodyMD:    m.BodyMD,
					Status:    "suggested",
					Source:    "generated",
					SourceIDs: h.projectSessions(p.ID, m.SourceSessionIDs),
				}); err != nil {
					return err
				}
				h.youPush()
				continue
			}
			m.ProjectID = p.ID
			m.Source = "generated"
			m.Enabled = true
			m.WorkstreamID = target.ID
			m.SessionID = ""
			m.Scope = "project"
			if target.ID != "" {
				m.Scope = "workstream"
			}
			m.SourceSessionIDs = h.projectSessions(p.ID, m.SourceSessionIDs)
			// The model updates memories by id. One that's gone (deleted or merged since) is
			// saved as new; one outside this run's scope is left alone.
			if m.ID != "" {
				old, e := h.memory(m.ID)
				switch {
				case errors.Is(e, sql.ErrNoRows):
					m.ID = ""
				case e != nil:
					return e
				case old.ProjectID != p.ID || old.Scope != m.Scope ||
					old.WorkstreamID != m.WorkstreamID || old.Source != "generated":
					continue
				default:
					m.Pinned = old.Pinned
					m.Enabled = old.Enabled
				}
			}
			if _, err = h.saveMemory(m, false); err != nil {
				return err
			}
		}
		for _, item := range reply.Result.Roles {
			r := item.Role
			r.ProjectID = p.ID
			r.Source = "generated"
			r.Enabled = true
			r.WorkstreamIDs = []string{}
			for _, name := range item.Workstreams {
				found := ""
				for _, w := range ws {
					if name == w.ID || strings.EqualFold(name, w.Name) || name == w.Slug {
						found = w.ID
						break
					}
				}
				if found != "" {
					r.WorkstreamIDs = append(r.WorkstreamIDs, found)
				}
			}
			if r.ID == "" {
				for _, old := range roles {
					if strings.EqualFold(old.Name, r.Name) {
						r.ID = old.ID
						break
					}
				}
			}
			if err = h.applyGeneratedRole(r, item.Moved, len(roles) == 0); err != nil {
				return err
			}
		}
		if _, err = h.db.Exec(
			`INSERT INTO memory_targets(project_id,workstream_id,fingerprint)
			VALUES(?,?,?)
			ON CONFLICT(project_id,workstream_id) DO UPDATE SET fingerprint=excluded.fingerprint`,
			p.ID,
			target.ID,
			fingerprint,
		); err != nil {
			return err
		}
		j.Done++
		j.Message = target.Name
		h.publishJob(*j)
	}
	if _, err = h.db.Exec(
		`UPDATE memory_generation
		SET new_analyses=MAX(0,new_analyses-?),import_pending=MAX(0,import_pending-?)
		WHERE project_id=?`,
		consumed,
		consumedImports,
		p.ID,
	); err != nil {
		return err
	}
	return h.writeKnowledge(p.ID)
}

// applyGeneratedRole saves a generated role outright when the project has none yet; otherwise
// it queues a proposal for the user to review, never touching roles they wrote.
func (h *Hub) applyGeneratedRole(r Role, moved []RoleMove, firstRoles bool) error {
	var current *Role
	if r.ID != "" {
		old, err := h.role(r.ID)
		switch {
		case errors.Is(err, sql.ErrNoRows):
			r.ID = ""
		case err != nil:
			return err
		default:
			r.Enabled = old.Enabled
			current = &old
		}
	}
	if firstRoles {
		if _, err := h.saveRole(r, false); err != nil {
			return err
		}
		return h.applyMoved(r.ProjectID, r.ID, "suggested", moved)
	}
	if current != nil && (current.Source == "user" ||
		scrubMemory(strings.TrimSpace(r.InstructionsMD)) == current.InstructionsMD) {
		h.dropProposal(r.ProjectID, r.ID, r.Name)
		return nil
	}
	return h.proposeRole(r, moved)
}

// A failed automatic memory run is tried again after this long: every attempt costs a model call
// per workstream, and a run that fails the same way each time used to repeat every minute.
const memoryRetryAfter = time.Hour

func (h *Hub) autoMemory() {
	rows, err := h.db.Query(
		"SELECT project_id FROM memory_generation WHERE new_analyses>=5 OR import_pending>0",
	)
	if err != nil {
		return
	}
	ids := []string{}
	for rows.Next() {
		var id string
		if rows.Scan(&id) == nil {
			ids = append(ids, id)
		}
	}
	rows.Close()
	for _, id := range ids {
		k := &h.knowledgeJobs
		k.mu.Lock()
		busy := k.imports[id] != ""
		for session := range k.analyses {
			if k.jobs[k.analyses[session]].ProjectID == id {
				busy = true
			}
		}
		for _, j := range k.jobs {
			if j.ProjectID == id && j.Kind == "memory" &&
				(j.Status == "running" || j.Status == "paused") {
				busy = true
			}
		}
		if failed, ok := k.memoryFailed[id]; ok && time.Since(failed) < memoryRetryAfter {
			busy = true
		}
		k.mu.Unlock()
		var pending int
		h.db.QueryRow(
			`SELECT count(*) FROM session_analysis a
			JOIN sessions s ON s.id=a.session_id
			WHERE s.project_id=? AND a.status IN ('pending','running','paused')`,
			id,
		).
			Scan(&pending)
		if !busy && pending == 0 {
			h.mu.Lock()
			p, e := h.project(id)
			online := e == nil && h.nodes[p.NodeID] != nil
			h.mu.Unlock()
			if online {
				h.startMemory(id, false)
			}
		}
	}
}

func analysesFingerprint(analyses []map[string]any) string {
	sum := sha256.Sum256([]byte(proto.Raw(analyses)))
	return hex.EncodeToString(sum[:])
}

// projectSessions keeps the chats of a project that still exist: the model also sees archived
// chats' analyses (and may cite an id that's wrong), and a memory can only cite live chats.
func (h *Hub) projectSessions(project string, ids []string) []string {
	out := []string{}
	for _, id := range ids {
		if s, err := h.session(id); err == nil && s.ProjectID == project {
			out = append(out, id)
		}
	}
	return out
}

func chatMemoryTitle(body string) string {
	words := strings.Fields(body)
	if len(words) > 8 {
		words = words[:8]
	}
	return clipText(strings.Join(words, " "), 120)
}

const memoryBudget = 240_000

func clipList(xs []string, items, chars int) []string {
	out := []string{}
	for i, x := range xs {
		if i == items {
			break
		}
		out = append(out, clipText(x, chars))
	}
	return out
}

func memoryInput(
	target Workstream,
	analyses []map[string]any,
	ws []Workstream,
	existing []Memory,
	roles []Role,
) string {
	compact := []map[string]any{}
	for _, a := range analyses {
		var r Analysis
		raw, _ := a["result"].(json.RawMessage)
		json.Unmarshal(raw, &r)
		entry := map[string]any{
			"session_id":    a["session_id"],
			"title":         a["title"],
			"workstream_id": a["workstream_id"],
			"one_line":      clipText(r.OneLine, 300),
			"outcome":       r.Outcome,
			"tickets":       r.Tickets,
			"decisions": clipList(
				r.Decisions,
				8,
				300,
			),
			"learnings":      clipList(r.Learnings, 10, 400),
			"gotchas":        clipList(r.Gotchas, 8, 400),
			"open_questions": clipList(r.OpenQuestions, 5, 300),
		}
		if target.ID != "" {
			entry["summary"] = clipText(r.SummaryMD, 1500)
		}
		compact = append(compact, entry)
	}
	mems := []map[string]any{}
	for _, m := range existing {
		if m.Scope == "chat" ||
			(m.Scope == "workstream" && target.ID != "" && m.WorkstreamID != target.ID) {
			continue
		}
		mems = append(
			mems,
			map[string]any{
				"id":            m.ID,
				"scope":         m.Scope,
				"workstream_id": m.WorkstreamID,
				"kind":          m.Kind,
				"title":         m.Title,
				"cli_name":      m.CLIName,
				"body_md":       clipText(m.BodyMD, 600),
				"source":        m.Source,
			},
		)
	}
	scope := "project"
	if target.ID != "" {
		scope = "workstream"
	}
	build := func() string {
		return scrubMemoryJSON(
			map[string]any{
				"requested_scope": map[string]string{
					"scope":         scope,
					"workstream_id": target.ID,
					"workstream":    target.Name,
				},
				"analyses":          compact,
				"workstreams":       ws,
				"existing_memories": mems,
				"existing_roles":    roles,
			},
		)
	}
	in := build()
	for len(in) > memoryBudget && len(compact) > 1 {
		compact = compact[len(compact)/4+1:]
		in = build()
	}
	return in
}

func clipText(s string, n int) string {
	if len(s) <= n {
		return s
	}
	return clip(s, n) + "…"
}

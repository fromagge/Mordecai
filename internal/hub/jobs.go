package hub

import (
	"context"
	"database/sql"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/example/switchboard/internal/proto"
)

//go:embed analysis_schema.json
var analysisSchema json.RawMessage

//go:embed prompts/analysis.md
var analysisPrompt string

//go:embed prompts/digest.md
var digestPrompt string

//go:embed prompts/ticket.md
var ticketPrompt string

//go:embed ticket_schema.json
var ticketSchema json.RawMessage

type Job struct {
	FinishedAt string `json:"finished_at,omitempty"`
	CreatedAt  string `json:"created_at,omitempty"`
	RetryAt    string `json:"retry_at,omitempty"`
	Agent      string `json:"agent,omitempty"`
	finished   int64
	created    int64
	ID         string `json:"id"`
	Kind       string `json:"kind"`
	ProjectID  string `json:"project_id"`
	Status     string `json:"status"`
	Done       int    `json:"done"`
	Total      int    `json:"total"`
	Message    string `json:"message"`
	Error      string `json:"error"`
}
type usageKey struct{ node, agent string }
type knowledgeJobs struct {
	callProfiles  map[string]map[usageKey]int
	mu            sync.Mutex
	ctx           context.Context
	cancel        context.CancelFunc
	wg            sync.WaitGroup
	jobs          map[string]Job
	analyses      map[string]string
	imports       map[string]string
	sem           map[string]chan struct{}
	digests       map[string]*time.Timer
	digestRunning map[string]bool
	tickets       map[string]int
	memoryFailed  map[string]time.Time // project -> when its last memory run failed
	fileMu        sync.Mutex
	memoryMu      sync.Mutex
}

func (h *Hub) initKnowledge() {
	k := &h.knowledgeJobs
	k.ctx, k.cancel = context.WithCancel(context.Background())
	k.jobs = map[string]Job{}
	k.callProfiles = map[string]map[usageKey]int{}
	k.analyses = map[string]string{}
	k.imports = map[string]string{}
	k.sem = map[string]chan struct{}{}
	k.digests = map[string]*time.Timer{}
	k.digestRunning = map[string]bool{}
	k.tickets = map[string]int{}
	h.db.Exec(
		`UPDATE session_analysis
		SET status='pending',error='',retry_at=''
		WHERE status IN ('running','paused')`,
	)
	h.slack.busy = map[string]bool{}
	h.slack.again = map[string]bool{}
	h.slack.soon = map[string]bool{}
	h.slack.live = map[string]bool{}
	h.slack.polled = map[string]time.Time{}
	k.wg.Add(4)
	go func() { defer k.wg.Done(); h.backfillChatUses(k.ctx) }()
	go func() { defer k.wg.Done(); h.watchSlack(k.ctx) }()
	go func() { defer k.wg.Done(); h.watchLock(k.ctx, os.Exit) }()
	go func() { defer k.wg.Done(); h.writeLog(k.ctx) }()
	k.wg.Add(1)
	go func() {
		defer k.wg.Done()
		h.backfillPRs()
		h.scrubStoredSecrets()
		ticker := time.NewTicker(15 * time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-k.ctx.Done():
				return
			case <-ticker.C:
				func() {
					defer recoverJob("knowledge tick")
					h.syncGitHubPRs()
					h.autoAnalyze()
					h.tidyEmpty()
					h.sweepPlans()
					h.sweepCompress()
					h.sweepPendingDeletes()
					h.pruneCache()
					if err := h.pruneUsage(); err != nil {
						slog.Error("prune usage", "error", err)
					}
					if err := h.pruneNotes(); err != nil {
						slog.Error("prune notes", "error", err)
					}
					if err := h.pruneErrorLog(); err != nil {
						slog.Error("prune error log", "error", err)
					}
					if err := h.pruneActivity(); err != nil {
						slog.Error("prune activity log", "error", err)
					}
					if err := h.pruneChatLog(false); err != nil {
						slog.Error("prune chat log", "error", err)
					}
					go h.drainNodeCleanup()
					go h.sweepMissingImports()
					go h.autoCleanupWorktrees()
					h.autoMemory()
					h.runDueRoutines()
					h.resumeTickets()
					h.learnTick()
				}()
			}
		}
	}()
}
func (h *Hub) jobList() []Job {
	k := &h.knowledgeJobs
	k.mu.Lock()
	defer k.mu.Unlock()
	out := []Job{}
	for _, j := range k.jobs {
		out = append(out, j)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].created > out[j].created })
	if len(out) > 50 {
		out = out[:50]
	}
	return out
}
func (h *Hub) publishJob(j Job) {
	if j.created != 0 {
		j.CreatedAt = time.Unix(0, j.created).UTC().Format(time.RFC3339Nano)
	}
	k := &h.knowledgeJobs
	k.mu.Lock()
	if j.Kind == "analyze" {
		j = k.jobs[j.ID]
	} else {
		if old, ok := k.jobs[j.ID]; ok && old.Status == "paused" && j.Status == "running" {
			j.Status = old.Status
			j.RetryAt = old.RetryAt
			j.Message = old.Message
			j.Agent = old.Agent
		}
		k.jobs[j.ID] = j
	}
	k.pruneFinished()
	k.mu.Unlock()
	h.mu.Lock()
	if !h.closed {
		h.broadcast(proto.Message{Type: "job.updated", Job: proto.Raw(j)})
	}
	h.mu.Unlock()
}
func (h *Hub) finishJob(j *Job, err error) {
	j.FinishedAt = time.Now().UTC().Format(time.RFC3339Nano)
	j.finished = time.Now().UnixNano()
	j.Status = "done"
	if err != nil {
		j.Status = "error"
		j.Error = err.Error()
	}
	h.publishJob(*j)
}
func (h *Hub) nodeSlot(ctx context.Context, nodeID string) (func(), error) {
	k := &h.knowledgeJobs
	k.mu.Lock()
	sem := k.sem[nodeID]
	if sem == nil {
		sem = make(chan struct{}, 2)
		k.sem[nodeID] = sem
	}
	k.mu.Unlock()
	select {
	case sem <- struct{}{}:
		return func() { <-sem }, nil
	case <-ctx.Done():
		return nil, ctx.Err()
	}
}
func (h *Hub) startImport(project, agent, since string) (Job, error) {
	p, err := h.project(project)
	if err != nil {
		return Job{}, err
	}
	if agent == "" {
		agent = p.DefaultAgent
	}
	k := &h.knowledgeJobs
	k.mu.Lock()
	if id := k.imports[project]; id != "" {
		j := k.jobs[id]
		k.mu.Unlock()
		return j, nil
	}
	if k.ctx == nil || k.ctx.Err() != nil {
		k.mu.Unlock()
		return Job{}, fmt.Errorf("hub closing")
	}
	j := Job{
		created:   time.Now().UnixNano(),
		ID:        newID(),
		Kind:      "import",
		ProjectID: project,
		Status:    "running",
	}
	k.imports[project] = j.ID
	k.jobs[j.ID] = j
	k.wg.Add(1)
	k.mu.Unlock()
	h.publishJob(j)
	go func(j Job) {
		defer k.wg.Done()
		err := h.importProject(k.ctx, p, agent, since, &j)
		k.mu.Lock()
		delete(k.imports, project)
		k.mu.Unlock()
		h.finishJob(&j, err)
	}(j)
	return j, nil
}
func (h *Hub) importProject(ctx context.Context, p Project, agent, since string, j *Job) error {
	var roots []string
	json.Unmarshal(p.ImportRoots, &roots)
	if len(roots) == 0 {
		roots = []string{p.DefaultCwd}
	}
	raw, err := h.call(
		ctx,
		p.NodeID,
		proto.Message{
			Type:   "rpc",
			Method: "history.list",
			Params: proto.Raw(map[string]any{"agent": agent, "roots": roots}),
		},
	)
	if err != nil {
		return err
	}
	var listing struct {
		Transcripts []proto.Transcript `json:"transcripts"`
		Roots       []string           `json:"roots"`
		Repos       []string           `json:"repos"`
		RepoInfo    []repoInfo         `json:"repo_info"`
	}
	if err = json.Unmarshal(raw, &listing); err != nil {
		return err
	}
	if len(listing.Roots) > 0 {
		roots = listing.Roots
	}
	p.ImportRoots = proto.Raw(roots)
	candidates := listing.Repos
	branchTickets := map[string]string{}
	if p.WorkstreamNaming == "repo" && len(listing.RepoInfo) > 0 {
		if branchTickets, err = h.seedRepoWorkstreams(p.ID, listing.RepoInfo); err != nil {
			return err
		}
		candidates = nil
	}
	if err = h.saveCandidates(p.ID, candidates, roots); err != nil {
		return err
	}
	j.Total = len(listing.Transcripts)
	h.publishJob(*j)
	for _, t := range listing.Transcripts {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if since != "" && t.LastTS < since {
			j.Done++
			continue
		}
		match := false
		for _, r := range roots {
			if pathUnder(t.Cwd, r) {
				match = true
				break
			}
		}
		if !match {
			j.Done++
			continue
		}
		var tombstone int
		if err = h.db.QueryRow(
			"SELECT count(*) FROM deleted_cli_sessions WHERE project_id=? AND cli_session_id=?",
			p.ID,
			t.CLISessionID,
		).Scan(&tombstone); err != nil {
			return err
		}
		if tombstone > 0 {
			j.Done++
			continue
		}
		var id string
		err = h.db.QueryRow(
			`SELECT id FROM sessions
			WHERE project_id=? AND cli_session_id=?
			ORDER BY source='live' DESC
			LIMIT 1`,
			p.ID,
			t.CLISessionID,
		).
			Scan(&id)
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return err
		}
		changed := false
		if id == "" {
			id = newID()
			name := t.Title
			if name == "" {
				name = title(t.FirstPrompt)
			}
			if name == "" {
				name = "Imported chat"
			}
			ws, keys, e := h.classify(p, "", nil, t.Cwd, t.FirstPrompt, true)
			if e != nil {
				return e
			}
			if key := branchTicketFor(branchTickets, t.Cwd); key != "" {
				keys = unique(append([]string{key}, keys...))
			}
			res, e := h.execMetadata(
				false,
				id,
				`INSERT INTO sessions(
				id,project_id,node_id,agent,cwd,title,cli_session_id,status,source,import_path,
				workstream_id,ticket_keys
				)
				SELECT ?,?,?,?,?,?,?,'sleeping','imported',?,?,?
				WHERE NOT EXISTS(
					SELECT 1 FROM deleted_cli_sessions WHERE project_id=? AND cli_session_id=?
				)`,
				id,
				p.ID,
				p.NodeID,
				agent,
				t.Cwd,
				name,
				t.CLISessionID,
				t.Path,
				ws,
				string(proto.Raw(keys)),
				p.ID,
				t.CLISessionID,
			)
			err = e
			if err == nil {
				n, _ := res.RowsAffected()
				if n == 0 {
					j.Done++
					continue
				}
			}
			if err != nil {
				return err
			}
			if t.FirstTS != "" {
				if ts, e := time.Parse(time.RFC3339Nano, t.FirstTS); e == nil {
					h.db.Exec(
						"UPDATE sessions SET created_at=? WHERE id=?",
						ts.UTC().Format(time.RFC3339),
						id,
					)
				}
			}
			changed = true
		}
		s, e := h.session(id)
		if e != nil {
			return e
		}
		var hubStarted bool
		if err = h.db.QueryRow(
			"SELECT hub_started FROM sessions WHERE id=?",
			s.ID,
		).Scan(&hubStarted); err != nil {
			return err
		}
		if s.Source != "imported" || hubStarted {
			j.Done++
			continue
		}
		if s.ImportLines > t.Lines {
			return fmt.Errorf("transcript shrank: %s", t.Path)
		}
		for s.ImportLines < t.Lines {
			raw, err = h.call(
				ctx,
				p.NodeID,
				proto.Message{
					Type:   "rpc",
					Method: "history.read",
					Params: proto.Raw(
						map[string]any{
							"agent":     agent,
							"path":      t.Path,
							"from_line": s.ImportLines,
							"max_bytes": 4 << 20,
						},
					),
				},
			)
			if err != nil {
				return err
			}
			var page proto.HistoryPage
			if err = json.Unmarshal(raw, &page); err != nil {
				return err
			}
			if page.NextLine <= s.ImportLines && !page.EOF {
				return fmt.Errorf("history read made no progress")
			}
			h.mu.Lock()
			tx, e := h.db.Begin()
			if e != nil {
				h.mu.Unlock()
				return e
			}
			var seq int64
			e = tx.QueryRow("SELECT COALESCE(MAX(seq),0) FROM session_events WHERE session_id=?", id).
				Scan(&seq)
			keys := []string{}
			json.Unmarshal(s.TicketKeys, &keys)
			frames := []proto.Message{}
			for _, event := range page.Events {
				if e != nil {
					break
				}
				event, e = h.storeEventImages(event) // before redaction; see hub.go
				if e != nil {
					break
				}
				event = redactSecrets(event)
				seq++
				_, e = tx.Exec(
					`INSERT INTO session_events(session_id,seq,json,metric_agent)
					VALUES(?,?,?,COALESCE((SELECT agent FROM sessions WHERE id=?),''))`,
					id,
					seq,
					string(event),
					id,
				)
				frames = append(
					frames,
					proto.Message{Type: "session.event", SessionID: id, Seq: seq, Event: event},
				)
				var v map[string]any
				json.Unmarshal(event, &v)
				if v["type"] == "user" {
					m, _ := v["message"].(map[string]any)
					keys = append(keys, ticketsIn(contentText(m))...)
				}
			}
			if e == nil {
				_, e = tx.Exec(
					`UPDATE sessions
					SET updated_at=?,import_lines=?,
					ticket_keys=CASE WHEN classification_locked=0 THEN ? ELSE ticket_keys END
					WHERE id=?`,
					transcriptTime(t.LastTS, s.UpdatedAt),
					page.NextLine,
					string(proto.Raw(unique(keys))),
					id,
				)
			}
			if e == nil {
				e = tx.Commit()
			} else {
				tx.Rollback()
			}
			if e == nil {
				h.scheduleMetadata(metadataKey{id: id})
				for _, frame := range frames {
					h.broadcast(frame)
				}
			}
			h.mu.Unlock()
			if e != nil {
				return e
			}
			changed = true
			s.ImportLines = page.NextLine
			s.TicketKeys = proto.Raw(unique(keys))
			if page.EOF {
				break
			}
		}
		if p.AutoAnalyze && (changed || s.AnalysisStatus == "" || s.AnalysisStatus == "pending") {
			if _, err = h.queueAnalysis(id); err != nil {
				return err
			}
		}
		j.Done++
		j.Message = t.Title
		h.publishJob(*j)
	}
	if _, err = h.importCLIMemory(ctx, p, agent); err != nil {
		return err
	}
	_, err = h.db.Exec(
		`INSERT INTO memory_generation(project_id,import_pending)
		VALUES(?,1)
		ON CONFLICT(project_id) DO UPDATE SET import_pending=import_pending+1`,
		p.ID,
	)
	if err != nil {
		return err
	}
	return h.writeKnowledge(p.ID)
}
func (h *Hub) queueAnalysis(id string) (Job, error) {
	s, err := h.session(id)
	if err != nil {
		return Job{}, err
	}
	p, err := h.project(s.ProjectID)
	if err != nil {
		return Job{}, err
	}
	k := &h.knowledgeJobs
	k.mu.Lock()
	if jid := k.analyses[id]; jid != "" {
		j := k.jobs[jid]
		k.mu.Unlock()
		return j, nil
	}
	if k.ctx == nil || k.ctx.Err() != nil {
		k.mu.Unlock()
		return Job{}, fmt.Errorf("hub closing")
	}
	j := Job{}
	for _, active := range k.jobs {
		if active.Kind == "analyze" && active.ProjectID == p.ID &&
			(active.Status == "running" || active.Status == "paused") {
			j = active
			break
		}
	}
	if j.ID == "" {
		j = Job{
			created:   time.Now().UnixNano(),
			ID:        newID(),
			Kind:      "analyze",
			ProjectID: p.ID,
			Status:    "running",
		}
	}
	j.Total++
	j.Message = "Analyzing chats"
	k.analyses[id] = j.ID
	k.jobs[j.ID] = j
	k.wg.Add(1)
	k.mu.Unlock()
	_, err = h.execMetadata(
		false,
		id,
		`INSERT INTO session_analysis(session_id,status,model,updated_at)
		VALUES(?,'pending',?,?)
		ON CONFLICT(session_id) DO UPDATE
		SET status='pending',model=excluded.model,error='',retry_at='',
		updated_at=excluded.updated_at`,
		id,
		p.AnalysisModel,
		now(),
	)
	if err != nil {
		k.mu.Lock()
		delete(k.analyses, id)
		k.mu.Unlock()
		h.completeAnalysisJob(j.ID, err)
		k.wg.Done()
		return j, err
	}
	h.publishJob(j)
	go func(j Job) {
		defer k.wg.Done()
		err := h.analyzeSession(context.WithValue(k.ctx, usageJobID{}, j.ID), s, p)
		if err != nil {
			h.execMetadata(
				false,
				id,
				"UPDATE session_analysis SET status='error',error=?,updated_at=? WHERE session_id=?",
				err.Error(),
				now(),
				id,
			)
		}
		k.mu.Lock()
		delete(k.analyses, id)
		k.mu.Unlock()
		h.completeAnalysisJob(j.ID, err)
		if h.finishPendingDelete(id) {
			return
		}
		if err == nil && s.Source == "imported" && k.ctx.Err() == nil {
			var changed int
			if h.db.QueryRow(
				`SELECT COALESCE(MAX(seq),0)>(
					SELECT analyzed_seq FROM session_analysis WHERE session_id=?
				)
				FROM session_events
				WHERE session_id=?`,
				id,
				id,
			).
				Scan(&changed) ==
				nil &&
				changed != 0 {
				h.queueAnalysis(id)
			}
		}
	}(j)
	return j, nil
}

type Analysis struct {
	Title         string   `json:"title"`
	SummaryMD     string   `json:"summary_md"`
	OneLine       string   `json:"one_line"`
	Workstream    string   `json:"workstream"`
	Tickets       []string `json:"tickets"`
	PrimaryTicket *string  `json:"primary_ticket"`
	Outcome       string   `json:"outcome"`
	Decisions     []string `json:"decisions"`
	Files         []string `json:"files"`
	Gotchas       []string `json:"gotchas"`
	Learnings     []string `json:"learnings"`
	OpenQuestions []string `json:"open_questions"`
	Tags          []string `json:"tags"`
}

func contentText(m map[string]any) string {
	if m == nil {
		return ""
	}
	if s, ok := m["content"].(string); ok {
		return s
	}
	var out []string
	if blocks, ok := m["content"].([]any); ok {
		for _, b := range blocks {
			v, _ := b.(map[string]any)
			if v["type"] == "text" {
				s, _ := v["text"].(string)
				out = append(out, s)
			}
		}
	}
	return strings.Join(out, "\n")
}
func condensed(event json.RawMessage) string {
	var v map[string]any
	json.Unmarshal(event, &v)
	kind, _ := v["type"].(string)
	if kind != "user" && kind != "assistant" && kind != "text" {
		return ""
	}
	m, _ := v["message"].(map[string]any)
	text := contentText(m)
	if kind == "text" {
		text, _ = v["text"].(string)
	}
	if blocks, ok := m["content"].([]any); ok {
		for _, b := range blocks {
			block, _ := b.(map[string]any)
			if block["type"] == "tool_use" {
				input, _ := block["input"].(map[string]any)
				arg := ""
				for _, k := range []string{"file_path", "path", "command", "pattern", "query"} {
					if a, ok := input[k].(string); ok {
						arg = strings.SplitN(a, "\n", 2)[0]
						break
					}
				}
				text += fmt.Sprintf("\nTool %v %s", block["name"], clip(arg, 400))
			}
			if block["type"] == "tool_result" && block["is_error"] == true {
				text += "\nTool error: " + clip(fmt.Sprint(block["content"]), 1000)
			}
		}
	}
	if text == "" {
		return ""
	}
	return kind + ": " + text + "\n"
}
func clip(s string, n int) string {
	if len(s) > n {
		for n > 0 && (s[n]&0xc0) == 0x80 {
			n--
		}
		return s[:n]
	}
	return s
}
func headTail(s string, n int) string {
	if len(s) <= n {
		return s
	}
	tail := s[len(s)-n/2:]
	for len(tail) > 0 && (tail[0]&0xc0) == 0x80 {
		tail = tail[1:]
	}
	return clip(s, n/2) + "\n[… middle omitted …]\n" + tail
}

// transcriptInput sends a re-analysis only what happened since the previous analysis, plus a little
// lead-in.
func transcriptInput(all, earlier, recent, prev string) string {
	if earlier == "" || strings.TrimSpace(recent) == "" {
		return "\nTranscript:\n" + headTail(all, 60000)
	}
	lead := earlier
	if len(lead) > 4000 {
		lead = lead[len(lead)-4000:]
		for len(lead) > 0 && (lead[0]&0xc0) == 0x80 {
			lead = lead[1:]
		}
	}
	return "\nPrevious analysis:\n" + prev +
		"\nEnd of the transcript it covered:\n" + lead +
		"\nNew transcript since then:\n" + headTail(
		recent,
		40000,
	)
}
func (h *Hub) analyzeSession(ctx context.Context, s Session, p Project) error {
	var err error
	if _, err = h.execMetadata(
		false,
		s.ID,
		"UPDATE session_analysis SET status='running',updated_at=? WHERE session_id=?",
		now(),
		s.ID,
	); err != nil {
		return err
	}
	var prevSeq int64
	var prev string
	h.db.QueryRow("SELECT analyzed_seq,result FROM session_analysis WHERE session_id=?", s.ID).
		Scan(&prevSeq, &prev)
	if prev == "" || prev == "{}" {
		prevSeq = 0
	}
	rows, err := h.db.Query(
		"SELECT seq,json FROM session_events WHERE session_id=? ORDER BY seq",
		s.ID,
	)
	if err != nil {
		return err
	}
	var seq int64
	var b, earlier, recent strings.Builder
	for rows.Next() {
		var raw string
		if err = rows.Scan(&seq, &raw); err != nil {
			break
		}
		text := condensed(json.RawMessage(raw))
		b.WriteString(text)
		if seq <= prevSeq {
			earlier.WriteString(text)
		} else {
			recent.WriteString(text)
		}
	}
	e := rows.Err()
	rows.Close()
	if err != nil {
		return err
	}
	if e != nil {
		return e
	}
	if strings.TrimSpace(b.String()) == "" {
		_, err = h.execMetadata(
			false,
			s.ID,
			`UPDATE session_analysis
			SET status='done',retry_at='',analyzed_seq=?,result='{}',error='',updated_at=?
			WHERE session_id=?`,
			seq,
			now(),
			s.ID,
		)
		return err
	}
	ws, err := h.workstreams(p.ID)
	if err != nil {
		return err
	}
	known, err := h.records("SELECT key,summary,status FROM tickets WHERE project_id=?", p.ID)
	if err != nil {
		return err
	}
	choices := []map[string]any{}
	for _, w := range ws {
		choices = append(
			choices,
			map[string]any{
				"name":        w.Name,
				"description": clip(w.Description, 400),
				"match_paths": w.MatchPaths,
				"keywords":    w.Keywords,
			},
		)
	}
	candidates, err := h.records(
		"SELECT name,match_paths FROM workstream_candidates WHERE project_id=? ORDER BY name",
		p.ID,
	)
	if err != nil {
		return err
	}
	naming := ""
	if p.WorkstreamNaming == "repo" {
		naming = "Workstream naming: each workstream is a literal git repository name. " +
			"If the chat is about a repository not listed (not cloned yet), " +
			"use that repository's exact name.\n"
	}
	input := naming + "Workstreams: " + string(
		proto.Raw(choices),
	) + "\nCandidates: " + string(
		proto.Raw(candidates),
	) + "\nKnown tickets: " + string(
		proto.Raw(known),
	) + transcriptInput(
		b.String(),
		earlier.String(),
		recent.String(),
		prev,
	)
	raw, err := h.analyzeCall(
		withUsage(ctx, p.ID, "analysis"),
		s.NodeID,
		proto.Message{
			Type:   "rpc",
			Method: "analyze",
			Params: proto.Raw(
				map[string]any{
					"agent":       h.analysisAgent(s.NodeID, s.Agent, p.DefaultAgent),
					"model":       p.AnalysisModel,
					"system":      analysisPrompt,
					"input":       input,
					"json_schema": analysisSchema,
				},
			),
		},
	)
	if err != nil {
		return err
	}
	var reply struct {
		Result Analysis `json:"result"`
	}
	if err = json.Unmarshal(raw, &reply); err != nil {
		return err
	}
	a := reply.Result
	if p.WorkstreamNaming == "repo" {
		names := make([]string, 0, len(ws))
		for _, w := range ws {
			names = append(names, w.Name)
		}
		if repo := repoMention(b.String(), names); repo != "" &&
			!hasWorkstream(names, a.Workstream) {
			a.Workstream = repo
		}
	}
	if !strings.Contains("|done|in_progress|blocked|abandoned|question|", "|"+a.Outcome+"|") ||
		a.Outcome == "" {
		return fmt.Errorf("invalid analysis outcome")
	}
	if a.PrimaryTicket != nil && !validTicket(*a.PrimaryTicket) {
		return fmt.Errorf("invalid primary ticket")
	}
	a.Tickets = rankedTickets(a)
	for _, key := range a.Tickets {
		if !validTicket(key) {
			return fmt.Errorf("invalid analysis ticket")
		}
	}
	h.mu.Lock()
	latest, e := h.session(s.ID)
	if e != nil {
		h.mu.Unlock()
		return e
	}
	wsid := latest.WorkstreamID
	if !latest.ClassificationLocked {
		wsid, err = h.ensureCandidateWorkstream(p.ID, a.Workstream)
	}
	if err != nil {
		h.mu.Unlock()
		return err
	}
	tx, err := h.db.Begin()
	if err != nil {
		h.mu.Unlock()
		return err
	}
	_, err = tx.Exec(
		`UPDATE session_analysis
		SET status='done',retry_at='',analyzed_seq=?,result=?,error='',updated_at=?
		WHERE session_id=?`,
		seq,
		string(proto.Raw(a)),
		now(),
		s.ID,
	)
	if err == nil {
		_, err = tx.Exec(
			`UPDATE sessions
			SET title=CASE WHEN title_locked=0 AND ?<>'' THEN ? ELSE title END,
			summary=?,
			workstream_id=CASE WHEN classification_locked=0 THEN ? ELSE workstream_id END,
			ticket_keys=CASE WHEN classification_locked=0 THEN ? ELSE ticket_keys END
			WHERE id=?`,
			a.Title,
			a.Title,
			a.OneLine,
			wsid,
			string(proto.Raw(unique(a.Tickets))),
			s.ID,
		)
	}
	if err == nil && !latest.ClassificationLocked {
		err = recordAnalysisAgreement(tx, s.ID, wsid)
	}
	keys := a.Tickets
	if latest.ClassificationLocked {
		json.Unmarshal(latest.TicketKeys, &keys)
	}
	for _, key := range keys {
		if err != nil {
			break
		}
		_, err = tx.Exec(
			`INSERT INTO tickets(project_id,key,workstream_id,updated_at)
			VALUES(?,?,?,?)
			ON CONFLICT(project_id,key) DO UPDATE SET updated_at=excluded.updated_at`,
			p.ID,
			key,
			wsid,
			now(),
		)
	}
	if err == nil {
		err = tx.Commit()
	} else {
		tx.Rollback()
	}
	if err == nil {
		h.scheduleMetadata(metadataKey{id: s.ID})
	}
	h.mu.Unlock()
	if err != nil {
		return err
	}
	latest, err = h.session(s.ID)
	if err != nil {
		return err
	}
	h.reportChild(latest, a, false)
	if err = h.chatMemories(latest, a); err != nil {
		return err
	}
	if _, err = h.db.Exec(
		`INSERT INTO memory_generation(project_id,new_analyses)
		VALUES(?,1)
		ON CONFLICT(project_id) DO UPDATE SET new_analyses=new_analyses+1`,
		p.ID,
	); err != nil {
		return err
	}
	h.mu.Lock()
	peer := h.nodes[s.NodeID]
	hasJira := false
	if peer != nil {
		for _, f := range peer.features {
			if f == "jira" {
				hasJira = true
			}
		}
	}
	h.mu.Unlock()
	if hasJira {
		for _, key := range keys {
			raw, e := h.cachedCall(
				ctx,
				s.NodeID,
				proto.Message{
					Type:   "rpc",
					Method: "jira.issue",
					Params: proto.Raw(map[string]string{"key": key}),
				},
				false,
			)
			if e == nil {
				var issue struct {
					Summary string `json:"summary"`
					Status  string `json:"status"`
				}
				if json.Unmarshal(raw, &issue) == nil {
					h.db.Exec(
						"UPDATE tickets SET summary=?,status=?,updated_at=? WHERE project_id=? AND key=?",
						issue.Summary,
						issue.Status,
						now(),
						p.ID,
						key,
					)
				}
			}
		}
	}
	if err = h.reclassifyStored(p.ID); err != nil {
		return err
	}
	if err = h.writeKnowledge(p.ID); err != nil {
		return err
	}
	h.deferDigest(p.ID)
	return nil
}

// A chat is analyzed once it has been left alone this long (or archived), not after every turn.
const analysisQuiet = 20 * time.Minute

func (h *Hub) autoAnalyze() {
	rows, err := h.db.Query(
		`SELECT s.id
		FROM sessions s
		JOIN projects p ON p.id=s.project_id
		LEFT JOIN session_analysis a ON a.session_id=s.id
		WHERE p.auto_analyze=1
		AND s.status IN ('idle','sleeping','exited')
		AND (s.updated_at<=? OR s.archived=1)
		AND ((a.status='pending')
		OR COALESCE((SELECT MAX(seq) FROM session_events WHERE session_id=s.id),0)
		-COALESCE(a.analyzed_seq,0)>=10
		OR EXISTS(
			SELECT 1
			FROM session_events e
			WHERE e.session_id=s.id
			AND e.seq>COALESCE(a.analyzed_seq,0)
			AND e.type='result'
		))`,
		time.Now().Add(-analysisQuiet).UTC().Format(time.RFC3339),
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
		if h.knowledgeJobs.ctx.Err() != nil {
			return
		}
		s, e := h.session(id)
		if e != nil {
			continue
		}
		h.mu.Lock()
		online := h.nodes[s.NodeID] != nil
		h.mu.Unlock()
		if online {
			h.queueAnalysis(id)
		}
	}
}

var digestDelay = 5 * time.Minute

func (h *Hub) deferDigest(project string) {
	k := &h.knowledgeJobs
	k.mu.Lock()
	defer k.mu.Unlock()
	if k.ctx == nil || k.ctx.Err() != nil {
		return
	}
	if timer := k.digests[project]; timer != nil {
		timer.Stop()
	}
	k.digests[project] = time.AfterFunc(digestDelay, func() {
		k.mu.Lock()
		delete(k.digests, project)
		busy := false
		for id := range k.analyses {
			j := k.jobs[k.analyses[id]]
			if j.ProjectID == project {
				busy = true
			}
		}
		k.mu.Unlock()
		if busy {
			h.deferDigest(project)
		} else {
			h.startDigest(project)
		}
	})
}
func (h *Hub) startDigest(project string) Job {
	k := &h.knowledgeJobs
	k.mu.Lock()
	if k.ctx == nil || k.ctx.Err() != nil {
		k.mu.Unlock()
		return Job{Status: "error", Error: "hub closing"}
	}
	if k.digestRunning[project] {
		for _, j := range k.jobs {
			if j.Kind == "digest" && j.ProjectID == project &&
				(j.Status == "running" || j.Status == "paused") {
				k.mu.Unlock()
				return j
			}
		}
	}
	j := Job{
		created:   time.Now().UnixNano(),
		ID:        newID(),
		Kind:      "digest",
		ProjectID: project,
		Status:    "running",
	}
	k.jobs[j.ID] = j
	k.digestRunning[project] = true
	k.wg.Add(1)
	k.mu.Unlock()
	h.publishJob(j)
	go func(j Job) {
		defer k.wg.Done()
		err := h.digestProject(context.WithValue(k.ctx, usageJobID{}, j.ID), project, &j)
		h.finishJob(&j, err)
		k.mu.Lock()
		delete(k.digestRunning, project)
		k.mu.Unlock()
	}(j)
	return j
}

func (k *knowledgeJobs) pruneFinished() {
	done := []Job{}
	for _, j := range k.jobs {
		if j.Status == "done" || j.Status == "error" {
			done = append(done, j)
		}
	}
	sort.Slice(done, func(i, j int) bool { return done[i].created > done[j].created })
	for i := 50; i < len(done); i++ {
		delete(k.jobs, done[i].ID)
	}
}

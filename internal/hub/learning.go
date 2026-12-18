package hub

import (
	"context"
	_ "embed"
	"encoding/json"
	"fmt"
	"log/slog"
	"strings"
	"sync"
	"time"
	"unicode"

	"github.com/example/switchboard/internal/proto"
)

// The learning loop. Chats that did not route cleanly (Generalist, unfiled, low confidence, or
// the later analysis disagreed with the router) pile up per project. Once a project has enough
// unreviewed ones, one cheap Haiku call proposes new roles and workstreams for the user to approve
// and extra keywords for existing descriptions, which are applied silently and audited in
// learn_changes.

//go:embed prompts/learn.md
var learnPrompt string

const (
	learnModel        = defaultTitleModel
	learnMinItems     = 5  // unreviewed pile items before a project gets a call
	learnBatchMax     = 25 // items sent in one call; the rest wait for the next one
	learnPerProject   = 24 * time.Hour
	learnWeekMax      = 7
	learnWeek         = 7 * 24 * time.Hour
	learnMessageRunes = 300
	learnDescRunes    = 300
	learnMaxRoles     = 3
	learnMaxStreams   = 3
	learnMaxEdits     = 10
	learnMaxKeywords  = 6
	learnKeywordRunes = 40
	learnDescMax      = 4000
	learnKeywordsTag  = "\nKeywords: "
)

// learning guards against two learn calls for one project running at once.
type learning struct {
	mu   sync.Mutex
	busy map[string]bool
}

func (l *learning) claim(project string) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.busy == nil {
		l.busy = map[string]bool{}
	}
	if l.busy[project] {
		return false
	}
	l.busy[project] = true
	return true
}

func (l *learning) release(project string) {
	l.mu.Lock()
	delete(l.busy, project)
	l.mu.Unlock()
}

// pileSQL selects the chats worth learning from: live chats with a routing row and ended chats
// from chat_log, that no earlier learn call has seen and that routing handled poorly.
var pileSQL = fmt.Sprintf(`WITH pile AS (
	SELECT s.id sid, s.project_id pid, s.title title, s.created_at at, r.role_id role_id,
		r.role_pick role_pick, r.role_conf role_conf, r.workstream_pick ws_pick,
		r.workstream_conf ws_conf, r.analysis_workstream a_ws, r.analysis_agrees agrees,
		'' first_msg
	FROM session_routing r JOIN sessions s ON s.id=r.session_id
	UNION ALL
	SELECT c.session_id, c.project_id, c.title, c.created_at,
		COALESCE(json_extract(c.routing,'$.role_id'),''),
		COALESCE(json_extract(c.routing,'$.role_pick'),''),
		COALESCE(json_extract(c.routing,'$.role_conf'),0),
		COALESCE(json_extract(c.routing,'$.workstream_pick'),''),
		COALESCE(json_extract(c.routing,'$.workstream_conf'),0),
		COALESCE(json_extract(c.routing,'$.analysis_workstream'),''),
		json_extract(c.routing,'$.analysis_agrees'), c.first_message
	FROM chat_log c
	WHERE c.routing<>'{}' AND c.session_id NOT IN (SELECT id FROM sessions)
), flagged AS (
	SELECT * FROM pile
	WHERE sid NOT IN (SELECT session_id FROM learn_reviewed) AND (
		agrees=0 OR ws_pick='%s' OR role_pick='%s'
		OR (role_pick<>'' AND role_conf<%v) OR (ws_pick<>'' AND ws_conf<%v)
		OR (role_id<>'' AND role_id IN (SELECT id FROM roles WHERE lower(name)=lower('%s')))
	)
)`, routeNew, routeNone, routeRoleMin, routeWorkstreamMin, generalistName)

type pileItem struct {
	ID, Title, FirstMessage, RolePick, WorkstreamPick, AnalysisWorkstream string
	RoleConf, WorkstreamConf                                              float64
}

// pileProjects lists projects with enough unreviewed pile items. One cheap query.
func (h *Hub) pileProjects() ([]string, error) {
	rows, err := h.db.Query(
		pileSQL+" SELECT pid FROM flagged GROUP BY pid HAVING count(*)>=?",
		learnMinItems,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []string
	for rows.Next() {
		var id string
		if err = rows.Scan(&id); err != nil {
			return nil, err
		}
		out = append(out, id)
	}
	return out, rows.Err()
}

// pileItems is the newest unreviewed pile items of a project.
func (h *Hub) pileItems(project string) ([]pileItem, error) {
	rows, err := h.db.Query(
		pileSQL+` SELECT sid,title,first_msg,role_pick,role_conf,ws_pick,ws_conf,a_ws FROM flagged
		WHERE pid=? ORDER BY at DESC, sid LIMIT ?`,
		project,
		learnBatchMax,
	)
	if err != nil {
		return nil, err
	}
	var out []pileItem
	for rows.Next() {
		var it pileItem
		if err = rows.Scan(&it.ID, &it.Title, &it.FirstMessage, &it.RolePick, &it.RoleConf,
			&it.WorkstreamPick, &it.WorkstreamConf, &it.AnalysisWorkstream); err != nil {
			rows.Close()
			return nil, err
		}
		out = append(out, it)
	}
	rows.Close()
	for i := range out {
		if out[i].FirstMessage == "" {
			if ex, err := h.earlyTitleExchanges(out[i].ID, 1); err == nil && len(ex) > 0 {
				out[i].FirstMessage = ex[0].user
			}
		}
	}
	return out, rows.Err()
}

// learnBlocked says whether background work for the project's agent is paused: a usage pause or
// the reserve kept for chats. The learn call is skipped then instead of waiting.
func (h *Hub) learnBlocked(p Project) bool {
	agent := h.analysisAgent(p.NodeID, p.DefaultAgent, p.FallbackAgent)
	var retry string
	if h.db.QueryRow("SELECT retry_at FROM usage_pauses WHERE node_id=? AND agent=?",
		p.NodeID, agent).Scan(&retry) == nil {
		if until, _ := time.Parse(time.RFC3339, retry); until.After(time.Now()) {
			return true
		}
	}
	until, _ := h.reserveHold(p.NodeID, agent)
	return !until.IsZero()
}

// claimLearnRun records a call for the project unless it already had one in the last day or the
// hub had learnWeekMax in the last week. The check and the insert are one statement.
func (h *Hub) claimLearnRun(project string, items int) (string, bool) {
	id, t := newID(), time.Now().UTC()
	res, err := h.db.Exec(
		`INSERT INTO learn_runs(id,project_id,at,items)
		SELECT ?,?,?,? WHERE
			(SELECT count(*) FROM learn_runs WHERE project_id=? AND at>?)=0 AND
			(SELECT count(*) FROM learn_runs WHERE at>?)<?`,
		id, project, t.Format(time.RFC3339), items,
		project, t.Add(-learnPerProject).Format(time.RFC3339),
		t.Add(-learnWeek).Format(time.RFC3339), learnWeekMax,
	)
	if err != nil {
		return "", false
	}
	n, _ := res.RowsAffected()
	return id, n == 1
}

// learnTick runs from the knowledge tick: fills missing workstream descriptions and starts a
// learn call, off the tick, for each project with enough unreviewed pile items.
func (h *Hub) learnTick() {
	h.fillWorkstreamDescriptions()
	ids, err := h.pileProjects()
	if err != nil {
		slog.Warn("learn: pile", "error", err)
		return
	}
	for _, id := range ids {
		if h.learning.claim(id) {
			go func() {
				defer h.learning.release(id)
				h.maybeLearn(id)
			}()
		}
	}
}

// fillWorkstreamDescriptions gives workstreams without a description the first ~300 characters of
// their digest's "What this work is" paragraph. No model call.
func (h *Hub) fillWorkstreamDescriptions() {
	defer recoverJob("fillWorkstreamDescriptions")
	rows, err := h.db.Query(
		`SELECT id,project_id,name,digest_md FROM workstreams
		WHERE trim(description)='' AND digest_md LIKE '%What this work is%'`,
	)
	if err != nil {
		return
	}
	type fill struct{ id, project, name, desc string }
	var fills []fill
	for rows.Next() {
		var id, project, name, digest string
		if rows.Scan(&id, &project, &name, &digest) != nil {
			continue
		}
		if m := whatWorkIs.FindStringSubmatch(digest); m != nil {
			if d := clipPlain(strings.Join(strings.Fields(m[1]), " "), learnDescRunes); d != "" {
				fills = append(fills, fill{id, project, name, d})
			}
		}
	}
	rows.Close()
	for _, f := range fills {
		res, err := h.db.Exec(
			"UPDATE workstreams SET description=? WHERE id=? AND trim(description)=''",
			f.desc,
			f.id,
		)
		if err != nil {
			continue
		}
		if n, _ := res.RowsAffected(); n == 1 {
			h.learnLog("", f.project, "workstream_description", f.id, f.name, "", f.desc)
		}
	}
}

func (h *Hub) learnLog(run, project, kind, id, name, before, after string) {
	h.db.Exec(
		`INSERT INTO learn_changes(run_id,project_id,at,kind,target_id,target_name,before,after)
		VALUES(?,?,?,?,?,?,?,?)`,
		run, project, now(), kind, id, name, before, after,
	)
}

// learnReply is what the model answers.
type learnReply struct {
	Roles []struct {
		Name         string `json:"name"`
		Description  string `json:"description"`
		Instructions string `json:"instructions"`
	} `json:"roles"`
	Workstreams []struct {
		Name    string   `json:"name"`
		Folders []string `json:"folders"`
	} `json:"workstreams"`
	Keywords []struct {
		Kind string   `json:"kind"`
		Name string   `json:"name"`
		Add  []string `json:"add"`
	} `json:"keywords"`
}

// learnInput is the prompt body: current roles and workstreams, then the pile items trimmed.
func learnInput(p Project, roles []Role, wss []Workstream, items []pileItem) string {
	names := map[string]string{}
	var b strings.Builder
	b.WriteString("Project: " + p.Name + "\nCurrent roles:\n")
	for _, r := range roles {
		if r.Enabled {
			desc := firstNonEmptyString(r.Description, clipPlain(r.InstructionsMD, 200))
			b.WriteString("- " + r.Name + ": " + clipRunes(desc, 300) + "\n")
		}
	}
	b.WriteString("Current workstreams:\n")
	for _, w := range wss {
		names[w.ID] = w.Name
		b.WriteString("- " + w.Name + ": " + clipRunes(workstreamBlurb(w), 300) + "\n")
	}
	b.WriteString("Chats that did not route cleanly:\n")
	for i, it := range items {
		fmt.Fprintf(&b, "%d. Title: %s\n   First message: %s\n", i+1,
			clipRunes(it.Title, 80), clipRunes(it.FirstMessage, learnMessageRunes))
		fmt.Fprintf(&b, "   Router: role=%s (%.2f), workstream=%s (%.2f)\n",
			firstNonEmptyString(it.RolePick, "-"), it.RoleConf,
			firstNonEmptyString(it.WorkstreamPick, "-"), it.WorkstreamConf)
		a := firstNonEmptyString(names[it.AnalysisWorkstream], it.AnalysisWorkstream, "-")
		b.WriteString("   Analysis: workstream=" + a + "\n")
	}
	return b.String()
}

// maybeLearn makes one learn call for the project if it has enough unreviewed pile items and the
// caps and the usage pause allow. It holds no hub lock; the model call can take a minute.
func (h *Hub) maybeLearn(project string) {
	defer recoverJob("maybeLearn")
	p, err := h.project(project)
	if err != nil || h.learnBlocked(p) {
		return
	}
	items, err := h.pileItems(project)
	if err != nil || len(items) < learnMinItems {
		return
	}
	run, ok := h.claimLearnRun(project, len(items))
	if !ok {
		return
	}
	roles, err := h.roles(project)
	if err != nil {
		return
	}
	wss, err := h.workstreams(project)
	if err != nil {
		return
	}
	input := learnInput(p, roles, wss, items)
	var reply learnReply
	var raw json.RawMessage
	if h.learnCall != nil {
		raw, err = h.learnCall(p, input)
	} else {
		raw, err = h.askLearn(p, input)
	}
	if err == nil {
		err = json.Unmarshal(raw, &reply)
	}
	if err != nil {
		slog.Warn("learn failed", "project", project, "error", err)
		return
	}
	h.applyLearning(run, p, roles, wss, reply)
	for _, it := range items {
		h.db.Exec(
			"INSERT OR IGNORE INTO learn_reviewed(session_id,project_id,run_id,at) VALUES(?,?,?,?)",
			it.ID, project, run, now(),
		)
	}
	h.db.Exec("UPDATE learn_runs SET ok=1 WHERE id=?", run)
}

// askLearn runs the Haiku call through the analysis node and agent path, counting its spend in
// background_usage as kind "learn".
func (h *Hub) askLearn(p Project, input string) (json.RawMessage, error) {
	agent := h.analysisAgent(p.NodeID, p.DefaultAgent, p.FallbackAgent)
	if h.agentKind(p.NodeID, agent) != "claude" {
		return nil, fmt.Errorf("no Claude agent for the learn call")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
	defer cancel()
	raw, err := h.analyzeCall(
		withUsage(ctx, p.ID, "learn"),
		p.NodeID,
		proto.Message{
			Type:   "rpc",
			Method: "analyze",
			Params: proto.Raw(map[string]any{
				"agent":       agent,
				"model":       learnModel,
				"system":      learnPrompt,
				"input":       input,
				"json_schema": json.RawMessage(learnSchema),
			}),
		},
	)
	if err != nil {
		return nil, err
	}
	var reply struct {
		Result json.RawMessage `json:"result"`
	}
	if err = json.Unmarshal(raw, &reply); err != nil {
		return nil, err
	}
	return reply.Result, nil
}

const learnSchema = `{"type":"object","properties":{` +
	`"roles":{"type":"array","items":{"type":"object","properties":{"name":{"type":"string"},` +
	`"description":{"type":"string"},"instructions":{"type":"string"}},` +
	`"required":["name","description","instructions"],"additionalProperties":false}},` +
	`"workstreams":{"type":"array","items":{"type":"object","properties":{` +
	`"name":{"type":"string"},"folders":{"type":"array","items":{"type":"string"}}},` +
	`"required":["name","folders"],"additionalProperties":false}},` +
	`"keywords":{"type":"array","items":{"type":"object","properties":{` +
	`"kind":{"type":"string","enum":["role","workstream"]},"name":{"type":"string"},` +
	`"add":{"type":"array","items":{"type":"string"}}},` +
	`"required":["kind","name","add"],"additionalProperties":false}}},` +
	`"required":["roles","workstreams","keywords"],"additionalProperties":false}`

// mergeKeywords adds terms to the "Keywords:" line at the end of a description. It returns the
// new description and the terms that were actually new.
func mergeKeywords(desc string, add []string) (string, []string) {
	base, line := desc, ""
	if i := strings.LastIndex(desc, learnKeywordsTag); i >= 0 {
		base, line = desc[:i], desc[i+len(learnKeywordsTag):]
	} else if bare := learnKeywordsTag[1:]; strings.HasPrefix(desc, bare) {
		base, line = "", desc[len(bare):] // description is only a keywords line
	}
	have := map[string]bool{}
	var terms []string
	for _, t := range strings.Split(line, ",") {
		if t = strings.TrimSpace(t); t != "" {
			terms = append(terms, t)
			have[strings.ToLower(t)] = true
		}
	}
	words := " " + strings.Join(strings.FieldsFunc(strings.ToLower(desc), func(r rune) bool {
		return !unicode.IsLetter(r) && !unicode.IsDigit(r)
	}), " ") + " "
	var added []string
	for _, t := range add {
		t = clipRunes(strings.ToLower(strings.Trim(strings.TrimSpace(t), ".,;")), learnKeywordRunes)
		if t == "" || have[t] || strings.Contains(words, " "+t+" ") ||
			len(added) == learnMaxKeywords {
			continue
		}
		have[t] = true
		added = append(added, t)
		terms = append(terms, t)
	}
	if len(added) == 0 {
		return desc, nil
	}
	out := base + learnKeywordsTag + strings.Join(terms, ", ")
	if strings.TrimSpace(base) == "" {
		out = strings.TrimPrefix(learnKeywordsTag, "\n") + strings.Join(terms, ", ")
	}
	if len(out) > learnDescMax {
		return desc, nil
	}
	return out, added
}

// applyLearning files the model's answer: proposals wait for the user, keyword additions apply
// now and are audited. Roles the user edited are never touched silently.
func (h *Hub) applyLearning(
	run string, p Project, roles []Role, wss []Workstream, reply learnReply,
) {
	known := map[string]bool{}
	for _, r := range roles {
		known[strings.ToLower(r.Name)] = true
	}
	for i, r := range reply.Roles {
		name := strings.TrimSpace(r.Name)
		instr := firstNonEmptyString(
			strings.TrimSpace(r.Instructions),
			strings.TrimSpace(r.Description),
		)
		if i >= learnMaxRoles || name == "" || instr == "" || known[strings.ToLower(name)] {
			continue
		}
		known[strings.ToLower(name)] = true
		err := h.proposeRole(
			Role{ProjectID: p.ID, Name: name, Description: strings.TrimSpace(r.Description),
				InstructionsMD: instr}, nil)
		if err == nil {
			h.learnLog(run, p.ID, "role_proposed", "", name, "", r.Description)
		}
	}
	for i, w := range reply.Workstreams {
		name := strings.TrimSpace(w.Name)
		if i >= learnMaxStreams || name == "" || len(name) > 120 {
			continue
		}
		if id, err := h.matchingWorkstream(p.ID, name); err != nil || id != "" {
			continue
		}
		paths := []string{}
		for _, f := range w.Folders {
			if f = strings.TrimSpace(f); f != "" {
				paths = append(paths, f)
			}
		}
		res, err := h.db.Exec(
			`INSERT OR IGNORE INTO workstream_candidates(project_id,name,match_paths) VALUES(?,?,?)`,
			p.ID,
			name,
			string(proto.Raw(unique(paths))),
		)
		if n, _ := res.RowsAffected(); err == nil && n == 1 {
			h.learnLog(run, p.ID, "workstream_proposed", "", name, "", strings.Join(paths, ", "))
		}
	}
	changedRoles := false
	for i, k := range reply.Keywords {
		if i >= learnMaxEdits {
			break
		}
		name := strings.ToLower(strings.TrimSpace(k.Name))
		switch k.Kind {
		case "role":
			for _, r := range roles {
				if strings.ToLower(r.Name) != name || r.Source == "user" {
					continue
				}
				after, added := mergeKeywords(r.Description, k.Add)
				if len(added) == 0 {
					continue
				}
				if _, err := h.db.Exec(
					"UPDATE roles SET description=?,updated_at=? WHERE id=? AND source<>'user'",
					after, now(), r.ID); err == nil {
					changedRoles = true
					h.learnLog(run, p.ID, "role_keywords", r.ID, r.Name, r.Description, after)
				}
			}
		case "workstream":
			for _, w := range wss {
				if strings.ToLower(w.Name) != name {
					continue
				}
				after, added := mergeKeywords(w.Description, k.Add)
				if len(added) == 0 {
					continue
				}
				// Workstreams the user created (manual=1) are theirs to describe.
				res, err := h.db.Exec(
					"UPDATE workstreams SET description=? WHERE id=? AND manual=0", after, w.ID)
				if err != nil {
					continue
				}
				if n, _ := res.RowsAffected(); n > 0 {
					h.learnLog(run, p.ID, "workstream_keywords", w.ID, w.Name, w.Description, after)
				}
			}
		}
	}
	if changedRoles {
		h.memoryPush(p.ID, true)
	}
}

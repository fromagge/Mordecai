package hub

import (
	"database/sql"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"
)

type overviewCache struct {
	mu      sync.Mutex
	entries map[int]cachedOverview
}
type cachedOverview struct {
	at    time.Time
	value *overviewMetrics
}
type metricNode struct {
	ID            string `json:"id"`
	Hostname      string `json:"hostname"`
	Version       string `json:"version"`
	Online        bool   `json:"online"`
	UpdateWaiting bool   `json:"update_waiting"`
}
type metricDay struct {
	Day       string  `json:"day"`
	Project   string  `json:"project_id"`
	Agent     string  `json:"agent"`
	Chats     int     `json:"chats"`
	Turns     int     `json:"turns"`
	Minutes   int     `json:"active_minutes"`
	Cost      float64 `json:"cost"`
	Tokens    int64   `json:"tokens"`
	Limits    int     `json:"limits"`
	PRs       int     `json:"prs"`
	Fallbacks int     `json:"fallbacks"`
}

// metricBackground is what digests, chat analysis and memory spent on a day.
type metricBackground struct {
	Day     string  `json:"day"`
	Project string  `json:"project_id"`
	Kind    string  `json:"kind"`
	Calls   int     `json:"calls"`
	Cost    float64 `json:"cost"`
	Premium int     `json:"premium_requests"`
}
type metricGroup struct {
	Project string `json:"project_id"`
	Kind    string `json:"kind"`
	Name    string `json:"name"`
	Chats   int    `json:"chats"`
}
type metricAgent struct {
	Project string `json:"project_id"`
	Agent   string `json:"agent"`
	Kind    string `json:"kind"`
	Running int    `json:"running"`
	Idle    int    `json:"idle"`
}

// userZone is where the user lives. Overview days start at its midnight and the GitHub PR sync
// runs in its daytime. The reporting zone (UTC-5) has no daylight saving, so one offset covers every day.
var userZone = func() *time.Location {
	if loc, err := time.LoadLocation("America/Panama"); err == nil {
		return loc
	}
	return time.FixedZone("COT", -5*60*60)
}()

// dayShift is the SQLite modifier that moves a UTC time into the user's zone, e.g.
// "-18000 seconds", so date(x,'unixepoch',shift) gives the user's day.
func dayShift(now time.Time) string {
	_, offset := now.In(userZone).Zone()
	return fmt.Sprintf("%+d seconds", offset)
}

// zoned fills a query's {shift} day modifiers with dayShift's value.
func zoned(query, shift string) string { return strings.ReplaceAll(query, "{shift}", shift) }

// userMidnight is the start of the user's day `back` days before now.
func userMidnight(now time.Time, back int) time.Time {
	local := now.In(userZone)
	return time.Date(local.Year(), local.Month(), local.Day(), 0, 0, 0, 0, userZone).
		AddDate(0, 0, -back)
}

type overviewMetrics struct {
	Today        string             `json:"today"`
	Daily        []metricDay        `json:"daily"`
	Background   []metricBackground `json:"background"`
	Groups       []metricGroup      `json:"groups"`
	Agents       []metricAgent      `json:"agents"`
	Nodes        []metricNode       `json:"nodes"`
	JobErrors    int                `json:"job_errors_24h"`
	CacheHitRate *float64           `json:"cache_hit_rate"`
	GPU          metricGPU          `json:"gpu"`
}

func (h *Hub) readNotifications(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Items []struct {
			ID  string `json:"id"`
			Seq int64  `json:"seq"`
		} `json:"items"`
	}
	if err := decode(w, r, &body); err != nil {
		respond(w, 400, map[string]string{"error": err.Error()})
		return
	}
	if len(body.Items) == 0 || len(body.Items) > 1000 {
		respond(w, 400, map[string]string{"error": "expected 1–1000 items"})
		return
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	tx, err := h.db.Begin()
	if err != nil {
		respond(w, 500, map[string]string{"error": err.Error()})
		return
	}
	defer tx.Rollback()
	for _, item := range body.Items {
		res, e := tx.Exec(
			"UPDATE sessions SET read_seq=MAX(read_seq,?) WHERE id=? AND ?>=0 AND ?<=attention_seq",
			item.Seq,
			item.ID,
			item.Seq,
			item.Seq,
		)
		if e != nil {
			err = e
			break
		}
		n, _ := res.RowsAffected()
		if n == 0 {
			err = fmt.Errorf("unknown session or invalid sequence")
			break
		}
	}
	if err != nil {
		respond(w, 400, map[string]string{"error": err.Error()})
		return
	}
	if err = tx.Commit(); err != nil {
		respond(w, 500, map[string]string{"error": err.Error()})
		return
	}
	out := []Session{}
	for _, item := range body.Items {
		s, e := h.session(item.ID)
		if e == nil {
			out = append(out, s)
			h.scheduleMetadata(metadataKey{id: item.ID})
		}
	}
	respond(w, 200, out)
}

func (h *Hub) metricsAPI(w http.ResponseWriter, r *http.Request) {
	days := 14
	if v := r.URL.Query().Get("days"); v != "" {
		n, err := strconv.Atoi(v)
		if err != nil || (n != 7 && n != 14 && n != 30) {
			respond(w, 400, map[string]string{"error": "days must be 7, 14 or 30"})
			return
		}
		days = n
	}
	c := &h.metricsCache
	c.mu.Lock()
	defer c.mu.Unlock()
	if entry, ok := c.entries[days]; ok && time.Since(entry.at) < time.Minute {
		respond(w, 200, entry.value)
		return
	}
	v, err := h.metrics(days, time.Now().UTC())
	if err != nil {
		respond(w, 500, map[string]string{"error": err.Error()})
		return
	}
	if c.entries == nil {
		c.entries = map[int]cachedOverview{}
	}
	c.entries[days] = cachedOverview{at: time.Now(), value: v}
	respond(w, 200, v)
}

// addGitHubPRs counts PRs synced from GitHub as created, once per URL. A PR goes to the chat
// that mentioned it (project and agent) when there is one, else to its node's project.
func (h *Hub) addGitHubPRs(out *overviewMetrics, start time.Time, shift string) error {
	rows, err := h.db.Query(
		zoned(`WITH g AS (
		SELECT url,MIN(created_at) created_at
		FROM github_prs
		WHERE created_at>=?
		GROUP BY url
		), linked AS (
		SELECT g.*,(
			SELECT p.rowid FROM session_prs p WHERE p.url=g.url
			ORDER BY p.kind='created' DESC,p.seq LIMIT 1
		) pr
		FROM g
		)
		SELECT date(l.created_at,'unixepoch','{shift}'),
		COALESCE(s.project_id,(
			SELECT pr.id FROM github_prs x JOIN projects pr ON pr.node_id=x.node_id
			WHERE x.url=l.url ORDER BY pr.rowid LIMIT 1
		),''),
		COALESCE(e.metric_agent,'')
		FROM linked l
		LEFT JOIN session_prs p ON p.rowid=l.pr
		LEFT JOIN sessions s ON s.id=p.session_id
		LEFT JOIN session_events e ON e.session_id=p.session_id AND e.seq=p.seq`, shift),
		start.Unix(),
	)
	if err != nil {
		return err
	}
	defer rows.Close()
	index := map[[3]string]int{}
	for i, d := range out.Daily {
		index[[3]string{d.Day, d.Project, d.Agent}] = i
	}
	for rows.Next() {
		var d metricDay
		if err = rows.Scan(&d.Day, &d.Project, &d.Agent); err != nil {
			return err
		}
		key := [3]string{d.Day, d.Project, d.Agent}
		if i, ok := index[key]; ok {
			out.Daily[i].PRs++
			continue
		}
		d.PRs = 1
		index[key] = len(out.Daily)
		out.Daily = append(out.Daily, d)
	}
	return rows.Err()
}

func (h *Hub) metrics(days int, now time.Time) (*overviewMetrics, error) {
	start := userMidnight(now, max(days-1, 7))
	shift := dayShift(now)
	out := &overviewMetrics{
		Today:      now.In(userZone).Format("2006-01-02"),
		Daily:      []metricDay{},
		Background: []metricBackground{},
		Groups:     []metricGroup{},
		Agents:     []metricAgent{},
	}
	rows, err := h.db.Query(
		zoned(`WITH results AS (
		SELECT session_id,seq,created_at,json,metric_agent,
		COALESCE(json_extract(json,'$.total_cost_usd'),json_extract(json,'$.cost_usd'),0) AS cost,
		COALESCE((
			SELECT json_extract(p.json,'$.total_cost_usd')
			FROM session_events p
			WHERE p.session_id=e.session_id
			AND p.seq<e.seq
			AND p.metric_agent=e.metric_agent
			AND p.type='result'
			ORDER BY p.seq DESC
			LIMIT 1
		),0) AS prev
		FROM session_events e
		WHERE type='result' AND created_at>=?
		), facts AS (
		SELECT date(created_at,'{shift}') day,id session_id,initial_agent agent,1 chats,0 turns,0 minutes,
		0 cost,0 tokens,0 limits,0 prs,0 fallbacks
		FROM sessions
		WHERE created_at>=?
		UNION ALL
		SELECT date(e.created_at,'unixepoch','{shift}'),e.session_id,e.metric_agent,0,
		CASE WHEN e.type='user' AND NOT EXISTS(
			SELECT 1
			FROM json_each(
				CASE WHEN json_type(e.json,'$.message.content')='array'
				THEN json_extract(e.json,'$.message.content')
				ELSE '[]' END
			)
			WHERE json_extract(value,'$.type')='tool_result'
		) THEN 1 ELSE 0 END,0,0,0,
		CASE WHEN e.type IN ('result','error','system') AND (
			lower(e.json) LIKE '%rate_limit%'
			OR lower(e.json) LIKE '%usage_limit%'
			OR lower(e.json) LIKE '%usage limit%'
			OR lower(e.json) LIKE '%rate limit%'
		) THEN 1 ELSE 0 END,0,0
		FROM session_events e
		WHERE e.created_at>=?
		UNION ALL
		SELECT date(created_at,'unixepoch','{shift}'),session_id,metric_agent,0,0,
		COUNT(DISTINCT created_at/60),0,0,0,0,0
		FROM session_events
		WHERE created_at>=? AND type IN ('user','assistant','result','text')
		GROUP BY session_id,metric_agent,date(created_at,'unixepoch','{shift}')
		UNION ALL
		SELECT date(created_at,'unixepoch','{shift}'),session_id,metric_agent,0,0,0,
		CASE WHEN json_type(json,'$.total_cost_usd') IS NOT NULL
		THEN MAX(0,cost-CASE WHEN cost>=prev THEN prev ELSE 0 END)
		ELSE cost END,
		COALESCE(json_extract(json,'$.usage.input_tokens'),0)
		+COALESCE(json_extract(json,'$.usage.output_tokens'),0)
		+CASE WHEN json_extract(json,'$.agent')='codex' THEN 0
		ELSE COALESCE(json_extract(json,'$.usage.cache_read_input_tokens'),0)
		+COALESCE(json_extract(json,'$.usage.cache_creation_input_tokens'),0) END,0,0,0
		FROM results
		WHERE created_at>=?
		UNION ALL
		SELECT date(e.created_at,'unixepoch','{shift}'),p.session_id,e.metric_agent,0,0,0,0,0,0,COUNT(*),0
		FROM session_prs p
		JOIN session_events e ON e.session_id=p.session_id AND e.seq=p.seq
		WHERE p.kind='created' AND e.created_at>=?
		AND NOT EXISTS(SELECT 1 FROM github_prs g WHERE g.url=p.url)
		GROUP BY p.session_id,e.metric_agent,date(e.created_at,'unixepoch','{shift}')
		UNION ALL
		SELECT date(created_at,'unixepoch','{shift}'),session_id,agent,0,0,0,0,0,0,0,1
		FROM agent_fallbacks
		WHERE created_at>=? AND (
			lower(agent) LIKE '%codex%'
			OR EXISTS(
				SELECT 1
				FROM sessions owner
				JOIN nodes n ON n.id=owner.node_id,json_each(n.agents) j
				WHERE owner.id=agent_fallbacks.session_id
				AND json_extract(j.value,'$.name')=agent_fallbacks.agent
				AND json_extract(j.value,'$.kind')='codex'
			)
		)
		)
		SELECT f.day,s.project_id,f.agent,SUM(chats),SUM(turns),SUM(minutes),SUM(cost),SUM(tokens),
		SUM(limits),SUM(prs),SUM(fallbacks)
		FROM facts f
		JOIN sessions s ON s.id=f.session_id
		GROUP BY f.day,s.project_id,f.agent
		ORDER BY f.day,s.project_id,f.agent`, shift),
		start.Unix(),
		start.Format(time.RFC3339),
		start.Unix(),
		start.Unix(),
		start.Unix(),
		start.Unix(),
		start.Unix(),
	)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var d metricDay
		if err = rows.Scan(
			&d.Day,
			&d.Project,
			&d.Agent,
			&d.Chats,
			&d.Turns,
			&d.Minutes,
			&d.Cost,
			&d.Tokens,
			&d.Limits,
			&d.PRs,
			&d.Fallbacks,
		); err != nil {
			rows.Close()
			return nil, err
		}
		out.Daily = append(out.Daily, d)
	}
	err = rows.Err()
	rows.Close()
	if err != nil {
		return nil, err
	}
	if err = h.addGitHubPRs(out, start, shift); err != nil {
		return nil, err
	}
	rows, err = h.db.Query(
		zoned(`SELECT date(created_at,'unixepoch','{shift}'),project_id,kind,COUNT(*),
		SUM(cost_usd),SUM(premium_requests)
		FROM background_usage
		WHERE created_at>=?
		GROUP BY 1,2,3
		ORDER BY 1,2,3`, shift),
		start.Unix(),
	)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var b metricBackground
		if err = rows.Scan(&b.Day, &b.Project, &b.Kind, &b.Calls, &b.Cost, &b.Premium); err != nil {
			rows.Close()
			return nil, err
		}
		out.Background = append(out.Background, b)
	}
	err = rows.Err()
	rows.Close()
	if err != nil {
		return nil, err
	}
	rangeStart := userMidnight(now, days-1).UTC().Format(time.RFC3339)
	rows, err = h.db.Query(
		`SELECT s.project_id,'workstream',COALESCE(w.name,'Unsorted'),COUNT(*)
		FROM sessions s
		LEFT JOIN workstreams w ON w.id=s.workstream_id
		WHERE s.updated_at>=?
		GROUP BY s.project_id,s.workstream_id
		UNION ALL
		SELECT s.project_id,'ticket',j.value,COUNT(DISTINCT s.id)
		FROM sessions s,json_each(s.ticket_keys) j
		WHERE s.updated_at>=?
		GROUP BY s.project_id,j.value`,
		rangeStart,
		rangeStart,
	)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var g metricGroup
		if err = rows.Scan(&g.Project, &g.Kind, &g.Name, &g.Chats); err != nil {
			rows.Close()
			return nil, err
		}
		out.Groups = append(out.Groups, g)
	}
	err = rows.Err()
	rows.Close()
	if err != nil {
		return nil, err
	}
	rows, err = h.db.Query(
		`SELECT s.project_id,s.agent,
		COALESCE((
			SELECT json_extract(j.value,'$.kind')
			FROM nodes n,json_each(n.agents) j
			WHERE n.id=s.node_id AND json_extract(j.value,'$.name')=s.agent
			LIMIT 1
		),'unknown'),
		SUM(s.status='running'),SUM(s.status='idle')
		FROM sessions s
		WHERE s.archived=0
		GROUP BY s.project_id,s.agent`,
	)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var a metricAgent
		if err = rows.Scan(&a.Project, &a.Agent, &a.Kind, &a.Running, &a.Idle); err != nil {
			rows.Close()
			return nil, err
		}
		out.Agents = append(out.Agents, a)
	}
	err = rows.Err()
	rows.Close()
	if err != nil {
		return nil, err
	}
	if out.GPU, err = h.gpuMetrics(days, now); err != nil {
		return nil, err
	}
	out.Nodes = []metricNode{}
	h.mu.Lock()
	for _, n := range h.Config.Nodes {
		node := metricNode{ID: n.ID, Online: h.nodes[n.ID] != nil}
		err = h.db.QueryRow("SELECT hostname,version FROM nodes WHERE id=?", n.ID).
			Scan(&node.Hostname, &node.Version)
		if err != nil && err != sql.ErrNoRows {
			h.mu.Unlock()
			return nil, err
		}
		node.UpdateWaiting = node.Online && h.Config.Version != "" && node.Version != "" &&
			node.Version != h.Config.Version
		out.Nodes = append(out.Nodes, node)
	}
	h.mu.Unlock()
	hits, misses := h.rpcCache.hits.Load(), h.rpcCache.misses.Load()
	if hits+misses > 0 {
		rate := float64(hits) / float64(hits+misses)
		out.CacheHitRate = &rate
	}
	h.knowledgeJobs.mu.Lock()
	defer h.knowledgeJobs.mu.Unlock()
	for _, j := range h.knowledgeJobs.jobs {
		if j.Status == "error" && j.finished >= now.Add(-24*time.Hour).UnixNano() {
			out.JobErrors++
		}
	}
	return out, nil
}

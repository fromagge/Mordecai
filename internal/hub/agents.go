package hub

import (
	"encoding/json"
	"time"

	"github.com/example/switchboard/internal/proto"
)

// projectAgent is one agent profile on a project's node, for the project's
// Agents tab: what it is, its role in the project, its account-wide limits
// (shared by every project on that node) and this project's usage of it.
type projectAgent struct {
	proto.Agent
	Default  bool            `json:"default"`
	Fallback bool            `json:"fallback"`
	Running  int             `json:"running"`
	Idle     int             `json:"idle"`
	Limits   json.RawMessage `json:"limits,omitempty"`
	LimitsAt int64           `json:"limits_at,omitempty"`
	Pause    *agentPause     `json:"pause,omitempty"`
	Hold     *agentPause     `json:"hold,omitempty"`
	// PremiumMonth is the Copilot account's monthly premium requests, from GitHub.
	PremiumMonth *premiumMonth `json:"premium_month,omitempty"`
	Usage        agentUsage    `json:"usage"`
}

type agentPause struct {
	RetryAt string `json:"retry_at"`
	Message string `json:"message"`
}

type agentUsage struct {
	Chats             int     `json:"chats"`
	Turns             int     `json:"turns"`
	Minutes           int     `json:"active_minutes"`
	Cost              float64 `json:"cost"`
	Tokens            int64   `json:"tokens"`
	Premium           int     `json:"premium_requests"`
	LimitHits         int     `json:"limit_hits"`
	Fallbacks         int     `json:"fallbacks"`
	BackgroundCalls   int     `json:"background_calls"`
	BackgroundCost    float64 `json:"background_cost"`
	BackgroundPremium int     `json:"background_premium"`
}

// premiumTurns is one row per Copilot turn with the premium requests that turn
// used. Copilot reports a running total per chat, so each turn is the rise over
// the chat's previous turn (a drop means the CLI started a new count).
const premiumTurns = `SELECT agent,project_id,created_at,
	CASE WHEN total>=prev THEN total-prev ELSE total END AS premium
	FROM (SELECT e.metric_agent AS agent,s.project_id,e.created_at,
		COALESCE(json_extract(e.json,'$.premium_requests'),0) AS total,
		COALESCE(LAG(json_extract(e.json,'$.premium_requests'))
			OVER (PARTITION BY e.session_id ORDER BY e.seq),0) AS prev
		FROM session_events e
		JOIN sessions s ON s.id=e.session_id
		WHERE e.type='result' AND e.metric_agent<>''
			AND json_extract(e.json,'$.premium_requests') IS NOT NULL)`

func (h *Hub) projectAgents(project string, days int) (map[string]any, error) {
	p, err := h.project(project)
	if err != nil {
		return nil, err
	}
	var raw string
	h.db.QueryRow("SELECT COALESCE(agents,'[]') FROM nodes WHERE id=?", p.NodeID).Scan(&raw)
	var profiles []proto.Agent
	json.Unmarshal([]byte(raw), &profiles)
	byName := map[string]*projectAgent{}
	out := []*projectAgent{}
	add := func(a proto.Agent) *projectAgent {
		if pa := byName[a.Name]; pa != nil {
			return pa
		}
		pa := &projectAgent{Agent: a}
		byName[a.Name] = pa
		out = append(out, pa)
		return pa
	}
	for _, a := range profiles {
		add(a)
	}
	// Agents the project names, even if the node no longer lists them.
	for _, name := range []string{p.DefaultAgent, p.FallbackAgent} {
		if name != "" {
			add(proto.Agent{Name: name, Kind: "unknown"})
		}
	}
	start := time.Now().UTC().AddDate(0, 0, -days+1)
	start = time.Date(start.Year(), start.Month(), start.Day(), 0, 0, 0, 0, time.UTC)
	m, err := h.metrics(days, time.Now().UTC())
	if err != nil {
		return nil, err
	}
	for _, d := range m.Daily {
		if d.Project != project || d.Day < start.Format("2006-01-02") || d.Agent == "" {
			continue
		}
		u := &add(proto.Agent{Name: d.Agent, Kind: "unknown"}).Usage
		u.Chats += d.Chats
		u.Turns += d.Turns
		u.Minutes += d.Minutes
		u.Cost += d.Cost
		u.Tokens += d.Tokens
		u.LimitHits += d.Limits
		u.Fallbacks += d.Fallbacks
	}
	rows, err := h.records(
		`SELECT agent,SUM(premium) AS premium FROM (`+premiumTurns+`)
		WHERE created_at>=? AND project_id=? GROUP BY agent`,
		start.Unix(),
		project,
	)
	if err != nil {
		return nil, err
	}
	for _, r := range rows {
		add(proto.Agent{Name: r["agent"].(string), Kind: "unknown"}).Usage.Premium += int(
			asInt(r["premium"]),
		)
	}
	rows, err = h.records(
		`SELECT agent,COUNT(*) AS calls,SUM(cost_usd) AS cost,SUM(premium_requests) AS premium
		FROM background_usage
		WHERE project_id=? AND created_at>=? AND agent<>''
		GROUP BY agent`,
		project,
		start.Unix(),
	)
	if err != nil {
		return nil, err
	}
	for _, r := range rows {
		u := &add(proto.Agent{Name: r["agent"].(string), Kind: "unknown"}).Usage
		u.BackgroundCalls += int(asInt(r["calls"]))
		u.BackgroundCost += asFloat(r["cost"])
		u.BackgroundPremium += int(asInt(r["premium"]))
	}
	rows, err = h.records(
		`SELECT agent,SUM(status='running') AS running,SUM(status='idle') AS idle
		FROM sessions
		WHERE project_id=? AND archived=0 AND delete_pending=0
		GROUP BY agent`,
		project,
	)
	if err != nil {
		return nil, err
	}
	for _, r := range rows {
		if pa := byName[r["agent"].(string)]; pa != nil {
			pa.Running, pa.Idle = int(asInt(r["running"])), int(asInt(r["idle"]))
		}
	}
	for _, pa := range out {
		pa.Default, pa.Fallback = pa.Name == p.DefaultAgent, pa.Name == p.FallbackAgent
		if pa.Kind == "copilot" {
			go h.refreshCopilotQuota(p.NodeID, pa.Name)
		}
		var limits string
		if h.db.QueryRow(
			"SELECT json,at FROM agent_limits WHERE node_id=? AND agent=?",
			p.NodeID,
			pa.Name,
		).
			Scan(&limits, &pa.LimitsAt) ==
			nil {
			var e struct {
				Info json.RawMessage `json:"rate_limit_info"`
			}
			if json.Unmarshal([]byte(limits), &e) == nil {
				pa.Limits = e.Info
			}
			pa.PremiumMonth = copilotMonth(limits)
		}
		var pause agentPause
		if h.db.QueryRow(
			"SELECT retry_at,message FROM usage_pauses WHERE node_id=? AND agent=?",
			p.NodeID,
			pa.Name,
		).
			Scan(&pause.RetryAt, &pause.Message) ==
			nil {
			if until, _ := time.Parse(time.RFC3339, pause.RetryAt); until.After(time.Now()) {
				pa.Pause = &pause
			}
		}
		if until, why := h.reserveHold(p.NodeID, pa.Name); !until.IsZero() {
			pa.Hold = &agentPause{RetryAt: until.UTC().Format(time.RFC3339), Message: why}
		}
	}
	// Agents seen only in history (removed from the node, not named by the project) are hidden.
	shown := out[:0]
	for _, pa := range out {
		if pa.Kind != "unknown" || pa.Default || pa.Fallback {
			shown = append(shown, pa)
		}
	}
	return map[string]any{"node_id": p.NodeID, "days": days, "agents": shown}, nil
}

func asInt(v any) int64 {
	switch n := v.(type) {
	case int64:
		return n
	case float64:
		return int64(n)
	}
	return 0
}

func asFloat(v any) float64 {
	switch n := v.(type) {
	case int64:
		return float64(n)
	case float64:
		return n
	}
	return 0
}

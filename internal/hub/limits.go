package hub

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strconv"
	"time"
)

// Background work (analysis, digests, memory) leaves the end of an account's limit windows to
// chats: once a window is used past the reserve (settings key limits.reserve, a percentage, 80 by
// default; 100 turns it off), background calls wait for that window to reset. The windows come
// from the rate_limit_event Claude sends with every turn, stored in agent_limits.
const defaultReserve = 80

var limitWindows = []struct{ key, label string }{{"five_hour", "5-hour"}, {"seven_day", "7-day"}}

type limitReport struct {
	Info struct {
		Windows map[string]struct {
			Utilization float64 `json:"utilization"`
			ResetsAt    int64   `json:"resetsAt"`
		} `json:"unifiedWindows"`
	} `json:"rate_limit_info"`
}

func (h *Hub) reserve() int {
	if v, err := strconv.Atoi(h.setting("limits.reserve")); err == nil && v >= 50 && v <= 100 {
		return v
	}
	return defaultReserve
}

// reserveHold says until when background work on an agent waits, and why; zero when it doesn't.
func (h *Hub) reserveHold(node, agent string) (time.Time, string) {
	reserve := h.reserve()
	var raw string
	if reserve >= 100 ||
		h.db.QueryRow("SELECT json FROM agent_limits WHERE node_id=? AND agent=?", node, agent).
			Scan(&raw) !=
			nil {
		return time.Time{}, ""
	}
	var r limitReport
	json.Unmarshal([]byte(raw), &r)
	var until time.Time
	why := ""
	for _, lw := range limitWindows {
		w, ok := r.Info.Windows[lw.key]
		reset := time.Unix(w.ResetsAt, 0)
		if ok && w.Utilization*100 >= float64(reserve) && reset.After(time.Now()) &&
			reset.After(until) {
			until = reset
			why = fmt.Sprintf(
				"%s limit at %d%%: the rest is kept for chats",
				lw.label,
				int(w.Utilization*100+0.5),
			)
		}
	}
	return until, why
}

type limitAgent struct {
	NodeID   string          `json:"node_id"`
	Agent    string          `json:"agent"`
	Kind     string          `json:"kind"`
	Limits   json.RawMessage `json:"limits,omitempty"`
	LimitsAt int64           `json:"limits_at,omitempty"`
	Pause    *agentPause     `json:"pause,omitempty"`
	Hold     *agentPause     `json:"hold,omitempty"`
	Projects []string        `json:"projects"`
}

// limitsOverview is every agent on every node with what it reports about its limits, a usage
// pause, and a reserve hold, plus the projects that use it, for the at-a-glance indicator.
func (h *Hub) limitsOverview() ([]limitAgent, error) {
	rows, err := h.db.Query("SELECT id,agents FROM nodes ORDER BY id")
	if err != nil {
		return nil, err
	}
	out := []limitAgent{}
	for rows.Next() {
		var node, raw string
		if rows.Scan(&node, &raw) != nil {
			continue
		}
		var agents []struct{ Name, Kind string }
		json.Unmarshal([]byte(raw), &agents)
		for _, a := range agents {
			out = append(
				out,
				limitAgent{NodeID: node, Agent: a.Name, Kind: a.Kind, Projects: []string{}},
			)
		}
	}
	rows.Close()
	projects, err := h.projects()
	if err != nil {
		return nil, err
	}
	for i := range out {
		a := &out[i]
		for _, p := range projects {
			if p.NodeID == a.NodeID && (p.DefaultAgent == a.Agent || p.FallbackAgent == a.Agent) {
				a.Projects = append(a.Projects, p.ID)
			}
		}
		var limits string
		if h.db.QueryRow(
			"SELECT json,at FROM agent_limits WHERE node_id=? AND agent=?",
			a.NodeID,
			a.Agent,
		).
			Scan(&limits, &a.LimitsAt) ==
			nil {
			var e struct {
				Info json.RawMessage `json:"rate_limit_info"`
			}
			if json.Unmarshal([]byte(limits), &e) == nil {
				a.Limits = e.Info
			}
		}
		var pause agentPause
		if h.db.QueryRow(
			"SELECT retry_at,message FROM usage_pauses WHERE node_id=? AND agent=?",
			a.NodeID,
			a.Agent,
		).
			Scan(&pause.RetryAt, &pause.Message) ==
			nil {
			if until, _ := time.Parse(time.RFC3339, pause.RetryAt); until.After(time.Now()) {
				a.Pause = &pause
			}
		}
		if until, why := h.reserveHold(a.NodeID, a.Agent); !until.IsZero() {
			a.Hold = &agentPause{RetryAt: until.UTC().Format(time.RFC3339), Message: why}
		}
	}
	return out, nil
}

func (h *Hub) limitsAPI(w http.ResponseWriter, r *http.Request) bool {
	switch {
	case r.URL.Path == "/api/limits" && r.Method == http.MethodGet:
		agents, err := h.limitsOverview()
		if err != nil {
			fail(w, 500, err)
			return true
		}
		respond(w, 200, map[string]any{"reserve": h.reserve(), "agents": agents})
	case r.URL.Path == "/api/limits" && r.Method == http.MethodPost:
		var body struct {
			Reserve int `json:"reserve"`
		}
		if err := decode(w, r, &body); err != nil {
			fail(w, 400, err)
			return true
		}
		if body.Reserve < 50 || body.Reserve > 100 {
			fail(w, 400, fmt.Errorf("reserve must be between 50 and 100"))
			return true
		}
		if err := h.putSetting("limits.reserve", strconv.Itoa(body.Reserve)); err != nil {
			fail(w, 500, err)
			return true
		}
		respond(w, 200, map[string]int{"reserve": body.Reserve})
	default:
		return false
	}
	return true
}

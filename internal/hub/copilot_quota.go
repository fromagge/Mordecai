package hub

import (
	"context"
	"encoding/json"
	"sync"
	"time"

	"github.com/example/switchboard/internal/proto"
)

// Copilot bills premium requests per account per month and only GitHub knows
// the allowance, so the hub asks the node (gh api) now and then and keeps the
// answer in agent_limits as {"copilot_quota":{...}}.
const copilotQuotaEvery = 10 * time.Minute

type copilotQuota struct {
	Plan             string  `json:"plan,omitempty"`
	Entitlement      int     `json:"entitlement"`
	Remaining        int     `json:"remaining"`
	PercentRemaining float64 `json:"percent_remaining"`
	Unlimited        bool    `json:"unlimited"`
	OveragePermitted bool    `json:"overage_permitted"`
	OverageCount     int     `json:"overage_count"`
	ResetsAt         int64   `json:"resets_at"`
}

var copilotQuotaAsked = struct {
	sync.Mutex
	at map[string]time.Time
}{at: map[string]time.Time{}}

// refreshCopilotQuota asks an online node for the quota unless it was asked
// recently. It never wakes a sleeping node; call it in a goroutine.
func (h *Hub) refreshCopilotQuota(node, agent string) {
	if h.agentKind(node, agent) != "copilot" {
		return
	}
	key := node + "\x00" + agent
	copilotQuotaAsked.Lock()
	if time.Since(copilotQuotaAsked.at[key]) < copilotQuotaEvery {
		copilotQuotaAsked.Unlock()
		return
	}
	copilotQuotaAsked.at[key] = time.Now()
	copilotQuotaAsked.Unlock()
	h.mu.Lock()
	online := h.nodes[node] != nil
	h.mu.Unlock()
	if !online {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 45*time.Second)
	defer cancel()
	raw, err := h.call(ctx, node, proto.Message{Type: "rpc", Method: "copilot.quota"})
	if err != nil {
		return // older node, gh missing or signed out: keep the last answer
	}
	var q copilotQuota
	if json.Unmarshal(raw, &q) != nil || (q.Entitlement == 0 && !q.Unlimited) {
		return
	}
	h.db.Exec(
		`INSERT INTO agent_limits(node_id,agent,json,at) VALUES(?,?,?,unixepoch())
		ON CONFLICT(node_id,agent) DO UPDATE SET json=excluded.json,at=excluded.at`,
		node,
		agent,
		string(proto.Raw(map[string]any{"copilot_quota": q})),
	)
}

// premiumMonth is what the Agents page shows for a Copilot account.
type premiumMonth struct {
	Used      int   `json:"used"`
	Allowance int   `json:"allowance"`
	Unlimited bool  `json:"unlimited,omitempty"`
	Overage   bool  `json:"overage_permitted,omitempty"`
	ResetsAt  int64 `json:"resets_at"`
}

func copilotMonth(stored string) *premiumMonth {
	var e struct {
		Quota *copilotQuota `json:"copilot_quota"`
	}
	if json.Unmarshal([]byte(stored), &e) != nil || e.Quota == nil {
		return nil
	}
	q := e.Quota
	used := q.Entitlement - q.Remaining + q.OverageCount
	if used < 0 {
		used = 0
	}
	return &premiumMonth{
		Used:      used,
		Allowance: q.Entitlement,
		Unlimited: q.Unlimited,
		Overage:   q.OveragePermitted,
		ResetsAt:  q.ResetsAt,
	}
}

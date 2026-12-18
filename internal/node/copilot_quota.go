package node

import (
	"context"
	"encoding/json"
	"fmt"
	"math"
	"time"
)

// CopilotQuota is the account's monthly premium request allowance as GitHub
// reports it; Copilot bills per account, so every project shares it.
type CopilotQuota struct {
	Plan             string  `json:"plan,omitempty"`
	Entitlement      int     `json:"entitlement"`
	Remaining        int     `json:"remaining"`
	PercentRemaining float64 `json:"percent_remaining"`
	Unlimited        bool    `json:"unlimited"`
	OveragePermitted bool    `json:"overage_permitted"`
	OverageCount     int     `json:"overage_count"`
	ResetsAt         int64   `json:"resets_at"`
}

// fetchCopilotQuota asks GitHub (through gh, signed in as the Copilot account) for
// the premium request quota. Only the quota fields are kept.
func fetchCopilotQuota(ctx context.Context) (CopilotQuota, error) {
	raw, err := ghRun(ctx, "api", "/copilot_internal/user")
	if err != nil {
		return CopilotQuota{}, err
	}
	return parseCopilotQuota(raw)
}

func parseCopilotQuota(raw []byte) (CopilotQuota, error) {
	var d struct {
		Plan      string `json:"copilot_plan"`
		ResetDate string `json:"quota_reset_date"`
		ResetUTC  string `json:"quota_reset_date_utc"`
		Snapshots struct {
			Premium *struct {
				Entitlement      float64 `json:"entitlement"`
				Remaining        float64 `json:"remaining"`
				PercentRemaining float64 `json:"percent_remaining"`
				Unlimited        bool    `json:"unlimited"`
				OveragePermitted bool    `json:"overage_permitted"`
				OverageCount     float64 `json:"overage_count"`
			} `json:"premium_interactions"`
		} `json:"quota_snapshots"`
	}
	if err := json.Unmarshal(raw, &d); err != nil {
		return CopilotQuota{}, err
	}
	p := d.Snapshots.Premium
	if p == nil {
		return CopilotQuota{}, fmt.Errorf("GitHub reported no premium request quota")
	}
	q := CopilotQuota{
		Plan:             d.Plan,
		Entitlement:      int(math.Round(p.Entitlement)),
		Remaining:        int(math.Round(p.Remaining)),
		PercentRemaining: p.PercentRemaining,
		Unlimited:        p.Unlimited,
		OveragePermitted: p.OveragePermitted,
		OverageCount:     int(math.Round(p.OverageCount)),
	}
	for _, s := range []string{d.ResetUTC, d.ResetDate} {
		for _, layout := range []string{time.RFC3339, "2006-01-02"} {
			if t, err := time.Parse(layout, s); err == nil && q.ResetsAt == 0 {
				q.ResetsAt = t.Unix()
			}
		}
	}
	return q, nil
}

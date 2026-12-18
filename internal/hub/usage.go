package hub

import (
	"context"
	"encoding/json"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/example/switchboard/internal/proto"
)

type usageJobID struct{}

// usageScope tags an analyzeCall with the project and kind of work it is for,
// so what it reports spending lands in background_usage.
type usageScope struct{ project, kind string }

func withUsage(ctx context.Context, project, kind string) context.Context {
	return context.WithValue(ctx, usageScope{}, usageScope{project, kind})
}

// recordUsage stores the cost an analyze reply reports (Claude: cost_usd,
// Copilot: premium_requests). Bookkeeping only: failures are ignored.
func (h *Hub) recordUsage(ctx context.Context, params, result json.RawMessage) {
	scope, ok := ctx.Value(usageScope{}).(usageScope)
	if !ok || scope.project == "" {
		return
	}
	var p struct {
		Agent string `json:"agent"`
		Model string `json:"model"`
	}
	var r struct {
		Cost    float64 `json:"cost_usd"`
		Premium int     `json:"premium_requests"`
	}
	json.Unmarshal(params, &p)
	json.Unmarshal(result, &r)
	h.db.Exec(
		`INSERT INTO background_usage(project_id,kind,agent,model,cost_usd,premium_requests,created_at)
		VALUES(?,?,?,?,?,?,?)`,
		scope.project,
		scope.kind,
		p.Agent,
		p.Model,
		r.Cost,
		r.Premium,
		time.Now().Unix(),
	)
}

// resetTime reads when a limit resets: "resets 1:30pm (America/Panama)", or with a date for
// weekly limits, "resets Nov 4, 11am (UTC)".
var resetTime = regexp.MustCompile(
	`(?i)resets\s+(?:([a-z]{3,9})\.?\s+(\d{1,2}),?\s+(?:at\s+)?)?(\d{1,` +
		`2}(?::\d{2})?\s*[ap]m)\s*\(([^)]+)\)`,
)

func usageRetry(message string, at time.Time) (time.Time, bool) {
	lower := strings.ToLower(message)
	if strings.Contains(lower, "monthly quota") || strings.Contains(lower, "premium request") ||
		strings.Contains(lower, "quota exceeded") ||
		strings.Contains(lower, "exceeded your quota") {
		next := at.UTC().AddDate(0, 1, 0)
		return time.Date(next.Year(), next.Month(), 1, 0, 0, 0, 0, time.UTC), true
	}
	if !strings.Contains(lower, "session limit") && !strings.Contains(lower, "usage limit") &&
		!strings.Contains(lower, "weekly limit") &&
		!strings.Contains(lower, "rate limit") &&
		!strings.Contains(lower, "resets ") {
		return time.Time{}, false
	}
	retry := at.Add(30 * time.Minute)
	m := resetTime.FindStringSubmatch(message)
	if m == nil {
		return retry, true
	}
	loc, err := time.LoadLocation(m[4])
	if err != nil {
		return retry, true
	}
	value := strings.ToUpper(strings.ReplaceAll(m[3], " ", ""))
	if !strings.Contains(value, ":") {
		value = strings.ReplaceAll(strings.ReplaceAll(value, "AM", ":00AM"), "PM", ":00PM")
	}
	clock, err := time.Parse("3:04PM", value)
	if err != nil {
		return retry, true
	}
	local := at.In(loc)
	if m[1] != "" {
		month, err := time.Parse("Jan", strings.ToUpper(m[1][:1])+strings.ToLower(m[1][1:3]))
		day, _ := strconv.Atoi(m[2])
		if err != nil || day < 1 {
			return retry, true
		}
		reset := time.Date(
			local.Year(),
			month.Month(),
			day,
			clock.Hour(),
			clock.Minute(),
			0,
			0,
			loc,
		)
		if !reset.After(at) {
			reset = reset.AddDate(1, 0, 0)
		}
		return reset, true
	}
	reset := time.Date(
		local.Year(),
		local.Month(),
		local.Day(),
		clock.Hour(),
		clock.Minute(),
		0,
		0,
		loc,
	)
	if !reset.After(at) {
		reset = reset.AddDate(0, 0, 1)
	}
	return reset, true
}

func (h *Hub) analyzeCall(
	ctx context.Context,
	node string,
	msg proto.Message,
) (json.RawMessage, error) {
	var params struct {
		Agent string `json:"agent"`
	}
	json.Unmarshal(msg.Params, &params)
	k := &h.knowledgeJobs
	jobID, _ := ctx.Value(usageJobID{}).(string)
	key := usageKey{node, params.Agent}
	k.mu.Lock()
	if k.callProfiles[jobID] == nil {
		k.callProfiles[jobID] = map[usageKey]int{}
	}
	k.callProfiles[jobID][key]++
	k.mu.Unlock()
	defer func() {
		k.mu.Lock()
		k.callProfiles[jobID][key]--
		if k.callProfiles[jobID][key] == 0 {
			delete(k.callProfiles[jobID], key)
		}
		if len(k.callProfiles[jobID]) == 0 {
			delete(k.callProfiles, jobID)
		}
		k.mu.Unlock()
	}()
	for {
		if agent, model, ok := h.analysisBackup(node, params.Agent, msg.Params); ok {
			var p map[string]any
			json.Unmarshal(msg.Params, &p)
			p["agent"], p["model"] = agent, model
			msg.Params = proto.Raw(p)
			params.Agent = agent
		}
		var retry, message string
		h.db.QueryRow(
			"SELECT retry_at,message FROM usage_pauses WHERE node_id=? AND agent=?",
			node,
			params.Agent,
		).
			Scan(&retry, &message)
		until, _ := time.Parse(time.RFC3339, retry)
		if until.After(time.Now()) {
			h.usageStatus(node, params.Agent, "paused", retry, message)
			timer := time.NewTimer(time.Until(until))
			select {
			case <-ctx.Done():
				timer.Stop()
				return nil, ctx.Err()
			case <-timer.C:
			}
			continue
		}
		if hold, why := h.reserveHold(node, params.Agent); !hold.IsZero() {
			// Checked again every minute, so a raised reserve or a fresh report lets it go on.
			h.usageStatus(node, params.Agent, "paused", hold.UTC().Format(time.RFC3339), why)
			timer := time.NewTimer(min(time.Until(hold), time.Minute))
			select {
			case <-ctx.Done():
				timer.Stop()
				return nil, ctx.Err()
			case <-timer.C:
			}
			continue
		}
		release, err := h.nodeSlot(ctx, node)
		if err != nil {
			return nil, err
		}
		var latest string
		h.db.QueryRow(
			"SELECT retry_at FROM usage_pauses WHERE node_id=? AND agent=?",
			node,
			params.Agent,
		).
			Scan(&latest)
		if deadline, _ := time.Parse(time.RFC3339, latest); deadline.After(time.Now()) {
			release()
			continue
		}
		h.usageStatus(node, params.Agent, "running", "", "")
		result, err := h.call(ctx, node, msg)
		if err == nil {
			release()
			h.recordUsage(ctx, msg.Params, result)
			return result, nil
		}
		until, limited := usageRetry(err.Error(), time.Now())
		if !limited {
			release()
			return nil, err
		}
		retry = until.UTC().Format(time.RFC3339)
		_, saveErr := h.db.Exec(
			`INSERT INTO usage_pauses(node_id,agent,retry_at,message)
			VALUES(?,?,?,?)
			ON CONFLICT(node_id,agent) DO UPDATE
			SET retry_at=excluded.retry_at,message=excluded.message`,
			node,
			params.Agent,
			retry,
			err.Error(),
		)
		release()
		if saveErr != nil {
			return nil, saveErr
		}
	}
}
func (h *Hub) usageStatus(node, agent, status, retry, message string) {
	k := &h.knowledgeJobs
	sessions, _ := h.records("SELECT id FROM sessions WHERE node_id=? AND agent=?", node, agent)
	pauses, _ := h.records("SELECT node_id,agent,retry_at FROM usage_pauses")
	active := map[usageKey]string{}
	for _, p := range pauses {
		if deadline, _ := time.Parse(time.RFC3339, p["retry_at"].(string)); deadline.After(
			time.Now(),
		) {
			active[usageKey{p["node_id"].(string), p["agent"].(string)}] = p["retry_at"].(string)
		}
	}
	key := usageKey{node, agent}
	k.mu.Lock()
	changed := []Job{}
	for id, j := range k.jobs {
		if k.callProfiles[id][key] > 0 && (j.Status == "running" || j.Status == "paused") &&
			(j.Kind == "memory" || j.Kind == "digest" || j.Kind == "analyze" || j.Kind == "ticket") {
			if status == "running" {
				blocked := false
				for profile := range k.callProfiles[id] {
					if active[profile] != "" {
						blocked = true
						break
					}
				}
				if blocked {
					continue
				}
			}
			if j.Status == status && j.RetryAt == retry {
				continue
			}
			j.Status = status
			j.RetryAt = retry
			j.Message = message
			j.Agent = agent
			k.jobs[id] = j
			changed = append(changed, j)
		}
	}
	k.mu.Unlock()
	for _, s := range sessions {
		h.execMetadata(
			false,
			s["id"].(string),
			`UPDATE session_analysis
			SET status=?,error=?,retry_at=?
			WHERE session_id=?
			AND status IN ('running','paused')
			AND (status<>? OR retry_at<>?)`,
			status,
			message,
			retry,
			s["id"],
			status,
			retry,
		)
	}
	for _, j := range changed {
		h.publishJob(j)
	}
}

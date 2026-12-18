package hub

import (
	"encoding/json"
	"strconv"
	"testing"
	"time"

	"github.com/example/switchboard/internal/proto"
)

func TestProjectAgentsShowsRolesLimitsPausesAndUsage(t *testing.T) {
	h := metadataHub(t)
	metadataExec(
		t,
		h.db,
		"INSERT INTO nodes(id,agents) VALUES('laptop',?)",
		`[{"name":"claude","kind":"claude","version":"2.1.0","bin":"/usr/bin/claude"},`+
			`{"name":"copilot","kind":"copilot"}]`,
	)
	metadataExec(
		t,
		h.db,
		"UPDATE projects SET default_agent='claude',fallback_agent='copilot' WHERE id='p'",
	)
	metadataExec(
		t,
		h.db,
		`INSERT INTO usage_pauses(node_id,agent,retry_at,message)
			VALUES('laptop','copilot',?,'monthly quota')`,
		time.Now().Add(time.Hour).UTC().Format(time.RFC3339),
	)
	metadataExec(
		t,
		h.db,
		`INSERT INTO background_usage(project_id,kind,agent,model,cost_usd,premium_requests,created_at)
			VALUES('p','digest','claude','haiku',0.4,0,?)`,
		time.Now().Unix(),
	)
	metadataExec(
		t,
		h.db,
		`INSERT INTO background_usage(project_id,kind,agent,model,cost_usd,premium_requests,created_at)
			VALUES('p','digest','removed','haiku',0.1,0,?)`,
		time.Now().Unix(),
	)
	p := &peer{send: make(chan proto.Message, 32)}
	emit := func(seq int64, event string) {
		t.Helper()
		h.mu.Lock()
		err := h.nodeMessage(
			"laptop",
			p,
			proto.Message{
				Type:      "session.event",
				SessionID: "s",
				Seq:       seq,
				Event:     json.RawMessage(event),
			},
		)
		h.mu.Unlock()
		if err != nil {
			t.Fatal(err)
		}
	}
	emit(1, `{"type":"user","message":{"content":"go"}}`)
	emit(
		2,
		`{"type":"rate_limit_event","rate_limit_info":{"status":"allowed",`+
			`"unifiedWindows":{"five_hour":{"utilization":0.4,"resetsAt":1793118000}}}}`,
	)
	emit(
		3,
		`{"type":"rate_limit_event","rate_limit_info":{"status":"allowed",`+
			`"unifiedWindows":{"five_hour":{"utilization":0.52,"resetsAt":1793118000},`+
			`"seven_day":{"utilization":0.59,"resetsAt":1793358000}}}}`,
	)
	emit(4, `{"type":"result","total_cost_usd":1.5,"usage":{"input_tokens":10,"output_tokens":5}}`)
	got, err := h.projectAgents("p", 7)
	if err != nil {
		t.Fatal(err)
	}
	agents := map[string]*projectAgent{}
	for _, a := range got["agents"].([]*projectAgent) {
		agents[a.Name] = a
	}
	c, cp := agents["claude"], agents["copilot"]
	if agents["removed"] != nil {
		t.Fatalf("agent gone from the node still shown: %+v", agents["removed"])
	}
	if c == nil || cp == nil || !c.Default || !cp.Fallback || c.Version != "2.1.0" {
		t.Fatalf("profiles: %+v", got["agents"])
	}
	var limits struct {
		Windows map[string]struct {
			Utilization float64 `json:"utilization"`
		} `json:"unifiedWindows"`
	}
	json.Unmarshal(c.Limits, &limits)
	if limits.Windows["five_hour"].Utilization != 0.52 ||
		limits.Windows["seven_day"].Utilization != 0.59 ||
		c.LimitsAt == 0 {
		t.Fatalf("limits: %s", c.Limits)
	}
	if cp.Pause == nil || cp.Pause.Message != "monthly quota" || c.Pause != nil {
		t.Fatalf("pauses: %+v %+v", cp.Pause, c.Pause)
	}
	if c.Usage.Turns != 1 || c.Usage.Cost != 1.5 || c.Usage.BackgroundCost != 0.4 ||
		c.Usage.BackgroundCalls != 1 ||
		c.Idle != 1 {
		t.Fatalf("usage: %+v running=%d idle=%d", c.Usage, c.Running, c.Idle)
	}
}

func TestProjectAgentsCountsCopilotPremiumPerTurn(t *testing.T) {
	h := metadataHub(t)
	metadataExec(
		t,
		h.db,
		"INSERT INTO nodes(id,agents) VALUES('laptop',?)",
		`[{"name":"copilot","kind":"copilot"}]`,
	)
	metadataExec(t, h.db, "UPDATE projects SET default_agent='copilot' WHERE id='p'")
	metadataExec(
		t,
		h.db,
		`INSERT INTO sessions(id,project_id,node_id,agent,cwd,title,status)
			VALUES('cp','p','laptop','copilot','/w','t','idle')`,
	)
	// Copilot reports a running total per chat; a drop is a fresh count.
	for i, total := range []int{15, 30, 45, 6} {
		metadataExec(
			t,
			h.db,
			`INSERT INTO session_events(session_id,seq,json,metric_agent,created_at)
				VALUES('cp',?,?,'copilot',?)`,
			i+1,
			`{"type":"result","premium_requests":`+strconv.Itoa(total)+`}`,
			time.Now().Unix(),
		)
	}
	metadataExec(
		t,
		h.db,
		`INSERT INTO agent_limits(node_id,agent,json,at) VALUES('laptop','copilot',?,1)`,
		`{"copilot_quota":{"entitlement":300,"remaining":72,"overage_count":0,`+
			`"resets_at":1796083200}}`,
	)
	got, err := h.projectAgents("p", 7)
	if err != nil {
		t.Fatal(err)
	}
	for _, a := range got["agents"].([]*projectAgent) {
		if m := a.PremiumMonth; a.Name == "copilot" &&
			(m == nil || m.Used != 228 || m.Allowance != 300 || m.ResetsAt != 1796083200) {
			t.Fatalf("premium month: %+v", m)
		}
		if a.Name == "copilot" && a.Usage.Premium != 51 {
			t.Fatalf("premium: got %d, want 51 (45 + 6)", a.Usage.Premium)
		}
	}
}

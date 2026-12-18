package hub

import (
	"fmt"
	"strings"
	"testing"
	"time"
)

func TestReserveHoldsBackgroundWorkNearALimit(t *testing.T) {
	h, _, _ := testHub(t)
	metadataExec(
		t,
		h.db,
		"INSERT INTO nodes(id,agents) VALUES('box',?)",
		`[{"name":"claude-team","kind":"claude"}]`,
	)
	weekly := time.Now().Add(72 * time.Hour).Unix()
	report := func(five, seven float64) {
		metadataExec(
			t,
			h.db,
			`INSERT INTO agent_limits(node_id,agent,json,at)
			VALUES('box','claude-team',?,unixepoch())
			ON CONFLICT(node_id,agent) DO UPDATE SET json=excluded.json`,
			fmt.Sprintf(
				`{"type":"rate_limit_event","rate_limit_info":{"unifiedWindows":`+
					`{"five_hour":{"utilization":%v,"resetsAt":%d},`+
					`"seven_day":{"utilization":%v,"resetsAt":%d}}}}`,
				five,
				time.Now().Add(time.Hour).Unix(),
				seven,
				weekly,
			),
		)
	}
	report(0.3, 0.73)
	if until, _ := h.reserveHold("box", "claude-team"); !until.IsZero() {
		t.Fatal("held below the reserve")
	}
	report(0.3, 0.82)
	until, why := h.reserveHold("box", "claude-team")
	if until.Unix() != weekly || !strings.Contains(why, "7-day limit at 82%") {
		t.Fatalf("hold=%v %q", until, why)
	}
	if err := h.putSetting("limits.reserve", "90"); err != nil {
		t.Fatal(err)
	}
	if until, _ := h.reserveHold("box", "claude-team"); !until.IsZero() {
		t.Fatal("held below a raised reserve")
	}
	report(0.95, 0.5)
	if until, why := h.reserveHold("box", "claude-team"); until.IsZero() ||
		!strings.Contains(why, "5-hour") {
		t.Fatalf("5-hour window not held: %q", why)
	}
	h.putSetting("limits.reserve", "100")
	if until, _ := h.reserveHold("box", "claude-team"); !until.IsZero() {
		t.Fatal("held with the reserve off")
	}
	list, err := h.limitsOverview()
	if err != nil || len(list) != 1 || list[0].Agent != "claude-team" || list[0].Limits == nil {
		t.Fatalf("overview %+v %v", list, err)
	}
}

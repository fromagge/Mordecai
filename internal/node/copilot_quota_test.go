package node

import "testing"

func TestParseCopilotQuota(t *testing.T) {
	q, err := parseCopilotQuota([]byte(`{"login":"x","copilot_plan":"business",
		"quota_reset_date":"2026-12-01",
		"quota_snapshots":{"chat":{"unlimited":true},
		"premium_interactions":{"entitlement":300,"remaining":72.4,"percent_remaining":24.1,
		"unlimited":false,"overage_permitted":false,"overage_count":0}}}`))
	if err != nil {
		t.Fatal(err)
	}
	if q.Plan != "business" || q.Entitlement != 300 || q.Remaining != 72 || q.Unlimited ||
		q.ResetsAt != 1796083200 {
		t.Fatalf("quota: %+v", q)
	}
	if _, err := parseCopilotQuota([]byte(`{"quota_snapshots":{}}`)); err == nil {
		t.Fatal("missing premium quota accepted")
	}
}

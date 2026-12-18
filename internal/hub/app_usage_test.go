package hub

import (
	"bytes"
	"context"
	"net/http/httptest"
	"testing"
	"time"
)

func TestUsageRecordedSummarizedAndRolledUp(t *testing.T) {
	h, server, client := testHub(t)
	login(t, client, server.URL)
	now := time.Now().UnixMilli()
	var saved map[string]int
	request(t, client, "POST", server.URL+"/api/usage", map[string]any{"events": []map[string]any{
		{"at": now, "device": "phone", "kind": "view", "view": "slack/dms", "ms": 4000},
		{"at": now, "device": "phone", "kind": "view", "view": "slack/dms", "ms": 1000},
		{
			"at":     now,
			"device": "desktop",
			"kind":   "action",
			"view":   "slack/dms",
			"name":   "Mark as read",
		},
		{"at": now, "device": "toaster", "kind": "key", "view": "chat", "name": "Ctrl+K"},
		{"at": now, "kind": "nonsense", "view": "x"},
		{"at": now, "kind": "view", "view": ""},
	}}, 200, &saved)
	if saved["saved"] != 4 {
		t.Fatalf("saved %v", saved)
	}
	request(
		t,
		client,
		"POST",
		server.URL+"/api/usage",
		map[string]any{"events": make([]map[string]any, usageBatchMax+1)},
		400,
		nil,
	)

	var sum usageSummary
	request(t, client, "GET", server.URL+"/api/usage?days=7", nil, 200, &sum)
	if len(sum.Rows) != 3 || sum.Rows[0].View != "slack/dms" || sum.Rows[0].Count != 2 ||
		sum.Rows[0].MS != 5000 {
		t.Fatalf("rows %+v", sum.Rows)
	}
	if sum.Devices["phone"] != 2 || len(sum.Days) != 1 || sum.Days[0].Views != 2 ||
		sum.Days[0].Actions != 2 {
		t.Fatalf("days %+v devices %v", sum.Days, sum.Devices)
	}
	request(t, client, "GET", server.URL+"/api/usage?device=phone", nil, 200, &sum)
	if len(sum.Rows) != 1 {
		t.Fatalf("phone rows %+v", sum.Rows)
	}
	var trail []usageEvent
	request(t, client, "GET", server.URL+"/api/usage/trail?limit=2", nil, 200, &trail)
	if len(trail) != 2 || trail[0].Kind != "key" || trail[0].Device != "desktop" {
		t.Fatalf("trail %+v", trail)
	}

	// Past the raw window the trail becomes daily counts, which the summary still reads.
	old := time.Now().Add(-usageRawKeep - 24*time.Hour)
	for range 3 {
		metadataExec(
			t,
			h.db,
			"INSERT INTO usage_events(at,device,kind,view,name,ms) VALUES(?,?,?,?,?,?)",
			old.UnixMilli(),
			"desktop",
			"view",
			"jira/backlog",
			"",
			1000,
		)
	}
	if err := h.pruneUsage(); err != nil {
		t.Fatal(err)
	}
	var raw, daily int
	h.db.QueryRow("SELECT COUNT(*) FROM usage_events").Scan(&raw)
	h.db.QueryRow("SELECT COUNT(*) FROM usage_daily").Scan(&daily)
	if raw != 4 || daily != 1 {
		t.Fatalf("raw %d daily %d", raw, daily)
	}
	request(t, client, "GET", server.URL+"/api/usage?days=90", nil, 200, &sum)
	found := false
	for _, r := range sum.Rows {
		found = found || r.View == "jira/backlog" && r.Count == 3 && r.MS == 3000
	}
	if !found {
		t.Fatalf("rolled-up rows missing: %+v", sum.Rows)
	}

	request(t, client, "DELETE", server.URL+"/api/usage", nil, 200, nil)
	h.db.QueryRow("SELECT COUNT(*) FROM usage_events").Scan(&raw)
	if raw != 0 {
		t.Fatalf("not cleared: %d", raw)
	}
}

// Diagnostic sessions (mint-session) don't count as use.
func TestUsageSkipsDiagnosticSessions(t *testing.T) {
	h, _, _ := testHub(t)
	r := httptest.NewRequest(
		"POST",
		"/api/usage",
		bytes.NewBufferString(`{"events":[{"kind":"view","view":"overview"}]}`),
	)
	r = r.WithContext(
		context.WithValue(r.Context(), identityKey{}, identity{Name: "diag", Method: "shell"}),
	)
	w := httptest.NewRecorder()
	if !h.usageAPI(w, r) || w.Code != 200 {
		t.Fatalf("status %d", w.Code)
	}
	var n int
	h.db.QueryRow("SELECT COUNT(*) FROM usage_events").Scan(&n)
	if n != 0 {
		t.Fatalf("recorded %d", n)
	}
}

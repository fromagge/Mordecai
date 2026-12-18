package hub

import (
	"testing"
	"time"
)

func TestGitHubPRsCountOncePerURL(t *testing.T) {
	h := metadataHub(t)
	now := time.Now().UTC()
	local := now.In(userZone)
	day := time.Date(local.Year(), local.Month(), local.Day(), 12, 0, 0, 0, userZone)
	metadataExec(
		t,
		h.db,
		`INSERT INTO session_events(session_id,seq,json,created_at,metric_agent)
		VALUES('s',1,'{"type":"user"}',?,'claude')`,
		day.Unix(),
	)
	metadataExec(
		t,
		h.db,
		`INSERT INTO session_prs(session_id,url,kind,seq)
		VALUES('s','https://github.com/o/r/pull/1','created',1),
			('s','https://github.com/o/r/pull/9','created',1)`,
	)
	stamp := day.Format(time.RFC3339)
	h.storeGitHubPRs(
		"laptop",
		day.AddDate(0, 0, -githubPRsDays),
		[]githubPR{
			{URL: "https://github.com/o/r/pull/1", Created: stamp},
			{URL: "https://github.com/o/r/pull/2", Created: stamp},
			{URL: "https://github.com/o/r/pull/3", Created: stamp},
			{URL: "not a pr", Created: stamp},
		},
	)
	// The same account on a second node sees the same PR: still one PR.
	h.storeGitHubPRs(
		"desk",
		day.AddDate(0, 0, -githubPRsDays),
		[]githubPR{{URL: "https://github.com/o/r/pull/2", Created: stamp}},
	)
	// A later sync no longer lists pull/3 (deleted or moved): it is dropped.
	h.storeGitHubPRs(
		"laptop",
		day.AddDate(0, 0, -githubPRsDays),
		[]githubPR{
			{URL: "https://github.com/o/r/pull/1", Created: stamp},
			{URL: "https://github.com/o/r/pull/2", Created: stamp},
		},
	)
	m, err := h.metrics(7, now)
	if err != nil {
		t.Fatal(err)
	}
	total := 0
	byAgent := map[string]int{}
	for _, d := range m.Daily {
		total += d.PRs
		byAgent[d.Agent] += d.PRs
		if d.PRs > 0 && d.Project != "p" {
			t.Fatalf("PR row without the node's project: %+v", d)
		}
	}
	// pull/1 from GitHub and its chat, pull/2 from GitHub only, pull/9 from the chat only.
	if total != 3 || byAgent["claude"] != 2 || byAgent[""] != 1 {
		t.Fatalf("total=%d by agent=%v daily=%+v", total, byAgent, m.Daily)
	}
}

func TestGitHubPRsHours(t *testing.T) {
	for utc, want := range map[string]bool{
		"2026-11-16T14:59:00Z": false, // 09:59 UTC-5
		"2026-11-16T15:00:00Z": true,  // 10:00
		"2026-11-17T00:59:00Z": true,  // 19:59
		"2026-11-17T01:00:00Z": false, // 20:00
	} {
		at, _ := time.Parse(time.RFC3339, utc)
		if got := githubPRsHours(at); got != want {
			t.Errorf("%s: got %v want %v", utc, got, want)
		}
	}
}

func TestOverviewDaysAreLocalDays(t *testing.T) {
	h := metadataHub(t)
	now, _ := time.Parse(time.RFC3339, "2026-11-16T12:00:00Z")
	// 22:00 on Nov 15 in UTC-5, already Nov 16 in UTC.
	h.storeGitHubPRs(
		"laptop",
		now.AddDate(0, 0, -githubPRsDays),
		[]githubPR{{URL: "https://github.com/o/r/pull/1", Created: "2026-11-16T03:00:00Z"}},
	)
	m, err := h.metrics(7, now)
	if err != nil {
		t.Fatal(err)
	}
	prDays := map[string]int{}
	for _, d := range m.Daily {
		if d.PRs > 0 {
			prDays[d.Day] += d.PRs
		}
	}
	if m.Today != "2026-11-16" || len(prDays) != 1 || prDays["2026-11-15"] != 1 {
		t.Fatalf("today=%s PR days=%v", m.Today, prDays)
	}
}

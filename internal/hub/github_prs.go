package hub

import (
	"context"
	"encoding/json"
	"log/slog"
	"slices"
	"sync"
	"time"

	"github.com/example/switchboard/internal/proto"
)

// The hub asks each online node with gh for the PRs its account opened recently and keeps them
// in github_prs, so "PRs created" includes PRs opened outside Mordecai chats. It syncs hourly
// during the user's day (10:00–20:00 UTC-5); the count is not urgent.
const (
	githubPRsEvery = time.Hour
	githubPRsDays  = 45 // covers the 30-day Overview plus the week it is compared against
	githubPRsFrom  = 10
	githubPRsUntil = 20
)

// githubPRsHours reports whether now is inside the daily sync window.
func githubPRsHours(now time.Time) bool {
	h := now.In(userZone).Hour()
	return h >= githubPRsFrom && h < githubPRsUntil
}

var githubPRsSync = struct {
	sync.Mutex
	at      map[string]time.Time
	running map[string]bool
}{at: map[string]time.Time{}, running: map[string]bool{}}

// syncGitHubPRs starts a sync for each online GitHub node that is due, within the daily window.
// It never wakes a node.
func (h *Hub) syncGitHubPRs() {
	if !githubPRsHours(time.Now()) {
		return
	}
	h.mu.Lock()
	var due []string
	for id, p := range h.nodes {
		if p != nil && slices.Contains(p.features, "github") {
			due = append(due, id)
		}
	}
	h.mu.Unlock()
	for _, id := range due {
		githubPRsSync.Lock()
		if githubPRsSync.running[id] || time.Since(githubPRsSync.at[id]) < githubPRsEvery {
			githubPRsSync.Unlock()
			continue
		}
		githubPRsSync.running[id] = true
		githubPRsSync.at[id] = time.Now()
		githubPRsSync.Unlock()
		go func() {
			defer func() {
				githubPRsSync.Lock()
				delete(githubPRsSync.running, id)
				githubPRsSync.Unlock()
			}()
			h.syncNodeGitHubPRs(id, time.Now().UTC())
		}()
	}
}

func (h *Hub) syncNodeGitHubPRs(node string, now time.Time) {
	since := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, time.UTC).
		AddDate(0, 0, -githubPRsDays)
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()
	raw, err := h.call(
		ctx,
		node,
		proto.Message{
			Type:   "rpc",
			Method: "github.prs_created",
			Params: proto.Raw(map[string]string{"since": since.Format("2006-01-02")}),
		},
	)
	if err != nil {
		slog.Debug("github PR sync", "node", node, "error", err)
		return // older node, gh signed out or offline: keep the last answer
	}
	var out struct {
		PRs []githubPR `json:"prs"`
	}
	if err := json.Unmarshal(raw, &out); err != nil {
		return
	}
	h.storeGitHubPRs(node, since, out.PRs)
}

type githubPR struct {
	URL     string `json:"url"`
	Created string `json:"created"`
}

// storeGitHubPRs replaces the node's PRs created since the sync window started.
func (h *Hub) storeGitHubPRs(node string, since time.Time, prs []githubPR) {
	tx, err := h.db.Begin()
	if err != nil {
		return
	}
	defer tx.Rollback()
	if _, err = tx.Exec(
		"DELETE FROM github_prs WHERE node_id=? AND created_at>=?",
		node,
		since.Unix(),
	); err != nil {
		return
	}
	for _, pr := range prs {
		at, err := time.Parse(time.RFC3339, pr.Created)
		if err != nil || !prURL.MatchString(pr.URL) {
			continue
		}
		if _, err = tx.Exec(
			"INSERT OR IGNORE INTO github_prs(node_id,url,created_at) VALUES(?,?,?)",
			node,
			pr.URL,
			at.Unix(),
		); err != nil {
			return
		}
	}
	if err = tx.Commit(); err != nil {
		slog.Warn("github PR sync", "node", node, "error", err)
	}
}

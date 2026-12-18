package hub

import (
	"fmt"
	"strings"
	"time"

	"github.com/example/switchboard/internal/proto"
)

func (h *Hub) recentHistory(id string, hint int64) ([]proto.Message, bool, error) {
	limit := h.Config.HistoryLimit
	if limit <= 0 {
		limit = 500
	}
	maxBytes := historyBytes
	if hint > 0 {
		// A slow client asks for less; it can never get more than the default.
		if hint < int64(limit) {
			limit = int(hint)
		}
		maxBytes = historyHintBytes
	}
	events, err := h.eventPage(id, 0, 0, limit+1)
	if err != nil {
		return nil, false, err
	}
	truncated := len(events) > limit
	if truncated {
		events = events[1:]
	}
	// A chat's first screen should arrive quickly on a weak connection too:
	// keep the newest events up to historyBytes; "Load earlier" pages the rest.
	size := 0
	for i := len(events) - 1; i >= 0; i-- {
		size += len(events[i].Event)
		if size > maxBytes && i < len(events)-1 {
			return events[i+1:], true, nil
		}
	}
	return events, truncated, nil
}

const (
	historyBytes     = 1 << 20
	historyHintBytes = 128 << 10
)

// historySince is what a chat subscription replays: nothing for live-only
// watchers (after < 0), only the missed events for a browser that already has
// up to after, or the recent page for a fresh one. hint > 0 shrinks the recent
// page (slow networks) and is never allowed to enlarge it.
func (h *Hub) historySince(id string, after, hint int64) ([]proto.Message, bool, error) {
	if after < 0 {
		return nil, false, nil
	}
	if after == 0 {
		return h.recentHistory(id, hint)
	}
	limit := h.Config.HistoryLimit
	if limit <= 0 {
		limit = 150
	}
	events, err := h.eventPage(id, 0, after, limit+1)
	if err != nil || len(events) <= limit {
		return events, false, err
	}
	// Too far behind to catch up event by event: start over from the recent page.
	return h.recentHistory(id, hint)
}

type SearchResult struct {
	SessionID string `json:"session_id"`
	ProjectID string `json:"project_id"`
	Title     string `json:"title"`
	Snippet   string `json:"snippet"`
	Seq       int64  `json:"seq"`
}

func (h *Hub) search(query string) ([]SearchResult, error) {
	return h.searchProject(query, "")
}
func (h *Hub) searchProject(query, project string) ([]SearchResult, error) {
	out := []SearchResult{}
	query = strings.TrimSpace(query)
	if query == "" {
		return out, nil
	}
	if len(query) > 1000 {
		return nil, fmt.Errorf("search query exceeds 1000 bytes")
	}
	phrase := `"` + strings.ReplaceAll(query, `"`, `""`) + `"`
	rows, err := h.db.Query(
		`SELECT s.id,s.project_id,s.title,snippet(session_search,2,'','',' … ',32),session_search.seq
 FROM session_search JOIN sessions s ON s.id=session_search.session_id
 WHERE session_search MATCH ? AND (?='' OR s.project_id=?)
 ORDER BY rank,s.id,session_search.seq LIMIT 100`,
		phrase,
		project,
		project,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var r SearchResult
		if err := rows.Scan(&r.SessionID, &r.ProjectID, &r.Title, &r.Snippet, &r.Seq); err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

func Prune(dataDir string, cutoff time.Time) (int64, error) {
	db, err := openDB(dataDir)
	if err != nil {
		return 0, err
	}
	defer db.Close()
	result, err := db.Exec(`DELETE FROM session_events WHERE created_at < ?
 AND session_id IN (SELECT id FROM sessions WHERE archived=1)`, cutoff.Unix())
	if err != nil {
		return 0, err
	}
	return result.RowsAffected()
}

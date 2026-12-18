package hub

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/example/switchboard/internal/proto"
)

var cacheTTL = map[string]time.Duration{
	"slack.channels":   2 * time.Minute,
	"slack.user":       24 * time.Hour,
	"slack.emoji":      7 * 24 * time.Hour,
	"slack.theme":      time.Hour,
	"slack.history":    time.Minute,
	"slack.thread":     time.Minute,
	"slack.read":       5 * time.Minute,
	"slack.mentions":   2 * time.Minute,
	"slack.activity":   time.Minute,
	"slack.search":     5 * time.Minute,
	"slack.list":       3 * time.Minute,
	"slack.permalink":  30 * 24 * time.Hour,
	"jira.issue":       5 * time.Minute,
	"jira.search":      2 * time.Minute,
	"jira.history":     10 * time.Minute,
	"jira.transitions": time.Hour,
	"jira.worklog":     10 * time.Minute,
	"jira.board":       2 * time.Minute,
	"jira.boards":      10 * time.Minute,
	"github.prs":       2 * time.Minute,
	"github.pr":        2 * time.Minute,
	"github.pr_detail": time.Minute,
	"github.pr_files":  2 * time.Minute,
}

const staleFor = 24 * time.Hour

// staleWait is how long a request for an expired cache entry waits for the fresh answer before the
// cached copy is served (marked stale; the browser picks up the refreshed one a moment later).
var staleWait = 400 * time.Millisecond

// cacheExpires marks entries as due for a refresh without dropping them, so they still show at
// once:
// reading a conversation changes unread flags, not what's in the lists.
var cacheExpires = map[string][]string{
	"slack.mark": {"slack.channels", "slack.activity"},
}

var cacheInvalidates = map[string][]string{
	"github.pr_action": {"github.pr", "github.prs", "github.pr_detail", "github.pr_files"},
	"slack.open":       {"slack.channels"},
	"slack.post": {
		"slack.history",
		"slack.thread",
		"slack.read",
		"slack.mentions",
		"slack.activity",
		"slack.user",
	},
	"slack.react": {"slack.history", "slack.thread", "slack.read", "slack.activity"},
	"slack.delete": {
		"slack.history",
		"slack.thread",
		"slack.read",
		"slack.mentions",
		"slack.activity",
	},
	"slack.edit": {
		"slack.history",
		"slack.thread",
		"slack.read",
		"slack.mentions",
		"slack.activity",
	},
	"jira.comment": {"jira.issue", "jira.history", "jira.search"},
	"jira.transition": {
		"jira.issue",
		"jira.history",
		"jira.search",
		"jira.transitions",
		"jira.board",
	},
}

type rpcCache struct {
	hits     atomic.Uint64
	misses   atomic.Uint64
	mu       sync.Mutex
	inflight map[string]*inflightCall
}

type inflightCall struct {
	done   chan struct{}
	result json.RawMessage
	err    error
}

func cacheKey(node, method string, params json.RawMessage) string {
	var v any
	if len(params) > 0 && json.Unmarshal(params, &v) == nil {
		params, _ = json.Marshal(v)
	}
	return node + "\x00" + method + "\x00" + string(params)
}

func (h *Hub) cachedCall(
	ctx context.Context,
	node string,
	m proto.Message,
	fresh bool,
) (json.RawMessage, error) {
	r, _, err := h.cachedCallStale(ctx, node, m, fresh)
	return r, err
}

// cachedCallStale is cachedCall that also says whether the answer is an expired copy (a refresh is
// under way): the browser shows it at once and asks again shortly for the fresh one.
func (h *Hub) cachedCallStale(
	ctx context.Context,
	node string,
	m proto.Message,
	fresh bool,
) (json.RawMessage, bool, error) {
	ttl, cacheable := cacheTTL[m.Method]
	if !cacheable {
		result, err := h.call(ctx, node, m)
		if (err == nil || m.Method == "github.pr_action") && cacheInvalidates[m.Method] != nil {
			h.invalidateCache(node, cacheInvalidates[m.Method]...)
		}
		if err == nil && cacheExpires[m.Method] != nil {
			h.expireCache(node, cacheExpires[m.Method]...)
		}
		if err == nil && m.Method == "slack.mark" {
			// Something was read here: refresh the Slack badges and notifications now, not at the
			// next poll.
			h.slackNow(node)
		}
		return result, false, err
	}
	key := cacheKey(node, m.Method, m.Params)
	if !fresh {
		var result string
		var fetched int64
		if h.db.QueryRow("SELECT result,fetched_at FROM rpc_cache WHERE key=?", key).
			Scan(&result, &fetched) ==
			nil {
			age := time.Since(time.Unix(fetched, 0))
			if age < ttl {
				h.rpcCache.hits.Add(1)
				return json.RawMessage(result), false, nil
			}
			if age < staleFor {
				// Past its TTL: refresh now and give the answer a moment to arrive, so opening a
				// channel shows what's there now rather than what was there hours ago. A slow or
				// offline node still gets the cached answer after staleWait; the refresh then
				// finishes in the background.
				h.rpcCache.hits.Add(1)
				done := make(chan json.RawMessage, 1)
				go func() {
					if r, err := h.fillCache(context.Background(), key, node, m); err == nil {
						done <- r
					}
					close(done)
				}()
				select {
				case r, ok := <-done:
					if ok {
						return r, false, nil
					}
				case <-time.After(staleWait):
				case <-ctx.Done():
				}
				return json.RawMessage(result), true, nil
			}
		}
	}
	h.rpcCache.misses.Add(1)
	r, err := h.fillCache(ctx, key, node, m)
	return r, false, err
}

// partialResult reports a people search answered from a Slack directory the node is still
// reading; keeping it would hide everyone not loaded yet for the whole TTL.
func partialResult(method string, result json.RawMessage) bool {
	if method != "slack.user" {
		return false
	}
	var r struct {
		Partial bool `json:"partial"`
	}
	return json.Unmarshal(result, &r) == nil && r.Partial
}

func (h *Hub) fillCache(
	ctx context.Context,
	key, node string,
	m proto.Message,
) (json.RawMessage, error) {
	c := &h.rpcCache
	c.mu.Lock()
	if c.inflight == nil {
		c.inflight = map[string]*inflightCall{}
	}
	if call := c.inflight[key]; call != nil {
		c.mu.Unlock()
		select {
		case <-call.done:
			return call.result, call.err
		case <-ctx.Done():
			return nil, ctx.Err()
		}
	}
	if len(c.inflight) >= 128 {
		c.mu.Unlock()
		return nil, fmt.Errorf("too many concurrent RPC calls")
	}
	call := &inflightCall{done: make(chan struct{})}
	c.inflight[key] = call
	c.mu.Unlock()
	callCtx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	call.result, call.err = h.call(callCtx, node, m)
	cancel()
	if call.err == nil && len(call.result) <= rpcCacheItem &&
		!partialResult(m.Method, call.result) {
		if _, err := h.db.Exec(
			"INSERT OR REPLACE INTO rpc_cache(key,node_id,method,result,fetched_at) VALUES(?,?,?,?,?)",
			key,
			node,
			m.Method,
			string(call.result),
			time.Now().Unix(),
		); err != nil {
			slog.Warn("rpc cache write", "method", m.Method, "error", err)
		}
	}
	c.mu.Lock()
	delete(c.inflight, key)
	c.mu.Unlock()
	close(call.done)
	return call.result, call.err
}

func (h *Hub) expireCache(node string, methods ...string) {
	for _, method := range methods {
		// Just past its TTL: the next read serves it (marked stale) and refreshes it.
		h.db.Exec(
			"UPDATE rpc_cache SET fetched_at=MIN(fetched_at, ?) WHERE node_id=? AND method=?",
			time.Now().Add(-cacheTTL[method]-time.Second).Unix(),
			node,
			method,
		)
	}
}

func (h *Hub) invalidateCache(node string, methods ...string) {
	for _, method := range methods {
		h.db.Exec("DELETE FROM rpc_cache WHERE node_id=? AND method=?", node, method)
	}
}

func (h *Hub) pruneCache() {
	h.pruneSlackFiles()
	long := []any{}
	for method, ttl := range cacheTTL {
		if ttl > staleFor {
			h.db.Exec(
				"DELETE FROM rpc_cache WHERE method=? AND fetched_at<?",
				method,
				time.Now().Add(-ttl).Unix(),
			)
			long = append(long, method)
		}
	}
	keep := strings.TrimSuffix(strings.Repeat("?,", len(long)), ",")
	if keep == "" {
		keep = "''"
	}
	h.db.Exec(
		"DELETE FROM rpc_cache WHERE method NOT IN ("+keep+") AND fetched_at<?",
		append(long, time.Now().Add(-staleFor).Unix())...)
	h.db.Exec(
		`DELETE
			FROM rpc_cache
			WHERE key IN (SELECT key FROM rpc_cache ORDER BY fetched_at DESC LIMIT -1 OFFSET 2048)`,
	)
	// And by size: keep the newest replies up to rpcCacheBytes in total.
	h.db.Exec(
		`DELETE
			FROM rpc_cache
			WHERE key IN (
				SELECT key FROM (
					SELECT key, SUM(length(result)) OVER (ORDER BY fetched_at DESC) AS total
					FROM rpc_cache
				) WHERE total > ?
			)`,
		rpcCacheBytes,
	)
}

package hub

import (
	"context"
	"encoding/json"
	"fmt"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/example/switchboard/internal/proto"
)

func fakeLaptop(t *testing.T, h *Hub, fail func(proto.Message) bool) *atomic.Int64 {
	t.Helper()
	p := &peer{
		send:    make(chan proto.Message, 100),
		pending: map[string]chan proto.Message{},
		done:    make(chan struct{}),
	}
	h.mu.Lock()
	h.nodes["laptop"] = p
	h.mu.Unlock()
	var calls atomic.Int64
	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(func() { cancel(); h.mu.Lock(); delete(h.nodes, "laptop"); h.mu.Unlock() })
	go func() {
		for {
			select {
			case m := <-p.send:
				n := calls.Add(1)
				time.Sleep(20 * time.Millisecond)
				reply := proto.Message{
					Type:   "reply",
					ID:     m.ID,
					OK:     true,
					Result: proto.Raw(map[string]any{"n": n}),
				}
				if fail != nil && fail(m) {
					reply = proto.Message{Type: "reply", ID: m.ID, Error: "boom"}
				}
				h.mu.Lock()
				h.nodeMessage("laptop", p, reply)
				h.mu.Unlock()
			case <-ctx.Done():
				return
			}
		}
	}()
	return &calls
}

func TestRPCCacheServesStoresAndInvalidates(t *testing.T) {
	h, _, _ := testHub(t)
	calls := fakeLaptop(t, h, func(m proto.Message) bool { return m.Method == "jira.search" })
	ctx := context.Background()
	issue := proto.Message{
		Type:   "rpc",
		Method: "jira.issue",
		Params: proto.Raw(map[string]string{"key": "MP-1"}),
	}
	var wg sync.WaitGroup
	for i := 0; i < 5; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if _, err := h.cachedCall(ctx, "laptop", issue, false); err != nil {
				t.Error(err)
			}
		}()
	}
	wg.Wait()
	if calls.Load() != 1 {
		t.Fatalf("coalesced calls = %d", calls.Load())
	}
	same := proto.Message{
		Type:   "rpc",
		Method: "jira.issue",
		Params: json.RawMessage(`{ "key" : "MP-1" }`),
	}
	if _, err := h.cachedCall(ctx, "laptop", same, false); err != nil || calls.Load() != 1 {
		t.Fatalf("hit reached laptop: %d %v", calls.Load(), err)
	}
	h.cachedCall(ctx, "laptop", issue, true)
	if calls.Load() != 2 {
		t.Fatalf("fresh calls = %d", calls.Load())
	}
	// An expired entry is refreshed and, when the node answers in time, the fresh answer is served.
	metadataExec(t, h.db, "UPDATE rpc_cache SET fetched_at=?", time.Now().Add(-time.Hour).Unix())
	raw, _ := h.cachedCall(ctx, "laptop", issue, false)
	if string(raw) != `{"n":3}` || calls.Load() != 3 {
		t.Fatalf("expired entry served %s after %d calls, want the fresh answer", raw, calls.Load())
	}
	time.Sleep(50 * time.Millisecond)
	h.cachedCall(
		ctx,
		"laptop",
		proto.Message{
			Type:   "rpc",
			Method: "jira.comment",
			Params: proto.Raw(map[string]string{"key": "MP-1", "body": "x"}),
		},
		false,
	)
	var n int
	h.db.QueryRow("SELECT count(*) FROM rpc_cache WHERE method='jira.issue'").Scan(&n)
	if n != 0 {
		t.Fatal("jira.comment left jira.issue cached")
	}
	search := proto.Message{
		Type:   "rpc",
		Method: "jira.search",
		Params: proto.Raw(map[string]string{"jql": "x"}),
	}
	before := calls.Load()
	h.cachedCall(ctx, "laptop", search, false)
	h.cachedCall(ctx, "laptop", search, false)
	if calls.Load()-before != 2 {
		t.Fatal("cached an error")
	}
	// When the refresh fails, the cached answer is still served.
	metadataExec(
		t,
		h.db,
		"INSERT OR REPLACE INTO rpc_cache(key,node_id,method,result,fetched_at) VALUES(?,?,?,?,?)",
		cacheKey("laptop", "jira.search", search.Params),
		"laptop",
		"jira.search",
		`{"old":true}`,
		time.Now().Add(-time.Hour).Unix(),
	)
	if raw, err := h.cachedCall(ctx, "laptop", search, false); err != nil ||
		string(raw) != `{"old":true}` {
		t.Fatalf("failed refresh served %s %v, want the cached answer", raw, err)
	}
}

func TestGitHubActionInvalidatesNodeCache(t *testing.T) {
	for _, fail := range []bool{false, true} {
		t.Run(fmt.Sprint(fail), func(t *testing.T) {
			h, _, _ := testHub(t)
			fakeLaptop(
				t,
				h,
				func(m proto.Message) bool { return fail && m.Method == "github.pr_action" },
			)
			for _, node := range []string{"laptop", "other"} {
				for _, method := range []string{"github.prs", "github.pr", "github.pr_detail", "jira.issue"} {
					metadataExec(
						t,
						h.db,
						"INSERT INTO rpc_cache(key,node_id,method,result,fetched_at) VALUES(?,?,?,?,?)",
						node+method,
						node,
						method,
						"{}",
						time.Now().Unix(),
					)
				}
			}
			h.cachedCall(
				context.Background(),
				"laptop",
				proto.Message{
					Type:   "rpc",
					Method: "github.pr_action",
					Params: proto.Raw(
						map[string]string{
							"url":    "https://github.com/acme/app/pull/42",
							"action": "approve",
						},
					),
				},
				false,
			)
			var count int
			h.db.QueryRow(
				`SELECT count(*)
				FROM rpc_cache
				WHERE node_id='laptop' AND method LIKE 'github.%'`,
			).
				Scan(&count)
			if count != 0 {
				t.Fatal("GitHub write left stale cache")
			}
			h.db.QueryRow("SELECT count(*) FROM rpc_cache").Scan(&count)
			if count != 5 {
				t.Fatalf("invalidated unrelated cache: %d", count)
			}
		})
	}
	if cacheTTL["github.pr_detail"] != time.Minute {
		t.Fatal("unexpected detail TTL")
	}
}

func TestCachePrunesOnlyUnservableEntries(t *testing.T) {
	h, _, _ := testHub(t)
	for key, age := range map[string]time.Duration{
		"fresh":   0,
		"stale":   time.Hour,
		"expired": staleFor + time.Hour,
	} {
		metadataExec(
			t,
			h.db,
			`INSERT INTO rpc_cache(key,node_id,method,result,fetched_at)
			VALUES(?,'laptop','jira.issue','{}',?)`,
			key,
			time.Now().Add(-age).Unix(),
		)
	}
	h.pruneCache()
	rows, err := h.records("SELECT key FROM rpc_cache ORDER BY key")
	if err != nil || len(rows) != 2 || rows[0]["key"] != "fresh" || rows[1]["key"] != "stale" {
		t.Fatalf("remaining=%v err=%v", rows, err)
	}
}

func TestCacheWaiterCancellationDoesNotCancelSharedCall(t *testing.T) {
	h, _, _ := testHub(t)
	key := cacheKey("laptop", "jira.issue", nil)
	owner := &inflightCall{done: make(chan struct{})}
	h.rpcCache.inflight = map[string]*inflightCall{key: owner}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := h.fillCache(ctx, key, "laptop", proto.Message{}); err != context.Canceled {
		t.Fatalf("waiter error=%v", err)
	}
	select {
	case <-owner.done:
		t.Fatal("waiter closed the owner's call")
	default:
	}
	owner.result = json.RawMessage(`{"ok":true}`)
	close(owner.done)
	got, err := h.fillCache(context.Background(), key, "laptop", proto.Message{})
	if err != nil || string(got) != `{"ok":true}` {
		t.Fatalf("shared result=%s %v", got, err)
	}
}

// Stale-while-revalidate: an expired entry comes back at once (flagged stale) when the node is
// slower
// than staleWait, and the refreshed answer is there for the next request.
func TestRPCCacheServesStaleAtOnceThenFresh(t *testing.T) {
	h, _, _ := testHub(t)
	old := staleWait
	staleWait = time.Millisecond
	t.Cleanup(func() { staleWait = old })
	calls := fakeLaptop(t, h, nil) // answers after 20ms
	ctx := context.Background()
	m := proto.Message{
		Type:   "rpc",
		Method: "slack.history",
		Params: proto.Raw(map[string]string{"channel": "C1"}),
	}
	if _, err := h.cachedCall(ctx, "laptop", m, false); err != nil {
		t.Fatal(err)
	}
	metadataExec(t, h.db, "UPDATE rpc_cache SET fetched_at=?", time.Now().Add(-time.Hour).Unix())
	raw, stale, err := h.cachedCallStale(ctx, "laptop", m, false)
	if err != nil || !stale || string(raw) != `{"n":1}` {
		t.Fatalf("expected the old answer marked stale, got %s stale=%v %v", raw, stale, err)
	}
	deadline := time.Now().Add(2 * time.Second)
	for calls.Load() < 2 && time.Now().Before(deadline) {
		time.Sleep(5 * time.Millisecond)
	}
	time.Sleep(30 * time.Millisecond)
	raw, stale, _ = h.cachedCallStale(ctx, "laptop", m, false)
	if stale || string(raw) != `{"n":2}` {
		t.Fatalf("after the refresh: %s stale=%v", raw, stale)
	}
}

// Reading a conversation expires the lists instead of dropping them, so they still show at once.
func TestSlackMarkExpiresListsInsteadOfDropping(t *testing.T) {
	h, _, _ := testHub(t)
	fakeLaptop(t, h, nil)
	ctx := context.Background()
	chans := proto.Message{
		Type:   "rpc",
		Method: "slack.channels",
		Params: proto.Raw(map[string]any{}),
	}
	h.cachedCall(ctx, "laptop", chans, false)
	h.cachedCall(
		ctx,
		"laptop",
		proto.Message{
			Type:   "rpc",
			Method: "slack.mark",
			Params: proto.Raw(map[string]string{"channel": "C1", "ts": "1.2"}),
		},
		false,
	)
	var n int
	var fetched int64
	h.db.QueryRow("SELECT count(*), max(fetched_at) FROM rpc_cache WHERE method='slack.channels'").
		Scan(&n, &fetched)
	if n != 1 || time.Since(time.Unix(fetched, 0)) < cacheTTL["slack.channels"] {
		t.Fatalf("slack.channels after mark: rows=%d age=%v", n, time.Since(time.Unix(fetched, 0)))
	}
}

func TestPartialPeopleSearchNotCached(t *testing.T) {
	cases := []struct {
		method, result string
		want           bool
	}{
		{"slack.user", `{"users":[{"id":"U1"}],"partial":true}`, true},
		{"slack.user", `{"users":[{"id":"U1"}]}`, false},
		{"slack.history", `{"partial":true}`, false},
	}
	for _, c := range cases {
		if got := partialResult(c.method, json.RawMessage(c.result)); got != c.want {
			t.Errorf("partialResult(%s, %s) = %v, want %v", c.method, c.result, got, c.want)
		}
	}
}

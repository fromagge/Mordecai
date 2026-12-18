package hub

import (
	"context"
	"encoding/json"
	"sync/atomic"
	"testing"
	"time"

	"github.com/example/switchboard/internal/proto"
)

func unreadOf(t *testing.T, s string) slackUnread {
	var u slackUnread
	if err := json.Unmarshal([]byte(s), &u); err != nil {
		t.Fatal(err)
	}
	return u
}

func TestSlackDiffBaselineThenNewDMsMentionsAndThreads(t *testing.T) {
	var w slackWatch
	first := unreadOf(
		t,
		`{"conversations":[{"id":"D1","kind":"im","unread":true,"latest":"100.1"},{"id":"C1",`+
			`"kind":"channel","mentions":2,"unread":true}],"threads":{"mentions":1}}`,
	)
	news, badge, _ := w.diff("n", first)
	if len(news) != 0 || badge["dms"] != 1 || badge["mentions"] != 3 || badge["unread"] != 2 {
		t.Fatalf("baseline: news=%v badge=%v", news, badge)
	}
	second := unreadOf(
		t,
		`{"conversations":[{"id":"D1","kind":"im","unread":true,"latest":"105.2"},{"id":"C1",`+
			`"kind":"channel","mentions":3,"unread":true},{"id":"G1","kind":"mpim","unread":true,`+
			`"latest":"106.0"}],"threads":{"mentions":2}}`,
	)
	news, _, _ = w.diff("n", second)
	got := map[string]string{}
	for _, n := range news {
		got[n.Channel] = n.Kind
	}
	if got["D1"] != "dm" || got["C1"] != "mention" || got["G1"] != "dm" || got[""] != "thread" ||
		len(news) != 4 {
		t.Fatalf("news: %v", news)
	}
	news, _, _ = w.diff("n", second)
	if len(news) != 0 {
		t.Fatalf("same answer again should be quiet: %v", news)
	}
}

// Replies in followed threads without a mention stay quiet, like the Slack app.
func TestSlackDiffFollowedThreadRepliesQuiet(t *testing.T) {
	var w slackWatch
	w.diff("n", unreadOf(t, `{"conversations":[],"threads":{"unread":false,"mentions":0}}`))
	news, _, _ := w.diff(
		"n",
		unreadOf(t, `{"conversations":[],"threads":{"unread":true,"mentions":0}}`),
	)
	if len(news) != 0 {
		t.Fatalf("followed thread replies should not notify: %v", news)
	}
}

// A thread notification has no channel; it clears once Slack has no thread mentions or unreads
// left,
// instead of sticking on the badge after the thread was read.
func TestSlackThreadNoteClearsWhenThreadsRead(t *testing.T) {
	h, _, _ := testHub(t)
	p := &peer{
		send:    make(chan proto.Message, 10),
		pending: map[string]chan proto.Message{},
		done:    make(chan struct{}),
	}
	h.mu.Lock()
	h.nodes["laptop"] = p
	h.mu.Unlock()
	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(func() { cancel(); h.mu.Lock(); delete(h.nodes, "laptop"); h.mu.Unlock() })
	go func() {
		for {
			select {
			case m := <-p.send:
				reply := proto.Message{
					Type: "reply",
					ID:   m.ID,
					OK:   true,
					Result: json.RawMessage(
						`{"user_id":"UME","conversations":[],"threads":{"unread":false,"mentions":0}}`,
					),
				}
				h.mu.Lock()
				h.nodeMessage("laptop", p, reply)
				h.mu.Unlock()
			case <-ctx.Done():
				return
			}
		}
	}()
	h.addSlackNote(
		"laptop",
		map[string]any{
			"kind":    "thread",
			"channel": "",
			"text":    "New replies in threads that mention you",
		},
	)
	h.pollSlack(context.Background(), "laptop")
	var unread int
	h.db.QueryRow("SELECT count(*) FROM slack_notes WHERE read=0").Scan(&unread)
	if unread != 0 {
		t.Fatalf("thread note still unread after Slack reported none")
	}
}

// Asking for a poll while one runs polls once more after it, never piling up more.
func TestSlackNowRunsOnceMoreWhenAskedWhileBusy(t *testing.T) {
	h, _, _ := testHub(t)
	var polls atomic.Int64
	fakeLaptop(t, h, func(m proto.Message) bool { // answers after 20ms
		if m.Method == "slack.unread" {
			polls.Add(1)
		}
		return false
	})
	for range 5 {
		h.slackNow("laptop")
	}
	waitFor(t, func() bool {
		h.slack.mu.Lock()
		defer h.slack.mu.Unlock()
		return !h.slack.busy["laptop"]
	})
	if n := polls.Load(); n != 2 {
		t.Fatalf("polls=%d, want 2 (one, then one more for the asks that came while it ran)", n)
	}
}

// A Slack node connecting polls its unreads and warms the sidebar cache straight away.
func TestSlackOnlinePollsAndWarmsSidebar(t *testing.T) {
	h, _, _ := testHub(t)
	fakeLaptop(t, h, nil)
	h.slackOnline("laptop")
	waitFor(t, func() bool {
		var n int
		h.db.QueryRow(
			`SELECT count(*)
			FROM rpc_cache
			WHERE node_id='laptop' AND method='slack.channels'`,
		).
			Scan(&n)
		return n == 1
	})
}

func waitFor(t *testing.T, ok func() bool) {
	t.Helper()
	deadline := time.Now().Add(3 * time.Second)
	for !ok() {
		if time.Now().After(deadline) {
			t.Fatal("timed out")
		}
		time.Sleep(5 * time.Millisecond)
	}
}

// Slack's own settings decide: a channel set to every message notifies each one, and the rest
// only on mentions.
func TestSlackDiffFollowsNotificationLevels(t *testing.T) {
	var w slackWatch
	prefs := `"prefs":{"default":"mentions","channels":{"C1":"everything","C2":"nothing"},` +
		`"quiet":[[0,4102444800]]}`
	w.diff(
		"n",
		unreadOf(
			t,
			`{"user_id":"UME","conversations":[{"id":"C1","kind":"channel","latest":"1.0"},`+
				`{"id":"C3","kind":"channel","latest":"1.0"}],`+prefs+`}`,
		),
	)
	news, _, moved := w.diff(
		"n",
		unreadOf(
			t,
			`{"user_id":"UME","conversations":[{"id":"C1","kind":"channel","unread":true,"latest":"2.0"},`+
				`{"id":"C3","kind":"channel","unread":true,"latest":"2.0"}],`+prefs+`}`,
		),
	)
	if len(news) != 1 || news[0].Channel != "C1" || news[0].Kind != "message" || !moved {
		t.Fatalf("news: %v", news)
	}
	p, me := w.prefsOf("n")
	if me != "UME" || p.level("C2") != "nothing" || p.level("C3") != "mentions" ||
		p.level("D9") != "mentions" ||
		!p.quiet(time.Now()) {
		t.Fatalf("prefs %+v me %q", p, me)
	}
	if note := quietNote(map[string]any{}, p); note["quiet"] != true {
		t.Fatal("note during do not disturb should be quiet")
	}
}

package hub

import (
	"context"
	"encoding/json"
	"sync"
	"testing"

	"github.com/example/switchboard/internal/proto"
)

func feedOf(t *testing.T, s string) []slackFeedItem {
	t.Helper()
	var items []slackFeedItem
	if err := json.Unmarshal([]byte(s), &items); err != nil {
		t.Fatal(err)
	}
	return items
}

func TestSlackFeedDiff(t *testing.T) {
	var w slackWatch
	w.diffFeed(
		"n",
		"UME",
		feedOf(
			t,
			`[{"key":"a","kind":"mention","at":"100.0","message":{"user":"U1"}},{"key":"t",`+
				`"kind":"thread","at":"90.0","message":{"user":"U2"}}]`,
		),
	)
	news := w.diffFeed("n", "UME", feedOf(t, `[
		{"key":"b","kind":"mention","at":"120.0","message":{"user":"U1"}},
		{"key":"t","kind":"thread","at":"110.0","message":{"user":"U2"}},
		{"key":"r","kind":"reaction","at":"115.0","message":{"user":"U3"}},
		{"key":"mine","kind":"thread","at":"118.0","message":{"user":"UME"}},
		{"key":"a","kind":"mention","at":"100.0","message":{"user":"U1"}},
		{"key":"old","kind":"mention","at":"80.0","message":{"user":"U1"}}]`))
	got := []string{}
	for _, n := range news {
		got = append(got, n.Key)
	}
	// A new mention and a thread with a newer reply; not reactions, my own replies, unchanged or
	// older items.
	if len(got) != 2 || got[0] != "b" || got[1] != "t" {
		t.Fatalf("news=%v", got)
	}
}

// fakeSlack answers a node's Slack calls from the current answers (method -> JSON).
func fakeSlack(t *testing.T, h *Hub, answers map[string]string, mu *sync.Mutex) {
	t.Helper()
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
				mu.Lock()
				answer, ok := answers[m.Method]
				mu.Unlock()
				reply := proto.Message{
					Type:   "reply",
					ID:     m.ID,
					OK:     true,
					Result: json.RawMessage(answer),
				}
				if !ok {
					reply = proto.Message{Type: "reply", ID: m.ID, Error: "unexpected " + m.Method}
				}
				h.mu.Lock()
				h.nodeMessage("laptop", p, reply)
				h.mu.Unlock()
			case <-ctx.Done():
				return
			}
		}
	}()
}

// A reply in a thread notifies with who wrote what, survives its (read) channel being swept, and
// clears once Slack has no unread threads left.
func TestSlackThreadReplyNotifiesFromTheFeed(t *testing.T) {
	h, _, _ := testHub(t)
	var mu sync.Mutex
	answers := map[string]string{
		"slack.unread": `{"user_id":"UME","conversations":[{"id":"C1","kind":"channel",` +
			`"unread":false,"mentions":0,"latest":"50.0"}],"threads":{"unread":false,` +
			`"mentions":0}}`,
		"slack.activity": `{"items":[]}`,
		"slack.channels": `{"channels":[{"id":"C1","name":"eng","kind":"channel"}]}`,
	}
	fakeSlack(t, h, answers, &mu)
	ctx := context.Background()
	h.pollSlack(ctx, "laptop") // baseline
	mu.Lock()
	answers["slack.unread"] = `{"user_id":"UME","conversations":[{"id":"C1","kind":"channel",` +
		`"unread":false,"mentions":0,"latest":"50.0"}],` +
		`"threads":{"unread":true,"mentions":1}}`
	answers["slack.activity"] = `{"items":[{"key":"C1-40.0","kind":"mention","channel":"C1",` +
		`"at":"60.0","thread_ts":"40.0","message":{"ts":"60.0","user":"U1",` +
		`"user_name":"Dana","text":"@me can you look?"}}]}`
	mu.Unlock()
	h.pollSlack(ctx, "laptop")
	var note string
	var read bool
	if err := h.db.QueryRow(
		"SELECT note, read FROM slack_notes WHERE node_id='laptop'",
	).Scan(&note, &read); err != nil {
		t.Fatal(err)
	}
	var n map[string]any
	json.Unmarshal([]byte(note), &n)
	if read || n["kind"] != "mention" || n["user_name"] != "Dana" || n["thread_ts"] != "40.0" ||
		n["in_thread"] != true ||
		n["channel_name"] != "eng" {
		t.Fatalf("note=%s read=%v", note, read)
	}
	var count int
	h.db.QueryRow("SELECT count(*) FROM slack_notes").Scan(&count)
	if count != 1 {
		t.Fatalf("notes=%d, want only the feed's (not the counts' generic thread note too)", count)
	}
	mu.Lock()
	answers["slack.unread"] = `{"user_id":"UME","conversations":[{"id":"C1","kind":"channel",` +
		`"unread":false,"mentions":0,"latest":"50.0"}],` +
		`"threads":{"unread":false,"mentions":0}}`
	mu.Unlock()
	h.pollSlack(ctx, "laptop")
	h.db.QueryRow("SELECT read FROM slack_notes").Scan(&read)
	if !read {
		t.Fatal("thread note still unread after Slack reported the threads read")
	}
}

// Replies in threads Slack follows for me don't notify; mentions and threads watched with
// "Notify me" do.
func TestSlackFeedFollowedThreadsQuiet(t *testing.T) {
	h, _, _ := testHub(t)
	var mu sync.Mutex
	answers := map[string]string{
		"slack.unread": `{"user_id":"UME","conversations":[{"id":"C1","kind":"channel",` +
			`"unread":false,"mentions":0,"latest":"50.0"}],"threads":{"unread":false,` +
			`"mentions":0}}`,
		"slack.activity": `{"items":[]}`,
		"slack.channels": `{"channels":[{"id":"C1","name":"eng","kind":"channel"}]}`,
	}
	fakeSlack(t, h, answers, &mu)
	if _, err := h.db.Exec(
		"INSERT INTO slack_thread_watch(node_id,channel,thread_ts) VALUES('laptop','C1','30.0')",
	); err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	h.pollSlack(ctx, "laptop") // baseline
	mu.Lock()
	answers["slack.unread"] = `{"user_id":"UME","conversations":[{"id":"C1","kind":"channel",` +
		`"unread":false,"mentions":0,"latest":"50.0"}],` +
		`"threads":{"unread":true,"mentions":1}}`
	answers["slack.activity"] = `{"items":[` +
		`{"key":"followed","kind":"thread","channel":"C1","at":"61.0","thread_ts":"20.0",` +
		`"message":{"ts":"61.0","user":"U2","user_name":"Gera","text":"approved"}},` +
		`{"key":"watched","kind":"thread","channel":"C1","at":"62.0","thread_ts":"30.0",` +
		`"message":{"ts":"62.0","user":"U3","user_name":"Micah","text":"deployed"}},` +
		`{"key":"tagged","kind":"mention","channel":"C1","at":"63.0","thread_ts":"40.0",` +
		`"message":{"ts":"63.0","user":"U1","user_name":"Dana","text":"@me look"}}]}`
	mu.Unlock()
	h.pollSlack(ctx, "laptop")
	rows, err := h.db.Query("SELECT ts FROM slack_notes WHERE node_id='laptop' ORDER BY ts")
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	got := []string{}
	for rows.Next() {
		var ts string
		rows.Scan(&ts)
		got = append(got, ts)
	}
	if len(got) != 2 || got[0] != "62.0" || got[1] != "63.0" {
		t.Fatalf("notes=%v, want the watched thread (62.0) and the mention (63.0) only", got)
	}
}

// A workspace that refuses the feed and the counts still notifies new mentions, from the
// mentions-search fallback.
func TestSlackFallbackMentionsNotify(t *testing.T) {
	h, _, _ := testHub(t)
	var mu sync.Mutex
	answers := map[string]string{
		"slack.unread":   `{"user_id":"UME","conversations":[],"threads":{"unread":false,"mentions":0}}`,
		"slack.activity": `{"fallback":true,"items":[{"key":"p1","kind":"mention","channel":"C1","at":"50.0","message":{"ts":"50.0","user":"U1","user_name":"Dana","text":"old"}}]}`,
		"slack.channels": `{"channels":[{"id":"C1","name":"eng","kind":"channel"}]}`,
	}
	fakeSlack(t, h, answers, &mu)
	ctx := context.Background()
	h.pollSlack(ctx, "laptop") // baseline
	mu.Lock()
	answers["slack.activity"] = `{"fallback":true,"items":[{"key":"p2","kind":"mention","channel":"C1","at":"60.0","message":{"ts":"60.0","user":"U1","user_name":"Dana","text":"@me look"}},{"key":"p1","kind":"mention","channel":"C1","at":"50.0","message":{"ts":"50.0","user":"U1","user_name":"Dana","text":"old"}}]}`
	mu.Unlock()
	h.slack.mu.Lock()
	h.slack.feedAt["laptop"] = h.slack.feedAt["laptop"].Add(-slackFeedEvery)
	h.slack.mu.Unlock()
	h.pollSlack(ctx, "laptop")
	var count int
	h.db.QueryRow("SELECT count(*) FROM slack_notes WHERE node_id='laptop'").Scan(&count)
	if count != 1 {
		t.Fatalf("notes=%d, want 1 for the new mention", count)
	}
}

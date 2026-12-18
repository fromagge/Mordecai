package hub

import (
	"context"
	"encoding/json"
	"testing"
	"time"

	"github.com/example/switchboard/internal/proto"
)

func TestWatchedThreadRepliesNotify(t *testing.T) {
	h, server, client := testHub(t)
	login(t, client, server.URL)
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
				result := `{"channels":[{"id":"C1","name":"eng","kind":"channel"}]}`
				if m.Method == "slack.thread" {
					result = `{"messages":[` +
						`{"ts":"1700000000.000100","text":"root","user_name":"Me"},` +
						`{"ts":"1700000000.000200","text":"done, take a look","user_name":"Dana"}]}`
				}
				h.mu.Lock()
				h.nodeMessage(
					"laptop",
					p,
					proto.Message{
						Type:   "reply",
						ID:     m.ID,
						OK:     true,
						Result: json.RawMessage(result),
					},
				)
				h.mu.Unlock()
			case <-ctx.Done():
				return
			}
		}
	}()

	watch := map[string]any{
		"node_id":   "laptop",
		"channel":   "C1",
		"thread_ts": "1700000000.000100",
		"on":        true,
	}
	request(t, client, "POST", server.URL+"/api/slack/watch", watch, 200, nil)
	request(
		t,
		client,
		"POST",
		server.URL+"/api/slack/watch",
		map[string]any{"node_id": "laptop", "channel": "nope", "thread_ts": "1", "on": true},
		400,
		nil,
	)
	var list []threadWatch
	request(t, client, "GET", server.URL+"/api/slack/watch?node=laptop", nil, 200, &list)
	if len(list) != 1 {
		t.Fatalf("watches %v", list)
	}
	live := func(ts string, mine bool) {
		h.mu.Lock()
		h.slackLiveMessage(
			"laptop",
			proto.Raw(
				map[string]any{
					"kind":      "message",
					"channel":   "C1",
					"ts":        ts,
					"thread_ts": "1700000000.000100",
					"mine":      mine,
				},
			),
		)
		h.mu.Unlock()
	}
	live("1700000000.000300", true) // my own reply
	live("1700000000.000200", false)
	deadline := time.Now().Add(5 * time.Second)
	var note string
	for h.db.QueryRow("SELECT note FROM slack_notes WHERE ts='1700000000.000200'").Scan(&note) != nil {
		if time.Now().After(deadline) {
			t.Fatal("no note for the watched reply")
		}
		time.Sleep(10 * time.Millisecond)
	}
	var n map[string]any
	json.Unmarshal([]byte(note), &n)
	if n["user_name"] != "Dana" || n["watched"] != true || n["thread_ts"] != "1700000000.000100" ||
		n["channel_name"] != "eng" {
		t.Fatalf("note %v", n)
	}
	var count int
	h.db.QueryRow("SELECT COUNT(*) FROM slack_notes").Scan(&count)
	if count != 1 {
		t.Fatalf("notes %d", count)
	}
	watch["on"] = false
	request(t, client, "POST", server.URL+"/api/slack/watch", watch, 200, nil)
	if h.threadWatched("laptop", "C1", "1700000000.000100") {
		t.Fatal("still watched")
	}
}

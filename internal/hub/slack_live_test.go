package hub

import (
	"sync/atomic"
	"testing"
	"time"

	"github.com/example/switchboard/internal/proto"
)

func TestSlackLiveChangesPollOnlyWhenTheyMayNotify(t *testing.T) {
	h, _, _ := testHub(t)
	var polls atomic.Int64
	fakeLaptop(t, h, func(m proto.Message) bool {
		if m.Method == "slack.unread" {
			polls.Add(1)
		}
		return false
	})
	idle := func() bool {
		h.slack.mu.Lock()
		defer h.slack.mu.Unlock()
		return !h.slack.busy["laptop"] && !h.slack.soon["laptop"]
	}
	live := func(ev map[string]any) {
		h.mu.Lock()
		h.slackLiveMessage("laptop", proto.Raw(ev))
		h.mu.Unlock()
	}
	live(map[string]any{"connected": true}) // catches up at once
	waitFor(t, func() bool { return polls.Load() == 1 && idle() })
	if !h.slack.live["laptop"] || h.slack.due("laptop") {
		t.Fatal("a live node isn't due for the steady poll right after one")
	}

	live(map[string]any{"kind": "message", "channel": "C1", "ts": "1.1"}) // chatter
	time.Sleep(50 * time.Millisecond)
	if polls.Load() != 1 {
		t.Fatalf("chatter polled: %d", polls.Load())
	}

	old := h.slack.polled["laptop"]
	for range 5 { // a burst: one poll, slackLiveGap after the last one
		live(map[string]any{"kind": "message", "channel": "D1", "ts": "1.2", "notify": true})
	}
	h.slack.mu.Lock()
	scheduled := h.slack.soon["laptop"]
	h.slack.mu.Unlock()
	if !scheduled || polls.Load() != 1 {
		t.Fatalf("burst within the gap: scheduled=%v polls=%d", scheduled, polls.Load())
	}
	h.slack.mu.Lock()
	h.slack.polled["laptop"] = old.Add(-slackLiveGap) // as if the gap had passed
	h.slack.mu.Unlock()
	live(map[string]any{"kind": "im_marked", "channel": "D1", "ts": "1.2"})
	if polls.Load() > 2 {
		t.Fatalf("polls=%d", polls.Load())
	}

	live(map[string]any{"connected": false})
	if !h.slack.due("laptop") {
		t.Fatal("without a live connection the steady poll applies")
	}
}

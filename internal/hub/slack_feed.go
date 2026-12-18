package hub

import (
	"context"
	"encoding/json"
	"strings"
	"time"

	"github.com/example/switchboard/internal/proto"
)

// Slack's Activity feed names each mention and thread reply (who wrote what, and where), where the
// counts only say that something in some thread changed. On Enterprise Grid most mentions are in
// threads, so without the feed they never notified. The hub reads the feed when the counts move,
// and every slackFeedEvery to catch more replies in threads that were already unread. The first
// read
// per node only sets the baseline, like the counts.
const slackFeedEvery = 2 * time.Minute

// slackActivityCall has the browser's Activity params, so reading it also refreshes that view's
// cache entry.
var slackActivityCall = proto.Message{
	Type:   "rpc",
	Method: "slack.activity",
	Params: proto.Raw(map[string]any{"limit": 40}),
}

type slackFeedItem struct {
	Key      string `json:"key"`
	Kind     string `json:"kind"`
	Channel  string `json:"channel"`
	At       string `json:"at"`
	ThreadTS string `json:"thread_ts"`
	Message  struct {
		TS        string `json:"ts"`
		User      string `json:"user"`
		UserName  string `json:"user_name"`
		UserImage string `json:"user_image"`
		Text      string `json:"text"`
	} `json:"message"`
}

// tsBefore orders Slack timestamps ("seconds.micros") by value; "" is before everything.
func tsBefore(a, b string) bool {
	ai, af, _ := strings.Cut(a, ".")
	bi, bf, _ := strings.Cut(b, ".")
	if len(ai) != len(bi) {
		return len(ai) < len(bi)
	}
	if ai != bi {
		return ai < bi
	}
	return af < bf
}

func (w *slackWatch) feedDue(node string, moved bool) bool {
	w.mu.Lock()
	defer w.mu.Unlock()
	_, known := w.feed[node]
	return moved || !known || time.Since(w.feedAt[node]) >= slackFeedEvery
}

// diffFeed records a read of the feed and returns the mentions and thread replies from others that
// are newer than anything in the previous read.
func (w *slackWatch) diffFeed(node, me string, items []slackFeedItem) []slackFeedItem {
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.feed == nil {
		w.feed, w.feedAt = map[string]map[string]string{}, map[string]time.Time{}
	}
	prev, known := w.feed[node]
	// An item new to the window but older than all of the last read (it moved up because others
	// were removed) isn't news.
	floor := ""
	for _, at := range prev {
		if floor == "" || tsBefore(at, floor) {
			floor = at
		}
	}
	next := map[string]string{}
	news := []slackFeedItem{}
	for _, it := range items {
		next[it.Key] = it.At
		if known && (it.Kind == "mention" || it.Kind == "thread") && it.Message.User != me &&
			tsBefore(prev[it.Key], it.At) &&
			tsBefore(floor, it.At) {
			news = append(news, it)
		}
	}
	w.feed[node], w.feedAt[node] = next, time.Now()
	return news
}

// slackFeedNotes reads the feed when it's due and returns notes for what's new. ok is false when
// it wasn't read (not due, or Slack won't give it here), so the counts' own notes stand; a
// mentions-search fallback still returns its notes with ok false.
func (h *Hub) slackFeedNotes(
	ctx context.Context,
	node, me string,
	moved bool,
) (notes []map[string]any, ok bool) {
	if !h.slack.feedDue(node, moved) {
		return nil, false
	}
	raw, err := h.cachedCall(ctx, node, slackActivityCall, true)
	if err != nil {
		return nil, false
	}
	var r struct {
		Items    []slackFeedItem `json:"items"`
		Fallback bool            `json:"fallback"`
	}
	if json.Unmarshal(raw, &r) != nil {
		return nil, false
	}
	// Workspaces that refuse the feed (and often the counts, "team_is_restricted") answer with a
	// mentions search instead. Its mentions still notify; the counts' own notes stand beside them
	// (the caller drops a repeated channel and ts).
	ok = !r.Fallback
	for _, it := range h.slack.diffFeed(node, me, r.Items) {
		// Replies in threads Slack follows for me (I replied or was tagged once) don't alert, like
		// the Slack app: only mentions, DMs and threads watched here with "Notify me".
		if it.Kind == "thread" && !h.threadWatched(node, it.Channel, it.ThreadTS) {
			continue
		}
		m := it.Message
		note := map[string]any{
			"kind":       it.Kind,
			"channel":    it.Channel,
			"ts":         m.TS,
			"user_name":  m.UserName,
			"user_image": m.UserImage,
			"text":       clipNote(m.Text),
		}
		if it.ThreadTS != "" && it.ThreadTS != m.TS {
			note["thread_ts"], note["in_thread"] = it.ThreadTS, true
		}
		h.nameSlackChannel(ctx, node, note)
		notes = append(notes, note)
	}
	return notes, ok
}

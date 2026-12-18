package hub

import (
	"context"
	"encoding/json"
	"maps"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/example/switchboard/internal/proto"
)

// Slack notifications: the hub asks each Slack node for its unread counters
// every slackPollEvery while someone has Mordecai open (every slackIdleEvery
// otherwise, and right after each change with a live connection, slack_live.go), diffs them with
// the previous answer,
// saves new DMs, mentions and thread replies (slack_notes.go) and pushes them
// to the browsers, plus badge totals.
//
// Slack comes first whenever a connection appears: a node connecting or a
// browser opening Mordecai polls at once (slackNow), so what arrived while
// either was away is the first thing to show up.
const (
	slackPollEvery = 20 * time.Second
	slackIdleEvery = 2 * time.Minute
)

type slackSeen struct {
	Latest   string
	Mentions int
	Unread   bool
	Kind     string
}

type slackWatch struct {
	mu      sync.Mutex
	seen    map[string]map[string]slackSeen // node -> conversation -> last answer
	threads map[string]int                  // node -> thread mention count
	replies map[string]bool                 // node -> followed threads had unread replies
	busy    map[string]bool                 // node -> a poll is running
	again   map[string]bool                 // node -> asked for again while running
	badges  map[string]map[string]int       // node -> last badge sent
	feed    map[string]map[string]string    // node -> Activity item key -> its time (slack_feed.go)
	feedAt  map[string]time.Time
	// Live connections (slack_live.go): which nodes have one, when each poll last began, and
	// which have a poll scheduled.
	live   map[string]bool
	polled map[string]time.Time
	soon   map[string]bool
	prefs  map[string]slackPrefs // node -> its Slack notification settings, from the last poll
	me     map[string]string     // node -> my Slack user
}

// slackPrefs are Slack's own notification settings (node/slack_prefs.go).
type slackPrefs struct {
	Default  string            `json:"default"`
	Channels map[string]string `json:"channels"`
	Quiet    [][2]int64        `json:"quiet"`
}

// level is how a conversation notifies: everything, mentions or nothing.
func (p slackPrefs) level(channel string) string {
	if l := p.Channels[channel]; l != "" {
		return l
	}
	if p.Default == "" {
		return "mentions"
	}
	return p.Default
}

// quiet says whether do not disturb is on now.
func (p slackPrefs) quiet(now time.Time) bool {
	for _, w := range p.Quiet {
		if now.Unix() >= w[0] && now.Unix() < w[1] {
			return true
		}
	}
	return false
}

// prefsOf is a node's last known notification settings and Slack user.
func (w *slackWatch) prefsOf(node string) (slackPrefs, string) {
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.prefs[node], w.me[node]
}

type slackUnread struct {
	UserID        string `json:"user_id"`
	Conversations []struct {
		ID       string `json:"id"`
		Kind     string `json:"kind"`
		Unread   bool   `json:"unread"`
		Mentions int    `json:"mentions"`
		Latest   string `json:"latest"`
	} `json:"conversations"`
	Threads struct {
		Unread   bool `json:"unread"`
		Mentions int  `json:"mentions"`
	} `json:"threads"`
	Prefs *slackPrefs `json:"prefs"`
}

func (h *Hub) watchSlack(ctx context.Context) {
	ticker := time.NewTicker(slackPollEvery)
	defer ticker.Stop()
	var lastIdle time.Time
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			h.mu.Lock()
			watching := len(h.browsers) > 0
			nodes := h.slackNodesLocked()
			h.mu.Unlock()
			if !watching {
				if time.Since(lastIdle) < slackIdleEvery {
					continue
				}
				lastIdle = time.Now()
			}
			for _, id := range nodes {
				if h.slack.due(id) {
					h.slackNow(id)
				}
			}
		}
	}
}

// slackNodesLocked lists the connected nodes that have Slack; callers hold h.mu.
func (h *Hub) slackNodesLocked() []string {
	nodes := []string{}
	for id, p := range h.nodes {
		if slices.Contains(p.features, "slack") {
			nodes = append(nodes, id)
		}
	}
	return nodes
}

// slackNow polls a node's Slack in the background. One poll runs per node at a time; asking while
// one runs polls once more after it, so a change (something just read, a reconnect) is never
// missed.
func (h *Hub) slackNow(node string) {
	w := &h.slack
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.busy[node] {
		w.again[node] = true
		return
	}
	w.busy[node] = true
	go func() {
		for {
			w.mu.Lock()
			w.polled[node] = time.Now()
			w.mu.Unlock()
			h.pollSlack(h.knowledgeJobs.ctx, node)
			w.mu.Lock()
			if !w.again[node] {
				delete(w.busy, node)
				w.mu.Unlock()
				return
			}
			delete(w.again, node)
			w.mu.Unlock()
		}
	}()
}

// slackOnline runs when a Slack node connects. Its unread state and sidebar are fetched before
// anything else asks, so missed messages notify and Slack opens straight from the cache.
func (h *Hub) slackOnline(node string) {
	h.slackNow(node)
	h.slackLiveStart(node)
	go func() {
		defer recoverJob("slackOnline")
		h.cachedCall(h.knowledgeJobs.ctx, node, slackChannelsCall, true)
	}()
}

// slackChannelsCall is the sidebar listing, with the same params the browser sends (so it shares
// the cache entry).
var slackChannelsCall = proto.Message{
	Type:   "rpc",
	Method: "slack.channels",
	Params: proto.Raw(map[string]any{}),
}

// slackExpiredText starts the node's error for a dead Slack login (node/slack.go).
const slackExpiredText = "Slack session expired"

type slackNew struct{ Channel, Kind, Text, TS string }

func (h *Hub) pollSlack(ctx context.Context, node string) {
	defer recoverJob("pollSlack")
	raw, err := h.call(
		ctx,
		node,
		proto.Message{Type: "rpc", Method: "slack.unread", Params: proto.Raw(map[string]any{})},
	)
	if err != nil {
		// An expired login: tell the browsers so the sidebar and Slack page can say so.
		if strings.Contains(err.Error(), slackExpiredText) {
			badge := map[string]int{"dms": 0, "mentions": 0, "unread": 0, "expired": 1}
			if h.slack.badgeChanged(node, badge) {
				h.send(proto.Message{Type: "slack.unread", NodeID: node, Event: proto.Raw(badge)})
			}
		}
		return
	}
	var u slackUnread
	if json.Unmarshal(raw, &u) != nil {
		return
	}
	news, badge, moved := h.slack.diff(node, u)
	if h.slack.badgeChanged(node, badge) {
		h.mu.Lock()
		watching := len(h.browsers) > 0
		h.mu.Unlock()
		if watching {
			// Open Slack pages reload their sidebar on this; have the fresh one cached for them.
			h.cachedCall(ctx, node, slackChannelsCall, true)
		}
		h.send(proto.Message{Type: "slack.unread", NodeID: node, Event: proto.Raw(badge)})
	}
	feed, fromFeed := h.slackFeedNotes(ctx, node, u.UserID, moved)
	if fromFeed {
		// The feed names mentions and thread replies itself; the counts still tell of new DMs.
		news = slices.DeleteFunc(news, func(n slackNew) bool { return n.Kind != "dm" })
	}
	prefs, _ := h.slack.prefsOf(node)
	news = slices.DeleteFunc(
		news,
		func(n slackNew) bool { return n.Channel != "" && prefs.level(n.Channel) == "nothing" },
	)
	notes := []map[string]any{}
	for _, n := range news[:min(len(news), 5)] {
		if note := h.slackNote(ctx, node, u.UserID, n); note != nil {
			notes = append(notes, note)
		}
	}
	// A mention in a group DM is also a new DM: notify it once.
	seen := map[[2]any]bool{}
	for _, note := range append(notes, feed...)[:min(len(notes)+len(feed), 8)] {
		if c, _ := note["channel"].(string); c != "" && prefs.level(c) == "nothing" {
			continue
		}
		if k := [2]any{note["channel"], note["ts"]}; note["ts"] == nil || !seen[k] {
			seen[k] = true
			h.addSlackNote(node, quietNote(note, prefs))
		}
	}
	// Conversations read elsewhere (Slack itself, another device) clear their notifications here.
	// Thread replies don't make a conversation unread, so those wait for the threads to be read.
	read := []any{node}
	for _, c := range u.Conversations {
		if !c.Unread && c.Mentions == 0 {
			read = append(read, c.ID)
		}
	}
	if len(read) > 1 {
		h.markSlackNotesRead(
			ctx,
			"node_id=? AND json_extract(note,'$.in_thread') IS NULL AND channel IN (?"+strings.Repeat(
				",?",
				len(read)-2,
			)+")",
			read,
			false,
		)
	}
	// Thread notes clear once Slack has no thread mentions or unread threads left (read here or in
	// Slack).
	if !u.Threads.Unread && u.Threads.Mentions == 0 {
		h.markSlackNotesRead(
			ctx,
			"node_id=? AND (channel='' OR json_extract(note,'$.in_thread')) "+
				"AND json_extract(note,'$.watched') IS NULL",
			[]any{node},
			false,
		)
	}
}

// diff records the new answer and returns what is new since the last one, and
// whether anything that could notify moved (a DM's newest message, mentions,
// thread state). The first answer for a node only sets the baseline, so
// restarts don't replay everything that was already unread.
func (w *slackWatch) diff(
	node string,
	u slackUnread,
) (news []slackNew, badge map[string]int, moved bool) {
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.seen == nil {
		w.seen = map[string]map[string]slackSeen{}
		w.threads = map[string]int{}
		w.replies = map[string]bool{}
	}
	if w.prefs == nil {
		w.prefs, w.me = map[string]slackPrefs{}, map[string]string{}
	}
	if u.Prefs != nil {
		w.prefs[node] = *u.Prefs
	}
	w.me[node] = u.UserID
	prefs := w.prefs[node]
	prev, known := w.seen[node]
	next := map[string]slackSeen{}
	news = []slackNew{}
	badge = map[string]int{"dms": 0, "mentions": u.Threads.Mentions, "unread": 0}
	for _, c := range u.Conversations {
		next[c.ID] = slackSeen{c.Latest, c.Mentions, c.Unread, c.Kind}
		direct := c.Kind == "im" || c.Kind == "mpim"
		if c.Unread {
			badge["unread"]++
			if direct {
				badge["dms"]++
			}
		}
		badge["mentions"] += c.Mentions
		if !known {
			continue
		}
		p := prev[c.ID]
		moved = moved || c.Mentions > p.Mentions || direct && c.Latest != p.Latest
		switch {
		case direct && c.Unread && c.Latest > p.Latest:
			news = append(news, slackNew{Channel: c.ID, Kind: "dm"})
		case !direct && c.Mentions > p.Mentions:
			news = append(news, slackNew{Channel: c.ID, Kind: "mention"})
		case !direct && c.Unread && c.Latest > p.Latest && prefs.level(c.ID) == "everything":
			// Set to notify on every message in Slack.
			moved = true
			news = append(news, slackNew{Channel: c.ID, Kind: "message"})
		}
	}
	moved = known &&
		(moved || u.Threads.Mentions != w.threads[node] || u.Threads.Unread != w.replies[node])
	if known && u.Threads.Mentions > w.threads[node] {
		news = append(
			news,
			slackNew{Kind: "thread", Text: "New replies in threads that mention you"},
		)
	}
	// Replies in threads you follow without a mention don't alert (the Slack app doesn't either).
	w.seen[node], w.threads[node], w.replies[node] = next, u.Threads.Mentions, u.Threads.Unread
	return news, badge, moved
}

// badgeChanged records a node's badge totals and reports whether they differ
// from the last ones sent (browsers that connect later fetch them fresh).
func (w *slackWatch) badgeChanged(node string, badge map[string]int) bool {
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.badges == nil {
		w.badges = map[string]map[string]int{}
	}
	if maps.Equal(w.badges[node], badge) {
		return false
	}
	w.badges[node] = badge
	return true
}

// lastBadges is a copy of the latest badge totals per node, for browsers that just connected.
func (w *slackWatch) lastBadges() map[string]map[string]int {
	w.mu.Lock()
	defer w.mu.Unlock()
	return maps.Clone(w.badges)
}

// slackNote fetches the message behind a new item so the notification says who
// wrote what, not just that something changed.
func (h *Hub) slackNote(ctx context.Context, node, me string, n slackNew) map[string]any {
	note := map[string]any{"kind": n.Kind, "channel": n.Channel}
	if n.Channel == "" {
		note["text"] = n.Text
		return note
	}
	h.nameSlackChannel(ctx, node, note)
	raw, err := h.cachedCall(
		ctx,
		node,
		proto.Message{
			Type:   "rpc",
			Method: "slack.history",
			Params: proto.Raw(map[string]any{"channel": n.Channel, "limit": 5}),
		},
		true,
	)
	if err != nil {
		return note
	}
	var r struct {
		Messages []struct {
			TS, User, Text string
			UserName       string `json:"user_name"`
			UserImage      string `json:"user_image"`
		} `json:"messages"`
	}
	json.Unmarshal(raw, &r)
	for _, m := range r.Messages {
		if m.User == me || strings.TrimSpace(m.Text) == "" || n.TS != "" && m.TS != n.TS {
			continue
		}
		note["ts"] = m.TS
		note["user_name"] = m.UserName
		note["user_image"] = m.UserImage
		note["text"] = clipNote(m.Text)
		break
	}
	return note
}

// nameSlackChannel adds the conversation's name and kind to a note, from the cached sidebar.
func (h *Hub) nameSlackChannel(ctx context.Context, node string, note map[string]any) {
	raw, err := h.cachedCall(ctx, node, slackChannelsCall, false)
	if err != nil {
		return
	}
	var r struct {
		Channels []struct {
			ID, Name, Kind string
		} `json:"channels"`
	}
	json.Unmarshal(raw, &r)
	for _, c := range r.Channels {
		if c.ID == note["channel"] {
			note["channel_name"], note["channel_kind"] = c.Name, c.Kind
		}
	}
}

func clipNote(text string) string {
	if r := []rune(text); len(r) > 300 {
		return string(r[:297]) + "…"
	}
	return text
}

// send broadcasts from a background goroutine, under the hub lock like other jobs.
func (h *Hub) send(m proto.Message) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if !h.closed {
		h.broadcast(m)
	}
}

// quietNote marks a note that arrived during do not disturb: it is kept and listed, without an
// alert.
func quietNote(note map[string]any, prefs slackPrefs) map[string]any {
	if prefs.quiet(time.Now()) {
		note["quiet"] = true
	}
	return note
}

// slackKeywordNote notifies a message with one of my Slack keywords, reported by the live
// connection.
func (h *Hub) slackKeywordNote(node, channel, ts string) {
	defer recoverJob("slackKeywordNote")
	prefs, me := h.slack.prefsOf(node)
	if channel == "" || ts == "" || prefs.level(channel) == "nothing" {
		return
	}
	ctx, cancel := context.WithTimeout(h.knowledgeJobs.ctx, 30*time.Second)
	defer cancel()
	n := slackNew{Channel: channel, Kind: "keyword", TS: ts}
	if note := h.slackNote(ctx, node, me, n); note != nil && note["ts"] == ts {
		h.addSlackNote(node, quietNote(note, prefs))
	}
}

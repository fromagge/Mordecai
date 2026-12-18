package hub

import (
	"encoding/json"
	"slices"
	"strings"
	"time"

	"github.com/example/switchboard/internal/proto"
)

// Nodes can hold Slack's own live connection (node/slack_live.go) and report each change as it
// happens: then the hub polls right after anything that may notify or changes read state, instead
// of every slackPollEvery, and backs that up with a poll every slackLiveEvery, which is about how
// often Slack's web client asks for its counts. Open pages hear of every change in their channel.
const (
	slackLiveGap   = 3 * time.Second  // live changes poll at most this often per node
	slackLiveEvery = 60 * time.Second // the backstop poll while the live connection is up
)

// slackLiveOn says whether the hub turns a node's live connection on: the nodes listed in
// slack_live, or every node with "*".
func (h *Hub) slackLiveOn(node string) bool {
	return slices.Contains(h.Config.SlackLive, "*") || slices.Contains(h.Config.SlackLive, node)
}

// slackLiveStart asks a Slack node that just connected to open its live connection.
func (h *Hub) slackLiveStart(node string) {
	if !h.slackLiveOn(node) {
		return
	}
	go func() {
		defer recoverJob("slackLiveStart")
		raw, err := h.call(
			h.knowledgeJobs.ctx,
			node,
			proto.Message{
				Type:   "rpc",
				Method: "slack.live",
				Params: proto.Raw(map[string]bool{"on": true}),
			},
		)
		var st struct {
			Connected bool `json:"connected"`
		}
		if err == nil && json.Unmarshal(raw, &st) == nil && st.Connected {
			// Already up (the hub restarted, not the node): it won't say hello again.
			h.mu.Lock()
			if !h.closed {
				h.slackLiveMessage(node, proto.Raw(map[string]bool{"connected": true}))
			}
			h.mu.Unlock()
		}
	}()
}

type slackLiveEvent struct {
	Connected *bool  `json:"connected"`
	Kind      string `json:"kind"`
	Channel   string `json:"channel"`
	TS        string `json:"ts"`
	ThreadTS  string `json:"thread_ts"`
	Notify    bool   `json:"notify"`
	Keyword   bool   `json:"keyword"`
	Mine      bool   `json:"mine"`
}

// slackLiveMessage handles a node's live report; callers hold h.mu.
func (h *Hub) slackLiveMessage(node string, raw json.RawMessage) {
	var ev slackLiveEvent
	if json.Unmarshal(raw, &ev) != nil {
		return
	}
	if ev.Connected != nil {
		h.slack.setLive(node, *ev.Connected)
		h.broadcast(
			proto.Message{
				Type:   "slack.live",
				NodeID: node,
				Event:  proto.Raw(map[string]bool{"connected": *ev.Connected}),
			},
		)
		if *ev.Connected {
			h.slackNow(node) // anything missed while it was down
		}
		return
	}
	// Only what browsers need to refresh: never text.
	h.broadcast(
		proto.Message{
			Type:   "slack.change",
			NodeID: node,
			Event: proto.Raw(
				map[string]string{
					"kind":      ev.Kind,
					"channel":   ev.Channel,
					"ts":        ev.TS,
					"thread_ts": ev.ThreadTS,
				},
			),
		},
	)
	if ev.Keyword {
		go h.slackKeywordNote(node, ev.Channel, ev.TS)
	}
	if ev.Kind == "message" && !ev.Mine && ev.ThreadTS != "" && ev.ThreadTS != ev.TS &&
		h.threadWatched(node, ev.Channel, ev.ThreadTS) {
		go h.slackThreadNote(node, ev.Channel, ev.ThreadTS, ev.TS)
	}
	if ev.Notify || strings.HasSuffix(ev.Kind, "_marked") || ev.Kind == "update_thread_state" ||
		h.slack.isGroupDM(node, ev.Channel) {
		h.slackSoon(node)
	}
}

// slackSoon polls after a live change: at once, or slackLiveGap after the last poll began, so a
// burst of changes costs one poll per gap.
func (h *Hub) slackSoon(node string) {
	w := &h.slack
	w.mu.Lock()
	if w.soon[node] {
		w.mu.Unlock()
		return
	}
	wait := slackLiveGap - time.Since(w.polled[node])
	if wait <= 0 {
		w.mu.Unlock()
		h.slackNow(node)
		return
	}
	w.soon[node] = true
	w.mu.Unlock()
	time.AfterFunc(wait, func() {
		w.mu.Lock()
		delete(w.soon, node)
		w.mu.Unlock()
		h.slackNow(node)
	})
}

// setLive records whether a node's live connection is up and reports whether that changed.
func (w *slackWatch) setLive(node string, on bool) bool {
	w.mu.Lock()
	defer w.mu.Unlock()
	was := w.live[node]
	w.live[node] = on
	return was != on
}

// due says whether the steady ticker polls a node now: always without a live connection,
// every slackLiveEvery with one.
func (w *slackWatch) due(node string) bool {
	w.mu.Lock()
	defer w.mu.Unlock()
	return !w.live[node] || time.Since(w.polled[node]) >= slackLiveEvery
}

func (w *slackWatch) liveNodes() []string {
	w.mu.Lock()
	defer w.mu.Unlock()
	nodes := []string{}
	for node, on := range w.live {
		if on {
			nodes = append(nodes, node)
		}
	}
	return nodes
}

func (w *slackWatch) isGroupDM(node, channel string) bool {
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.seen[node][channel].Kind == "mpim"
}

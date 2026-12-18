package hub

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"regexp"
	"time"

	"github.com/example/switchboard/internal/proto"
)

// Threads watched from Mordecai ("Notify me" on a thread): each reply from someone else becomes a
// notification with who said what, reported by the live connection (slack_live.go). Slack's own
// thread following only says that followed threads have replies. Notes from a watched thread stay
// until read here, since Slack doesn't count the thread as unread.
const slackWatchKeep = 30 * 24 * time.Hour

var (
	watchChannel = regexp.MustCompile(`^[CDG][A-Z0-9]{1,20}$`)
	watchTS      = regexp.MustCompile(`^\d{9,11}\.\d{1,6}$`)
)

func (h *Hub) threadWatched(node, channel, thread string) bool {
	var one int
	return h.db.QueryRow(
		"SELECT 1 FROM slack_thread_watch WHERE node_id=? AND channel=? AND thread_ts=?",
		node,
		channel,
		thread,
	).
		Scan(&one) ==
		nil
}

// slackThreadNote notifies one reply in a watched thread.
func (h *Hub) slackThreadNote(node, channel, thread, ts string) {
	defer recoverJob("slackThreadNote")
	ctx, cancel := context.WithTimeout(h.knowledgeJobs.ctx, 30*time.Second)
	defer cancel()
	raw, err := h.call(
		ctx,
		node,
		proto.Message{
			Type:   "rpc",
			Method: "slack.thread",
			Params: proto.Raw(map[string]string{"channel": channel, "ts": thread}),
		},
	)
	if err != nil {
		return
	}
	var r struct {
		Messages []struct {
			TS, Text  string
			UserName  string `json:"user_name"`
			UserImage string `json:"user_image"`
		} `json:"messages"`
	}
	json.Unmarshal(raw, &r)
	for _, m := range r.Messages {
		if m.TS != ts {
			continue
		}
		note := map[string]any{
			"kind":       "thread",
			"channel":    channel,
			"ts":         ts,
			"thread_ts":  thread,
			"in_thread":  true,
			"watched":    true,
			"user_name":  m.UserName,
			"user_image": m.UserImage,
			"text":       clipNote(m.Text),
		}
		h.nameSlackChannel(ctx, node, note)
		prefs, _ := h.slack.prefsOf(node)
		h.addSlackNote(node, quietNote(note, prefs))
		return
	}
}

type threadWatch struct {
	NodeID   string `json:"node_id"`
	Channel  string `json:"channel"`
	ThreadTS string `json:"thread_ts"`
}

func (h *Hub) slackThreadsAPI(w http.ResponseWriter, r *http.Request) bool {
	if r.URL.Path != "/api/slack/watch" {
		return false
	}
	switch r.Method {
	case http.MethodGet:
		h.db.Exec(
			"DELETE FROM slack_thread_watch WHERE created_at < ?",
			time.Now().Add(-slackWatchKeep).Unix(),
		)
		rows, err := h.db.Query(
			"SELECT node_id,channel,thread_ts FROM slack_thread_watch WHERE node_id=?",
			r.URL.Query().Get("node"),
		)
		if err != nil {
			fail(w, 500, err)
			return true
		}
		defer rows.Close()
		out := []threadWatch{}
		for rows.Next() {
			var t threadWatch
			if rows.Scan(&t.NodeID, &t.Channel, &t.ThreadTS) == nil {
				out = append(out, t)
			}
		}
		respond(w, 200, out)
	case http.MethodPost:
		var body struct {
			threadWatch
			On bool `json:"on"`
		}
		if err := decode(w, r, &body); err != nil {
			fail(w, 400, err)
			return true
		}
		if body.NodeID == "" || !watchChannel.MatchString(body.Channel) ||
			!watchTS.MatchString(body.ThreadTS) {
			fail(w, 400, errors.New("node_id, channel and thread_ts are required"))
			return true
		}
		var err error
		if body.On {
			_, err = h.db.Exec(
				`INSERT INTO slack_thread_watch(node_id,channel,thread_ts)
				VALUES(?,?,?)
				ON CONFLICT DO UPDATE SET created_at=unixepoch()`,
				body.NodeID,
				body.Channel,
				body.ThreadTS,
			)
		} else {
			_, err = h.db.Exec(
				"DELETE FROM slack_thread_watch WHERE node_id=? AND channel=? AND thread_ts=?",
				body.NodeID,
				body.Channel,
				body.ThreadTS,
			)
		}
		if err != nil {
			fail(w, 500, err)
			return true
		}
		respond(w, 200, map[string]bool{"on": body.On})
	default:
		return false
	}
	return true
}

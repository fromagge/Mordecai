package hub

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/example/switchboard/internal/proto"
)

// Slack notifications are kept (the newest slackNotesKept per machine) so they
// are waiting when Mordecai is opened again, and read state is shared by every
// browser. Marking one read also marks its conversation read in Slack; reading
// a conversation in Slack itself clears its notifications here.
const slackNotesKept = 200

type SlackNote struct {
	ID        int64           `json:"id"`
	NodeID    string          `json:"node_id"`
	Kind      string          `json:"kind"`
	Channel   string          `json:"channel"`
	TS        string          `json:"ts"`
	Note      json.RawMessage `json:"note"`
	Read      bool            `json:"read"`
	CreatedAt string          `json:"created_at"`
}

func (h *Hub) addSlackNote(node string, note map[string]any) {
	channel, _ := note["channel"].(string)
	ts, _ := note["ts"].(string)
	kind, _ := note["kind"].(string)
	h.mu.Lock()
	defer h.mu.Unlock()
	var dup int
	if ts != "" &&
		h.db.QueryRow(
			"SELECT 1 FROM slack_notes WHERE node_id=? AND channel=? AND ts=?",
			node,
			channel,
			ts,
		).
			Scan(&dup) ==
			nil {
		return // already noted another way (a keyword that was also a mention)
	}
	res, err := h.db.Exec(
		"INSERT INTO slack_notes(node_id,kind,channel,ts,note) VALUES(?,?,?,?,?)",
		node,
		kind,
		channel,
		ts,
		string(proto.Raw(note)),
	)
	if err != nil {
		slog.Error("save slack note", "error", err)
		return
	}
	id, _ := res.LastInsertId()
	h.db.Exec(
		`DELETE
			FROM slack_notes
			WHERE node_id=?
				AND id <= (
					SELECT id FROM slack_notes WHERE node_id=? ORDER BY id DESC LIMIT 1 OFFSET ?
				)`,
		node,
		node,
		slackNotesKept,
	)
	n := SlackNote{
		ID:        id,
		NodeID:    node,
		Kind:      kind,
		Channel:   channel,
		TS:        ts,
		Note:      proto.Raw(note),
		CreatedAt: time.Now().UTC().Format(time.RFC3339),
	}
	if !h.closed {
		h.broadcast(proto.Message{Type: "slack.notify", NodeID: node, Event: proto.Raw(n)})
		if !h.anyPageVisibleLocked() {
			go h.pushSlackNote(node, n, note)
		}
	}
}

func (h *Hub) slackNotes() ([]SlackNote, error) {
	rows, err := h.db.Query(
		`SELECT id,node_id,kind,channel,ts,note,read,created_at
			FROM slack_notes
			ORDER BY id DESC
			LIMIT 100`,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []SlackNote{}
	for rows.Next() {
		var n SlackNote
		var note string
		if err := rows.Scan(
			&n.ID,
			&n.NodeID,
			&n.Kind,
			&n.Channel,
			&n.TS,
			&note,
			&n.Read,
			&n.CreatedAt,
		); err != nil {
			return nil, err
		}
		n.Note = json.RawMessage(note)
		out = append(out, n)
	}
	return out, rows.Err()
}

// markSlackNotesRead marks notes read here and broadcasts it. With inSlack, it
// also marks their conversations read in Slack (up to the newest noted message).
func (h *Hub) markSlackNotesRead(
	ctx context.Context,
	where string,
	args []any,
	inSlack bool,
) (int, error) {
	rows, err := h.db.Query(
		"SELECT id,node_id,channel,ts,COALESCE(json_extract(note,'$.thread_ts'),'') "+
			"FROM slack_notes WHERE read=0 AND "+where,
		args...)
	if err != nil {
		return 0, err
	}
	ids := []int64{}
	type conv struct{ node, channel, thread string } // a thread is read on its own
	latest := map[conv]string{}
	for rows.Next() {
		var id int64
		var node, channel, ts, thread string
		if rows.Scan(&id, &node, &channel, &ts, &thread) == nil {
			ids = append(ids, id)
			if k := (conv{node, channel, thread}); channel != "" && ts > latest[k] {
				latest[k] = ts
			}
		}
	}
	rows.Close()
	if len(ids) == 0 {
		return 0, nil
	}
	h.mu.Lock()
	args = make([]any, len(ids))
	for i, id := range ids {
		args[i] = id
	}
	if _, err := h.db.Exec(
		"UPDATE slack_notes SET read=1 WHERE id IN (?"+strings.Repeat(",?", len(ids)-1)+")",
		args...,
	); err != nil {
		h.mu.Unlock()
		return 0, err
	}
	if !h.closed {
		h.broadcast(proto.Message{Type: "slack.read", Event: proto.Raw(map[string]any{"ids": ids})})
	}
	h.mu.Unlock()
	if inSlack {
		for k, ts := range latest {
			params := map[string]string{"channel": k.channel, "ts": ts}
			if k.thread != "" {
				params["thread_ts"] = k.thread
			}
			if _, err := h.call(
				ctx,
				k.node,
				proto.Message{Type: "rpc", Method: "slack.mark", Params: proto.Raw(params)},
			); err != nil {
				return len(ids), err
			}
			h.invalidateCache(k.node, cacheInvalidates["slack.mark"]...)
		}
	}
	return len(ids), nil
}

func (h *Hub) slackNotesAPI(w http.ResponseWriter, r *http.Request) bool {
	switch {
	case r.URL.Path == "/api/slack/notes" && r.Method == http.MethodGet:
		notes, err := h.slackNotes()
		if err != nil {
			fail(w, 500, err)
		} else {
			respond(w, 200, notes)
		}
	case r.URL.Path == "/api/slack/notes/read" && r.Method == http.MethodPost:
		var body struct {
			IDs    []int64 `json:"ids"`
			NodeID string  `json:"node_id"`
			All    bool    `json:"all"`
		}
		if err := decode(w, r, &body); err != nil {
			fail(w, 400, err)
			return true
		}
		where, args := "", []any{}
		switch {
		case len(body.IDs) > 0 && len(body.IDs) <= 200:
			where = "id IN (?" + strings.Repeat(",?", len(body.IDs)-1) + ")"
			for _, id := range body.IDs {
				args = append(args, id)
			}
		case body.All && body.NodeID != "":
			where, args = "node_id=?", []any{body.NodeID}
		case body.All:
			where = "1=1"
		default:
			fail(w, 400, errors.New("ids (up to 200) or all is required"))
			return true
		}
		ctx, cancel := context.WithTimeout(r.Context(), 30*time.Second)
		defer cancel()
		n, err := h.markSlackNotesRead(ctx, where, args, true)
		if n == 0 && err != nil {
			fail(w, 500, err)
			return true
		}
		out := map[string]any{"read": n}
		if err != nil {
			// Read here either way; Slack itself catches up when its machine is back.
			out["slack_error"] = err.Error()
		}
		respond(w, 200, out)
	default:
		return false
	}
	return true
}

package hub

import (
	"bytes"
	"database/sql"
	"encoding/json"
	"log/slog"
	"time"

	"github.com/example/switchboard/internal/proto"
)

const metadataInterval = 250 * time.Millisecond

type metadataKey struct {
	terminal bool
	id       string
}

type metadataPush struct {
	timer *time.Timer
	sent  time.Time
}

func (h *Hub) metadataRow(key metadataKey) (json.RawMessage, error) {
	if !key.terminal {
		var pending bool
		if h.db.QueryRow("SELECT delete_pending FROM sessions WHERE id=?", key.id).
			Scan(&pending) ==
			nil &&
			pending {
			return nil, sql.ErrNoRows
		}
		s, err := h.session(key.id)
		if err != nil {
			return nil, err
		}
		return json.Marshal(s)
	}
	var t Terminal
	err := h.db.QueryRow(
		"SELECT id,project_id,node_id,cwd,title,status,created_at FROM terminals WHERE id=?",
		key.id,
	).
		Scan(&t.ID, &t.ProjectID, &t.NodeID, &t.Cwd, &t.Title, &t.Status, &t.CreatedAt)
	if err != nil {
		return nil, err
	}
	return json.Marshal(t)
}

func (h *Hub) trackMetadata(key metadataKey) func() {
	before, err := h.metadataRow(key)
	if err != nil && err != sql.ErrNoRows {
		slog.Error("read metadata before change", "id", key.id, "error", err)
	}
	return func() {
		after, err := h.metadataRow(key)
		if err == sql.ErrNoRows {
			return
		}
		if err != nil {
			slog.Error("read metadata after change", "id", key.id, "error", err)
			return
		}
		if !bytes.Equal(before, after) {
			h.scheduleMetadata(key)
		}
	}
}

func (h *Hub) execMetadata(terminal bool, id, query string, args ...any) (sql.Result, error) {
	h.mu.Lock()
	defer h.mu.Unlock()
	defer h.trackMetadata(metadataKey{terminal, id})()
	return h.db.Exec(query, args...)
}

func (h *Hub) scheduleMetadata(key metadataKey) {
	if h.closed {
		return
	}
	if h.metadata == nil {
		h.metadata = make(map[metadataKey]*metadataPush)
	}
	push := h.metadata[key]
	if push == nil {
		push = &metadataPush{}
		h.metadata[key] = push
	}
	if push.timer != nil {
		return
	}
	delay := metadataInterval
	if !push.sent.IsZero() {
		delay = max(0, time.Until(push.sent.Add(metadataInterval)))
	}
	push.timer = time.AfterFunc(delay, func() {
		h.mu.Lock()
		defer h.mu.Unlock()
		push.timer = nil
		if h.closed {
			return
		}
		row, err := h.metadataRow(key)
		if err == sql.ErrNoRows {
			delete(h.metadata, key)
			return
		}
		if err != nil {
			slog.Error("read metadata for push", "id", key.id, "error", err)
			return
		}
		m := proto.Message{Type: "session.updated", Session: row}
		if key.terminal {
			m = proto.Message{Type: "terminal.updated", Terminal: row}
		}
		h.broadcast(m)
		push.sent = time.Now()
	})
}

func (h *Hub) trackNodeMetadata(nodeID string) (func(), error) {
	rows, err := h.db.Query(
		"SELECT id,0 FROM sessions WHERE node_id=? UNION ALL SELECT id,1 FROM terminals WHERE node_id=?",
		nodeID,
		nodeID,
	)
	if err != nil {
		return nil, err
	}
	var keys []metadataKey
	for rows.Next() {
		var key metadataKey
		if err = rows.Scan(&key.id, &key.terminal); err != nil {
			rows.Close()
			return nil, err
		}
		keys = append(keys, key)
	}
	err = rows.Err()
	rows.Close()
	if err != nil {
		return nil, err
	}
	var checks []func()
	for _, key := range keys {
		checks = append(checks, h.trackMetadata(key))
	}
	return func() {
		for _, check := range checks {
			check()
		}
	}, nil
}

package hub

import (
	"context"
	"encoding/json"
	"log/slog"
	"time"

	"github.com/example/switchboard/internal/proto"
)

const importSweepEvery = 10 * time.Minute

// sweepMissingImports deletes imported chats whose source transcript file is
// gone from the node. It is a normal delete: the chat stays restorable for a
// week and its memories stay. Chats resumed in the hub, running chats and chats
// with continuations are left alone.
func (h *Hub) sweepMissingImports() {
	defer recoverJob("sweepMissingImports")
	if !h.importSweepMu.TryLock() {
		return
	}
	defer h.importSweepMu.Unlock()
	if time.Since(h.importSweptAt) < importSweepEvery {
		return
	}
	h.importSweptAt = time.Now()
	rows, err := h.records(
		`SELECT s.id,s.node_id,s.agent,s.import_path FROM sessions s
		WHERE s.source='imported' AND s.hub_started=0 AND s.import_path<>''
		AND s.delete_pending=0 AND s.status NOT IN ('running','idle','starting')
		AND NOT EXISTS(SELECT 1 FROM sessions k WHERE k.parent_id=s.id AND k.id<>s.id)`,
	)
	if err != nil {
		slog.Error("sweep missing imports", "error", err)
		return
	}
	type key struct{ node, agent string }
	byKey := map[key]map[string][]string{} // path -> session ids
	for _, r := range rows {
		k := key{r["node_id"].(string), r["agent"].(string)}
		if byKey[k] == nil {
			byKey[k] = map[string][]string{}
		}
		path := r["import_path"].(string)
		byKey[k][path] = append(byKey[k][path], r["id"].(string))
	}
	for k, paths := range byKey {
		h.mu.Lock()
		online := h.nodes[k.node] != nil
		h.mu.Unlock()
		if !online {
			continue
		}
		list := make([]string, 0, len(paths))
		for p := range paths {
			list = append(list, p)
		}
		ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
		raw, err := h.call(ctx, k.node, proto.Message{
			Type:   "rpc",
			Method: "history.missing",
			Params: proto.Raw(map[string]any{"agent": k.agent, "paths": list}),
		})
		cancel()
		if err != nil {
			continue // older node without the RPC, or the profile is gone
		}
		var out struct {
			Missing []string `json:"missing"`
		}
		if json.Unmarshal(raw, &out) != nil {
			continue
		}
		for _, p := range out.Missing {
			for _, id := range paths[p] {
				ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
				if err := h.deleteSession(ctx, id, false); err != nil {
					slog.Error("drop chat with missing transcript", "session", id, "error", err)
				} else {
					slog.Info("dropped chat with missing transcript", "session", id, "path", p)
				}
				cancel()
			}
		}
	}
}

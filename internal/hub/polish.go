package hub

import (
	"encoding/json"
	"fmt"
	"hash/fnv"
	"time"

	"github.com/example/switchboard/internal/proto"
)

var workstreamColors = []string{
	"#a277ff",
	"#61ffca",
	"#82e2ff",
	"#ffca85",
	"#f694ff",
	"#ff7a90",
	"#9ece6a",
	"#7aa2f7",
	"#e0af68",
	"#4fd6be",
}

func transcriptTime(value, fallback string) string {
	if t, err := time.Parse(time.RFC3339Nano, value); err == nil {
		return t.UTC().Format(time.RFC3339)
	}
	return fallback
}
func (h *Hub) workstreamColor(project, name string) string {
	ws, _ := h.workstreams(project)
	used := map[string]bool{}
	for _, w := range ws {
		used[w.Color] = true
	}
	hash := fnv.New32a()
	hash.Write([]byte(name))
	start := int(hash.Sum32() % uint32(len(workstreamColors)))
	for i := range workstreamColors {
		c := workstreamColors[(start+i)%len(workstreamColors)]
		if !used[c] {
			return c
		}
	}
	return workstreamColors[start]
}
func (h *Hub) mergeWorkstreamRows(source, target string) (string, error) {
	if source == target || source == "" || target == "" {
		return "", fmt.Errorf("choose two different workstreams")
	}
	ws, err := h.workstreams("")
	if err != nil {
		return "", err
	}
	var from, into *Workstream
	for i := range ws {
		if ws[i].ID == source {
			from = &ws[i]
		}
		if ws[i].ID == target {
			into = &ws[i]
		}
	}
	if from == nil || into == nil {
		return "", fmt.Errorf("workstream not found")
	}
	if from.ProjectID != into.ProjectID {
		return "", fmt.Errorf("workstreams must belong to the same project")
	}
	tx, err := h.db.Begin()
	if err != nil {
		return "", err
	}
	defer tx.Rollback()
	aliases := unique(append(append(into.Aliases, from.Aliases...), from.Name, from.Slug))
	_, err = tx.Exec(
		"UPDATE workstreams SET aliases=?,match_paths=?,keywords=?,digest_input_hash='' WHERE id=?",
		string(proto.Raw(aliases)),
		string(proto.Raw(unique(append(into.MatchPaths, from.MatchPaths...)))),
		string(proto.Raw(unique(append(into.Keywords, from.Keywords...)))),
		target,
	)
	if err != nil {
		return "", err
	}
	for _, table := range []string{"sessions", "tickets", "board_notes"} {
		if _, err = tx.Exec(
			"UPDATE "+table+" SET workstream_id=? WHERE workstream_id=?",
			target,
			source,
		); err != nil {
			return "", err
		}
	}
	if err = mergeMemoryRows(tx, source, target); err != nil {
		return "", err
	}
	if _, err = tx.Exec("DELETE FROM workstreams WHERE id=?", source); err != nil {
		return "", err
	}
	return from.ProjectID, tx.Commit()
}
func (h *Hub) mergeWorkstreams(source, target string) error {
	h.mu.Lock()
	project, err := h.mergeWorkstreamRows(source, target)
	if err == nil {
		_, err = h.db.Exec("UPDATE workstreams SET manual=1 WHERE id=?", target)
		sessions, _ := h.sessionList(project, "")
		for _, s := range sessions {
			h.scheduleMetadata(metadataKey{id: s.ID})
		}
	}
	h.mu.Unlock()
	if err != nil {
		return err
	}
	h.memoryPush(project, false)
	h.memoryPush(project, true)
	h.deferDigest(project)
	return h.writeKnowledge(project)
}
func (h *Hub) cleanupEmptyWorkstreams() error {
	_, err := h.db.Exec(`DELETE FROM workstreams WHERE manual=0 AND had_chats=0
 AND NOT EXISTS(SELECT 1 FROM sessions WHERE workstream_id=workstreams.id)
 AND NOT EXISTS(SELECT 1 FROM tickets WHERE workstream_id=workstreams.id)
 AND NOT EXISTS(SELECT 1 FROM board_notes WHERE workstream_id=workstreams.id)
 AND NOT EXISTS(SELECT 1 FROM memories WHERE workstream_id=workstreams.id)
 AND NOT EXISTS(SELECT 1 FROM roles r,json_each(r.workstream_ids) j WHERE j.value=workstreams.id)`)
	return err
}
func (h *Hub) polishWorkstreams() error {
	var done int
	if err := h.db.QueryRow(
		"SELECT count(*) FROM schema_migrations WHERE name='v2_workstream_dedupe'",
	).Scan(&done); err != nil {
		return err
	}
	if done == 0 {
		ws, err := h.workstreams("")
		if err != nil {
			return err
		}
		for i, target := range ws {
			var manual bool
			if err = h.db.QueryRow(
				"SELECT manual FROM workstreams WHERE id=?",
				target.ID,
			).Scan(&manual); err != nil {
				continue
			}
			if manual {
				continue
			}
			for _, source := range ws[i+1:] {
				if source.ProjectID != target.ProjectID ||
					!sameWorkstream(source.Name, target.Name) {
					continue
				}
				if err = h.db.QueryRow(
					"SELECT manual FROM workstreams WHERE id=?",
					source.ID,
				).Scan(&manual); err != nil ||
					manual {
					continue
				}
				if _, err = h.mergeWorkstreamRows(source.ID, target.ID); err != nil {
					return err
				}
			}
		}
		if _, err = h.db.Exec(
			"INSERT INTO schema_migrations(name) VALUES('v2_workstream_dedupe')",
		); err != nil {
			return err
		}
	}
	if err := h.cleanupEmptyWorkstreams(); err != nil {
		return err
	}
	ws, err := h.workstreams("")
	if err != nil {
		return err
	}
	for _, w := range ws {
		if w.Color == "" {
			if _, err = h.db.Exec(
				"UPDATE workstreams SET color=? WHERE id=?",
				h.workstreamColor(w.ProjectID, w.Name),
				w.ID,
			); err != nil {
				return err
			}
		}
	}
	projects, err := h.projects()
	if err != nil {
		return err
	}
	for _, p := range projects {
		if err = h.writeKnowledge(p.ID); err != nil {
			return err
		}
	}
	return nil
}

func warnSwitchboardInit(raw json.RawMessage) json.RawMessage {
	var event map[string]any
	if json.Unmarshal(raw, &event) != nil || event["type"] != "system" ||
		event["subtype"] != "init" {
		return raw
	}
	servers, listed := event["mcp_servers"].([]any)
	if !listed {
		return raw
	}
	for _, value := range servers {
		server, ok := value.(map[string]any)
		if !ok || server["name"] != "switchboard" || server["status"] == "connected" {
			continue
		}
		event["warning"] = map[string]any{
			"type": "stderr",
			"text": fmt.Sprintf(
				"Warning: switchboard MCP server is %v. "+
					"Cross-tab context tools are unavailable; "+
					"check the node logs and restart this chat.",
				server["status"],
			),
		}
		return proto.Raw(event)
	}
	return raw
}

package hub

import (
	"context"
	"encoding/json"
	"fmt"
	"time"
)

// maxDeleteChats caps one delete_chats call (one confirmation card).
const maxDeleteChats = 50

// deleteChatsTarget is one chat as the confirmation card shows it.
type deleteChatsTarget struct {
	ID       string `json:"id"`
	Title    string `json:"title"`
	Status   string `json:"status"`
	Children int    `json:"children,omitempty"`
}

// deleteChatsCall serves delete_chats for a chat's agent. The node asks the user
// on a card with the "preview" first and only then sends "confirmed"; nothing
// else reaches "confirmed" (the node refuses it from the chat's socket).
func (h *Hub) deleteChatsCall(s Session, method string, raw json.RawMessage) (any, error) {
	var p struct {
		IDs []string `json:"ids"`
	}
	if err := json.Unmarshal(raw, &p); err != nil {
		return nil, fmt.Errorf("invalid arguments")
	}
	targets, err := h.deleteChatsTargets(s, p.IDs)
	if err != nil {
		return nil, err
	}
	if method == "delete_chats_preview" {
		return map[string]any{"chats": targets}, nil
	}
	ctx, cancel := context.WithTimeout(context.Background(), 40*time.Second)
	defer cancel()
	deleted := []string{}
	failed := []map[string]string{}
	for _, t := range targets {
		if err := h.deleteSession(ctx, t.ID, false); err != nil {
			failed = append(failed, map[string]string{"id": t.ID, "error": err.Error()})
			continue
		}
		deleted = append(deleted, t.ID)
		h.logActivity(agentActor(s), "delete", "chat", t.ID, t.Title,
			map[string]string{"why": "delete_chats, confirmed by user"})
	}
	return map[string]any{"deleted": deleted, "failed": failed}, nil
}

// deleteChatsTargets checks every id: a live chat in the caller's project that
// is neither the caller nor one of its ancestors (deleting those takes the
// caller down with them).
func (h *Hub) deleteChatsTargets(s Session, ids []string) ([]deleteChatsTarget, error) {
	ids = unique(ids)
	if len(ids) == 0 {
		return nil, fmt.Errorf("ids is empty")
	}
	if len(ids) > maxDeleteChats {
		return nil, fmt.Errorf("at most %d chats per call", maxDeleteChats)
	}
	ancestors := map[string]bool{s.ID: true}
	for cur := s; cur.ParentID != "" && cur.ParentID != cur.ID && !ancestors[cur.ParentID]; {
		ancestors[cur.ParentID] = true
		parent, err := h.session(cur.ParentID)
		if err != nil {
			break
		}
		cur = parent
	}
	targets := []deleteChatsTarget{}
	for _, id := range ids {
		if ancestors[id] {
			return nil, fmt.Errorf("chat %s is this chat or one it was started from", id)
		}
		t, err := h.session(id)
		if err != nil || t.ProjectID != s.ProjectID {
			return nil, fmt.Errorf("chat %s not found in this project", id)
		}
		var pending bool
		h.db.QueryRow("SELECT delete_pending FROM sessions WHERE id=?", id).Scan(&pending)
		if pending {
			return nil, fmt.Errorf("chat %s is already being deleted", id)
		}
		var kids int
		h.db.QueryRow(
			"SELECT COUNT(*) FROM sessions WHERE parent_id=? AND id<>? AND delete_pending=0",
			id,
			id,
		).Scan(&kids)
		targets = append(
			targets,
			deleteChatsTarget{ID: t.ID, Title: t.Title, Status: t.Status, Children: kids},
		)
	}
	return targets, nil
}

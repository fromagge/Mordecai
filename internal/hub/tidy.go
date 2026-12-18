package hub

import (
	"context"
	"encoding/json"
	"log/slog"
	"time"

	"github.com/example/switchboard/internal/proto"
)

func (h *Hub) tidyEmpty() {
	rows, err := h.records(
		`SELECT id FROM sessions s
		WHERE delete_pending=0
		AND status IN ('sleeping','exited','error')
		AND task_state<>'queued'
		AND updated_at<=?
		AND NOT EXISTS(
		SELECT 1 FROM session_events e
		WHERE e.session_id=s.id AND e.type IN ('user','assistant','text','result'))`,
		time.Now().Add(-10*time.Minute).UTC().Format(time.RFC3339),
	)
	if err != nil {
		return
	}
	for _, r := range rows {
		if s, e := h.session(r["id"].(string)); e == nil {
			if e = h.finalizeDelete(s); e != nil {
				slog.Error("delete empty chat", "id", s.ID, "error", e)
			} else {
				h.logActivity(systemActor("tidy"), "delete", "chat", s.ID, s.Title,
					map[string]string{"why": "empty chat"})
			}
		}
	}
}

func (h *Hub) needsFinalAnalysis(s Session) bool {
	h.mu.Lock()
	online := h.nodes[s.NodeID] != nil
	h.mu.Unlock()
	if !online {
		return false
	}
	var uncovered bool
	err := h.db.QueryRow(
		`SELECT EXISTS(SELECT 1 FROM session_events e
		WHERE e.session_id=?
		AND e.type IN ('user','assistant','text')
		AND e.seq>COALESCE(
		(SELECT analyzed_seq FROM session_analysis WHERE session_id=? AND status='done'),
		-1))`,
		s.ID,
		s.ID,
	).Scan(&uncovered)
	return err == nil && uncovered
}

func (h *Hub) finishPendingDelete(id string) bool {
	var pending bool
	if h.db.QueryRow("SELECT delete_pending FROM sessions WHERE id=?", id).Scan(&pending) != nil ||
		!pending {
		return false
	}
	s, err := h.session(id)
	if err == nil {
		err = h.finalizeDelete(s)
	}
	if err != nil {
		slog.Error("finish delete", "id", id, "error", err)
	} else {
		h.logActivity(systemActor("sweep"), "delete", "chat", s.ID, s.Title,
			map[string]string{"why": "analysis done"})
	}
	return true
}

func (h *Hub) sweepPendingDeletes() {
	rows, err := h.records(
		`SELECT s.id FROM sessions s LEFT JOIN session_analysis a ON a.session_id=s.id
 WHERE s.delete_pending=1 AND COALESCE(a.status,'done') IN ('done','error')`,
	)
	if err != nil {
		return
	}
	k := &h.knowledgeJobs
	for _, r := range rows {
		id := r["id"].(string)
		k.mu.Lock()
		busy := k.analyses[id] != ""
		k.mu.Unlock()
		if !busy {
			h.finishPendingDelete(id)
		}
	}
}

func (h *Hub) drainNodeCleanup() {
	defer recoverJob("drainNodeCleanup")
	h.cleanupMu.Lock()
	defer h.cleanupMu.Unlock()
	h.db.Exec(
		"DELETE FROM node_cleanup WHERE created_at<?",
		time.Now().Add(-30*24*time.Hour).UTC().Format(time.RFC3339),
	)
	rows, err := h.records(
		`SELECT id,node_id,method,params,attempts FROM node_cleanup
		WHERE next_try<=?
		ORDER BY id
		LIMIT 200`,
		now(),
	)
	if err != nil {
		return
	}
	for _, r := range rows {
		node := r["node_id"].(string)
		h.mu.Lock()
		online := h.nodes[node] != nil
		h.mu.Unlock()
		if !online {
			continue
		}
		ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
		_, err := h.call(
			ctx,
			node,
			proto.Message{
				Type:   "rpc",
				Method: r["method"].(string),
				Params: json.RawMessage(r["params"].(string)),
			},
		)
		cancel()
		if err == nil {
			h.db.Exec("DELETE FROM node_cleanup WHERE id=?", r["id"])
			continue
		}
		wait := time.Minute << min(r["attempts"].(int64), 9)
		if wait > 6*time.Hour {
			wait = 6 * time.Hour
		}
		h.db.Exec(
			"UPDATE node_cleanup SET attempts=attempts+1,error=?,next_try=? WHERE id=?",
			err.Error(),
			time.Now().Add(wait).UTC().Format(time.RFC3339),
			r["id"],
		)
	}
}

func (h *Hub) autoCleanupWorktrees() {
	defer recoverJob("autoCleanupWorktrees")
	h.cleanupMu.Lock()
	if h.lastWorktreeCleanup.IsZero() {
		h.lastWorktreeCleanup = time.Now()
	}
	due := time.Since(h.lastWorktreeCleanup) > 6*time.Hour
	if due {
		h.lastWorktreeCleanup = time.Now()
	}
	h.cleanupMu.Unlock()
	if !due {
		return
	}
	projects, err := h.projects()
	if err != nil {
		return
	}
	for _, p := range projects {
		var roots []string
		json.Unmarshal(p.ImportRoots, &roots)
		if len(roots) == 0 {
			continue
		}
		h.mu.Lock()
		online := h.nodes[p.NodeID] != nil
		h.mu.Unlock()
		if !online {
			continue
		}
		active, _ := h.records(
			`SELECT cwd FROM sessions
			WHERE project_id=?
			AND (status IN ('starting','running','idle') OR updated_at>?)`,
			p.ID,
			time.Now().Add(-24*time.Hour).UTC().Format(time.RFC3339),
		)
		exclude := []string{}
		for _, r := range active {
			exclude = append(exclude, r["cwd"].(string))
		}
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Minute)
		raw, err := h.call(
			ctx,
			p.NodeID,
			proto.Message{
				Type:   "rpc",
				Method: "git.worktree_cleanup",
				Params: proto.Raw(
					map[string]any{"roots": roots, "exclude": exclude, "min_idle_days": 7},
				),
			},
		)
		cancel()
		if err != nil {
			slog.Warn("worktree cleanup", "project", p.Name, "error", err)
			continue
		}
		var res struct {
			Removed []struct {
				Path, Branch string
			} `json:"removed"`
			Slimmed []struct {
				Path  string
				Freed int64
			} `json:"slimmed"`
		}
		if json.Unmarshal(raw, &res) == nil {
			for _, r := range res.Removed {
				slog.Info(
					"removed finished worktree",
					"project",
					p.Name,
					"path",
					r.Path,
					"branch",
					r.Branch,
				)
			}
			for _, r := range res.Slimmed {
				slog.Info(
					"removed dependencies from idle worktree",
					"project",
					p.Name,
					"path",
					r.Path,
					"freed_mb",
					r.Freed>>20,
				)
			}
		}
	}
}

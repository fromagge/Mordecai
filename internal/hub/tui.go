package hub

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"strings"

	"github.com/example/switchboard/internal/proto"
)

func (h *Hub) openTerminal(ctx context.Context, m proto.Message) (any, error) {
	var existing Terminal
	if m.TermID != "" {
		err := h.db.QueryRow(
			"SELECT id,project_id,node_id,cwd,title,status FROM terminals WHERE id=?",
			m.TermID,
		).
			Scan(
				&existing.ID,
				&existing.ProjectID,
				&existing.NodeID,
				&existing.Cwd,
				&existing.Title,
				&existing.Status,
			)
		if err != nil && err != sql.ErrNoRows {
			return nil, err
		}
		if err == nil {
			if existing.Status != "exited" {
				return nil, fmt.Errorf("terminal already open")
			}
			m.ProjectID, m.Cwd, m.Title = existing.ProjectID, existing.Cwd, existing.Title
			var session sql.NullString
			err = h.db.QueryRow("SELECT agent,session_id FROM terminal_profiles WHERE term_id=?", m.TermID).
				Scan(&m.Agent, &session)
			if err != nil && err != sql.ErrNoRows {
				return nil, err
			}
			m.ResumeSessionID = session.String
			m.Params = nil
		}
	}
	if len(m.Params) > 0 {
		var p struct {
			ProjectID string `json:"project_id"`
		}
		if err := json.Unmarshal(m.Params, &p); err != nil {
			return nil, err
		}
		m.ProjectID = p.ProjectID
	}
	var session Session
	var err error
	if m.ResumeSessionID != "" {
		session, err = h.session(m.ResumeSessionID)
		if err != nil {
			return nil, err
		}
		if session.CLISessionID == "" {
			return nil, fmt.Errorf("session has no CLI session ID")
		}
		if session.Status == "tui" {
			return nil, fmt.Errorf("session already running in TUI")
		}
		m.ProjectID = session.ProjectID
		m.Cwd = session.Cwd
		m.Agent = session.Agent
		m.Title = "TUI · " + session.Title
		var raw string
		if err = h.db.QueryRow(
			"SELECT agents FROM nodes WHERE id=?",
			session.NodeID,
		).Scan(&raw); err != nil {
			return nil, err
		}
		var agents []proto.Agent
		if err = json.Unmarshal([]byte(raw), &agents); err != nil {
			return nil, err
		}
		bin := ""
		for _, a := range agents {
			if a.Name == session.Agent {
				bin = a.Bin
				break
			}
		}
		if bin == "" {
			return nil, fmt.Errorf("node has not advertised the agent binary")
		}
		m.Cmd = []string{bin, "--resume", session.CLISessionID}
	}
	project, err := h.project(m.ProjectID)
	if err != nil {
		return nil, err
	}
	if m.NodeID != "" {
		project.NodeID = m.NodeID
	}
	if existing.ID != "" {
		project.NodeID = existing.NodeID
	}
	if session.ID != "" {
		project.NodeID = session.NodeID
	}
	if m.TermID == "" {
		m.TermID = newID()
	}
	if m.Cwd == "" {
		m.Cwd = project.DefaultCwd
	}
	if m.Title == "" {
		m.Title = "Terminal"
	}
	if existing.ID != "" {
		_, err = h.execMetadata(
			true,
			m.TermID,
			"UPDATE terminals SET status='open' WHERE id=?",
			m.TermID,
		)
	} else {
		_, err = h.execMetadata(
			true,
			m.TermID,
			`INSERT INTO terminals(id,project_id,node_id,cwd,title,status)
			VALUES(?,?,?,?,?,'open')`,
			m.TermID,
			project.ID,
			project.NodeID,
			m.Cwd,
			m.Title,
		)
	}
	if err != nil {
		return nil, err
	}
	reserved := false
	if session.ID != "" {
		_, err = h.db.Exec(
			`DELETE FROM terminal_profiles
			WHERE session_id=?
			AND term_id IN (SELECT id FROM terminals WHERE status='exited')`,
			session.ID,
		)
	}
	if err == nil {
		_, err = h.db.Exec(
			`INSERT INTO terminal_profiles(term_id,agent,session_id)
			VALUES(?,?,NULLIF(?,''))
			ON CONFLICT(term_id) DO UPDATE
			SET agent=excluded.agent,session_id=excluded.session_id`,
			m.TermID,
			m.Agent,
			session.ID,
		)
	}
	if err == nil && session.ID != "" {
		var res sql.Result
		res, err = h.execMetadata(
			false,
			session.ID,
			"UPDATE sessions SET status='tui',background_tasks=0 WHERE id=? AND status!='tui'",
			session.ID,
		)
		if err == nil {
			count, _ := res.RowsAffected()
			reserved = count == 1
			if !reserved {
				err = fmt.Errorf("session already running in TUI")
			}
		}
		if err == nil {
			var result json.RawMessage
			result, err = h.call(
				ctx,
				session.NodeID,
				proto.Message{Type: "session.stop", Reason: "tui", SessionID: session.ID},
			)
			if err == nil {
				var stopped struct {
					Seq int64 `json:"seq"`
				}
				if err = json.Unmarshal(result, &stopped); err == nil {
					// Kept on the session: the terminal row goes away once it exits.
					_, err = h.db.Exec(
						"UPDATE sessions SET tui_stop_seq=MAX(tui_stop_seq,?) WHERE id=?",
						stopped.Seq,
						session.ID,
					)
				}
			}
			if err != nil && strings.Contains(err.Error(), "process has exited") {
				err = nil
			}
		}
	}
	if err == nil {
		_, err = h.call(ctx, project.NodeID, m)
	}
	if err != nil {
		h.execMetadata(true, m.TermID, "UPDATE terminals SET status='exited' WHERE id=?", m.TermID)
		if reserved {
			h.execMetadata(
				false,
				session.ID,
				"UPDATE sessions SET status='sleeping',background_tasks=0 WHERE id=? AND status='tui'",
				session.ID,
			)
		}
	}
	return map[string]string{"term_id": m.TermID}, err
}

func (h *Hub) finishTUI(termID string) error {
	var session sql.NullString
	err := h.db.QueryRow("SELECT session_id FROM terminal_profiles WHERE term_id=?", termID).
		Scan(&session)
	if err == sql.ErrNoRows {
		return nil
	}
	if err != nil {
		return err
	}
	if !session.Valid {
		return nil
	}
	defer h.trackMetadata(metadataKey{id: session.String})()
	_, err = h.db.Exec(
		"UPDATE sessions SET status='sleeping',background_tasks=0 WHERE id=? AND status='tui'",
		session.String,
	)
	return err
}

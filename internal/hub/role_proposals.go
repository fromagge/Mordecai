package hub

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"strings"
)

type RoleMove struct {
	Text string `json:"text"`
	To   string `json:"to"`
}

type RoleProposal struct {
	ID             string     `json:"id"`
	ProjectID      string     `json:"project_id"`
	RoleID         string     `json:"role_id"`
	Name           string     `json:"name"`
	Description    string     `json:"description"`
	CurrentMD      string     `json:"current_md"`
	InstructionsMD string     `json:"instructions_md"`
	WorkstreamIDs  []string   `json:"workstream_ids"`
	Moved          []RoleMove `json:"moved"`
	CreatedAt      string     `json:"created_at"`
}

// proposeRole queues a generated rewrite of an existing role for the user to review; a newer
// proposal for the same role replaces the pending one.
func (h *Hub) proposeRole(r Role, moved []RoleMove) error {
	if moved == nil {
		moved = []RoleMove{}
	}
	key, args := "role_id=?", []any{r.ProjectID, r.ID}
	if r.ID == "" {
		key, args = "role_id='' AND lower(name)=lower(?)", []any{r.ProjectID, r.Name}
	}
	var id string
	h.db.QueryRow("SELECT id FROM role_proposals WHERE project_id=? AND "+key, args...).Scan(&id)
	if id == "" {
		id = newID()
	}
	_, err := h.db.Exec(
		`INSERT INTO role_proposals(
			id,project_id,role_id,name,description,instructions_md,workstream_ids,moved,created_at
		)
		VALUES(?,?,?,?,?,?,?,?,?)
		ON CONFLICT(id) DO UPDATE SET
			name=excluded.name,
			description=excluded.description,
			instructions_md=excluded.instructions_md,
			workstream_ids=excluded.workstream_ids,
			moved=excluded.moved,
			created_at=excluded.created_at`,
		id,
		r.ProjectID,
		r.ID,
		scrubMemory(r.Name),
		scrubMemory(r.Description),
		scrubMemory(r.InstructionsMD),
		scrubMemoryJSON(r.WorkstreamIDs),
		scrubMemoryJSON(moved),
		now(),
	)
	if err == nil {
		h.memoryPush(r.ProjectID, true)
	}
	return err
}

func (h *Hub) dropProposal(project, roleID, name string) {
	if roleID != "" {
		h.db.Exec("DELETE FROM role_proposals WHERE project_id=? AND role_id=?", project, roleID)
	} else {
		h.db.Exec(
			"DELETE FROM role_proposals WHERE project_id=? AND role_id='' AND lower(name)=lower(?)",
			project,
			name,
		)
	}
}

const proposalCols = "id,project_id,role_id,name,description,instructions_md,workstream_ids," +
	"moved,created_at"

func (h *Hub) roleProposal(id string) (RoleProposal, error) {
	rows, err := h.roleProposals("id=?", id)
	if err != nil {
		return RoleProposal{}, err
	}
	if len(rows) == 0 {
		return RoleProposal{}, sql.ErrNoRows
	}
	return rows[0], nil
}

func (h *Hub) roleProposals(where string, args ...any) ([]RoleProposal, error) {
	rows, err := h.db.Query(
		"SELECT "+proposalCols+" FROM role_proposals WHERE "+where+" ORDER BY created_at,id",
		args...,
	)
	if err != nil {
		return nil, err
	}
	out := []RoleProposal{}
	for rows.Next() {
		var p RoleProposal
		var ws, moved string
		if err = rows.Scan(
			&p.ID,
			&p.ProjectID,
			&p.RoleID,
			&p.Name,
			&p.Description,
			&p.InstructionsMD,
			&ws,
			&moved,
			&p.CreatedAt,
		); err != nil {
			rows.Close()
			return nil, err
		}
		json.Unmarshal([]byte(ws), &p.WorkstreamIDs)
		json.Unmarshal([]byte(moved), &p.Moved)
		out = append(out, p)
	}
	rows.Close()
	roles, err := h.roles(projectOf(out))
	if err != nil {
		return nil, err
	}
	for i := range out {
		if c := proposalTarget(roles, out[i]); c != nil {
			out[i].CurrentMD = c.InstructionsMD
		}
	}
	return out, nil
}

func projectOf(ps []RoleProposal) string {
	if len(ps) == 0 {
		return ""
	}
	return ps[0].ProjectID
}

func proposalTarget(roles []Role, p RoleProposal) *Role {
	for i, r := range roles {
		if (p.RoleID != "" && r.ID == p.RoleID) ||
			(p.RoleID == "" && strings.EqualFold(r.Name, p.Name)) {
			return &roles[i]
		}
	}
	return nil
}

// applyMoved files lines a rewrite took out of a role: personal ones become About-you entries,
// project ones become project memories.
func (h *Hub) applyMoved(project, roleID, youStatus string, moved []RoleMove) error {
	for _, m := range moved {
		text := strings.TrimSpace(m.Text)
		if text == "" {
			continue
		}
		var err error
		if m.To == "you" {
			_, _, err = h.youInsert(YouMemory{
				Kind:      "preference",
				Title:     chatMemoryTitle(text),
				BodyMD:    text,
				Status:    youStatus,
				Source:    "promoted",
				SourceIDs: []string{roleID},
			})
		} else {
			_, err = h.saveMemory(Memory{
				ProjectID:  project,
				Scope:      "project",
				Kind:       "fact",
				Title:      chatMemoryTitle(text),
				BodyMD:     text,
				Source:     "generated",
				Enabled:    true,
				Confidence: 0.8,
			}, false)
		}
		if err != nil {
			return err
		}
	}
	h.youPush()
	return nil
}

func (h *Hub) acceptProposal(id string) error {
	p, err := h.roleProposal(id)
	if err != nil {
		return err
	}
	r := Role{
		ProjectID:      p.ProjectID,
		Name:           p.Name,
		Description:    p.Description,
		InstructionsMD: p.InstructionsMD,
		WorkstreamIDs:  p.WorkstreamIDs,
		Source:         "generated",
		Enabled:        true,
	}
	roles, err := h.roles(p.ProjectID)
	if err != nil {
		return err
	}
	if old := proposalTarget(roles, p); old != nil {
		if old.Source == "user" {
			return fmt.Errorf("you edited this role since; skip this proposal or edit the role")
		}
		r.ID, r.Enabled, r.IsProjectDefault = old.ID, old.Enabled, old.IsProjectDefault
	}
	if r, err = h.saveRole(r, false); err != nil {
		return err
	}
	if err = h.applyMoved(p.ProjectID, r.ID, "active", p.Moved); err != nil {
		return err
	}
	_, err = h.db.Exec("DELETE FROM role_proposals WHERE id=?", id)
	return err
}

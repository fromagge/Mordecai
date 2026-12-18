package hub

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"

	"github.com/example/switchboard/internal/proto"
)

// A long chat costs more and gets less sharp. "Continue in a fresh chat" asks the chat to write
// a short handoff note, then the agent calls the handoff tool and a child chat starts from it.

const handoffAsk = "Hand this work over to a fresh chat (this one is getting long). " +
	"Write a short handoff note (under 40 lines) for an agent that has none of this " +
	"conversation: goal, current state, decisions made, what's done (point to files, commits, " +
	"branches, worktrees by path instead of pasting content), what's next as a checklist, " +
	"open questions, and which skills/tools to use. Don't paste secrets. " +
	"Then call the switchboard `handoff` tool with a short title and the note. Do nothing else."

const maxHandoffBytes = 64 << 10

// handoffAPI serves POST /api/sessions/<id>/handoff.
func (h *Hub) handoffAPI(w http.ResponseWriter, r *http.Request) bool {
	parts := strings.Split(strings.TrimPrefix(r.URL.Path, "/api/"), "/")
	if len(parts) != 3 || parts[0] != "sessions" || parts[2] != "handoff" ||
		r.Method != http.MethodPost {
		return false
	}
	s, err := h.session(parts[1])
	if err != nil {
		code := 400
		if err.Error() == "sql: no rows in result set" {
			code = 404
		}
		fail(w, code, err)
		return true
	}
	if s.Status == "running" || s.Status == "starting" {
		fail(w, http.StatusConflict, fmt.Errorf("this chat is busy; wait for its turn to finish"))
		return true
	}
	if _, err = h.command(
		r.Context(),
		proto.Message{Type: "session.input", SessionID: s.ID, Text: handoffAsk},
	); err != nil {
		fail(w, 400, err)
		return true
	}
	respond(w, 200, map[string]bool{"ok": true})
	return true
}

// handoffCall is the handoff tool: it starts a child chat carrying the note.
func (h *Hub) handoffCall(s Session, raw json.RawMessage) (any, error) {
	var p struct {
		Title   string `json:"title"`
		BriefMD string `json:"brief_md"`
	}
	if err := json.Unmarshal(raw, &p); err != nil {
		return nil, err
	}
	p.Title, p.BriefMD = strings.TrimSpace(p.Title), strings.TrimSpace(p.BriefMD)
	if p.BriefMD == "" {
		return nil, fmt.Errorf("brief_md is required")
	}
	if len(p.BriefMD) > maxHandoffBytes {
		return nil, fmt.Errorf("brief_md must be at most %d bytes; point to files instead", maxHandoffBytes)
	}
	if p.Title == "" {
		p.Title = "Continued: " + s.Title
	}
	var keys []string
	json.Unmarshal(s.TicketKeys, &keys)
	off := s.MemoryOff
	// A task chat that hands off passes its task on: the new chat is the task now.
	parentID, spawn, task := s.ID, "handoff", s.Spawn == "task" && s.ParentID != ""
	var deps []string
	if task {
		parentID, spawn = s.ParentID, "task"
		json.Unmarshal(s.DependsOn, &deps)
	}
	child, _, err := h.openChat(
		context.Background(),
		chatRequest{
			ProjectID:      s.ProjectID,
			Agent:          s.Agent,
			Cwd:            s.Cwd,
			Model:          s.Model,
			PermissionMode: s.PermissionMode,
			WorkstreamID:   s.WorkstreamID,
			TicketKeys:     keys,
			RoleID:         s.RoleID,
			MemoryOff:      s.MemoryOff,
			UseMemory:      boolPtr(!off),
			Title:          p.Title,
			ParentID:       parentID,
			Spawn:          spawn,
			DependsOn:      deps,
			NoRoute:        task,
			Prompt: "Continued from the chat \"" + s.Title + "\". Handoff note:\n\n" +
				p.BriefMD + "\n\nRead what you need from the files/commits it points to, " +
				"then continue." + taskCarry(task) + handoffReport(task),
		},
	)
	if err != nil {
		return nil, err
	}
	if task {
		h.planMu.Lock()
		h.execMetadata(
			false,
			s.ID,
			"UPDATE sessions SET task_state=? WHERE id=?",
			taskContinued,
			s.ID,
		)
		h.execMetadata(
			false,
			s.ParentID,
			`UPDATE sessions SET depends_on=REPLACE(depends_on,?,?)
			WHERE parent_id=? AND spawn='task'`,
			`"`+s.ID+`"`,
			`"`+child.ID+`"`,
			s.ParentID,
		)
		h.planMu.Unlock()
		return map[string]string{
			"chat_id": child.ID,
			"title":   child.Title,
			"next":    "The new chat carries this task and will report it. Stop here.",
		}, nil
	}
	return map[string]string{"chat_id": child.ID, "title": child.Title}, nil
}

func boolPtr(b bool) *bool { return &b }

func taskCarry(task bool) string {
	if !task {
		return ""
	}
	return "\n\nYou now carry a task of a split plan. When it is finished, or you are blocked, " +
		"call the switchboard `report` tool with status done or blocked and a short note " +
		"(under 20 lines), then stop. Do not merge or deploy."
}

// handoffReport asks a handoff child to end with a report; the hub also records one for the
// parent chat when the child finishes.
func handoffReport(task bool) string {
	if task {
		return ""
	}
	return "\n\nWhen the work is done, end your last reply with a 2-4 line report: what was done, " +
		"commit and deploy ids, and anything the user must do."
}

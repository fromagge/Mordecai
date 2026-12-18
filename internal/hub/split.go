package hub

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"strings"
	"time"

	"github.com/example/switchboard/internal/proto"
)

// A split plan: a planning chat breaks its work into task chats. Each task starts from a short
// brief instead of the planner's long conversation, runs in its own chat (at most
// maxTaskChats at once across the hub, because the machines are small), and reports back with
// a short note. The planner is woken once, when every task has reported or none can go on, and
// reads only the notes.

const (
	maxTaskChats  = 2
	maxSplitTasks = 8
	maxTaskReport = 8 << 10
	// A long chat is nudged to hand off or split from this context size, then every nudgeStep.
	nudgeTokens = 150_000
	nudgeStep   = 50_000
)

const (
	taskQueued    = "queued"
	taskWorking   = "working"
	taskDone      = "done"
	taskBlocked   = "blocked"
	taskContinued = "continued"
)

func taskStateFor(body chatRequest) string {
	if body.Spawn != "task" {
		return ""
	}
	if body.Queued {
		return taskQueued
	}
	return taskWorking
}

func nonNilStrings(v []string) []string {
	if v == nil {
		return []string{}
	}
	return v
}

type splitTask struct {
	Key     string   `json:"key"`
	Title   string   `json:"title"`
	BriefMD string   `json:"brief_md"`
	Model   string   `json:"model"`
	After   []string `json:"after"`
}

// orderTasks checks the tasks and returns them so every task comes after the ones it waits for.
func orderTasks(tasks []splitTask) ([]splitTask, error) {
	if len(tasks) < 2 {
		return nil, fmt.Errorf("a split needs at least 2 tasks; use handoff to continue in one chat")
	}
	if len(tasks) > maxSplitTasks {
		return nil, fmt.Errorf("at most %d tasks; group smaller steps together", maxSplitTasks)
	}
	byKey := map[string]splitTask{}
	for i, t := range tasks {
		t.Key, t.Title, t.BriefMD = strings.TrimSpace(t.Key), strings.TrimSpace(t.Title),
			strings.TrimSpace(t.BriefMD)
		if t.Key == "" {
			t.Key = fmt.Sprint(i + 1)
		}
		if t.Title == "" || t.BriefMD == "" {
			return nil, fmt.Errorf("task %q needs a title and brief_md", t.Key)
		}
		if len(t.BriefMD) > maxHandoffBytes {
			return nil, fmt.Errorf("task %q brief is too long; point to files instead", t.Key)
		}
		if _, dup := byKey[t.Key]; dup {
			return nil, fmt.Errorf("task key %q is used twice", t.Key)
		}
		tasks[i] = t
		byKey[t.Key] = t
	}
	for _, t := range tasks {
		for _, dep := range t.After {
			if _, ok := byKey[dep]; !ok {
				return nil, fmt.Errorf("task %q waits for unknown task %q", t.Key, dep)
			}
		}
	}
	var ordered []splitTask
	state := map[string]int{} // 1 visiting, 2 placed
	var visit func(string) error
	visit = func(key string) error {
		switch state[key] {
		case 1:
			return fmt.Errorf("tasks wait for each other in a loop (at %q)", key)
		case 2:
			return nil
		}
		state[key] = 1
		for _, dep := range byKey[key].After {
			if err := visit(dep); err != nil {
				return err
			}
		}
		state[key] = 2
		ordered = append(ordered, byKey[key])
		return nil
	}
	for _, t := range tasks {
		if err := visit(t.Key); err != nil {
			return nil, err
		}
	}
	return ordered, nil
}

func taskModel(agentModel, want string) string {
	switch strings.ToLower(strings.TrimSpace(want)) {
	case "opus", "sonnet", "haiku":
		return strings.ToLower(strings.TrimSpace(want))
	}
	return agentModel
}

func taskPrompt(planner Session, t splitTask) string {
	return "You are one task chat of a plan made in the chat \"" + planner.Title + "\". " +
		"Do only this task.\n\n## Task: " + t.Title + "\n\n" + t.BriefMD + "\n\n" +
		"## Rules\n" +
		"- Read only what you need from the files, commits and branches the brief points to.\n" +
		"- If you change code, work in your own git worktree and branch, commit there, " +
		"and do not merge or deploy.\n" +
		"- When the task is finished, or you are blocked, call the switchboard `report` tool " +
		"with status done or blocked and a short note (under 20 lines: what changed, " +
		"branch and commits, tests run, open issues). Then stop.\n" +
		"- If you need the user's decision, ask it and wait; report after."
}

// splitCall is the split tool: it creates the task chats and starts the first ones.
func (h *Hub) splitCall(s Session, raw json.RawMessage) (any, error) {
	var p struct {
		Tasks []splitTask `json:"tasks"`
	}
	if err := json.Unmarshal(raw, &p); err != nil {
		return nil, err
	}
	if s.Spawn == "task" {
		return nil, fmt.Errorf("a task chat cannot split again; report blocked and say why")
	}
	if s.PlanState == "running" {
		return nil, fmt.Errorf("this chat already has a split running; wait for its reports")
	}
	ordered, err := orderTasks(p.Tasks)
	if err != nil {
		return nil, err
	}
	var keys []string
	json.Unmarshal(s.TicketKeys, &keys)
	claude := h.agentKind(s.NodeID, s.Agent) == "claude"
	ids := map[string]string{}
	out := []map[string]string{}
	for _, t := range ordered {
		deps := []string{}
		for _, dep := range t.After {
			deps = append(deps, ids[dep])
		}
		model := s.Model
		if claude {
			model = taskModel(s.Model, t.Model)
		}
		child, _, err := h.openChat(
			context.Background(),
			chatRequest{
				ProjectID:      s.ProjectID,
				Agent:          s.Agent,
				Cwd:            s.Cwd,
				Model:          model,
				PermissionMode: s.PermissionMode,
				WorkstreamID:   s.WorkstreamID,
				TicketKeys:     keys,
				RoleID:         s.RoleID,
				MemoryOff:      s.MemoryOff,
				UseMemory:      boolPtr(!s.MemoryOff),
				Title:          t.Title,
				ParentID:       s.ID,
				Spawn:          "task",
				DependsOn:      deps,
				TaskBrief:      taskPrompt(s, t),
				Queued:         true,
				NoRoute:        true,
				Prompt:         t.Title,
			},
		)
		if err != nil {
			return nil, fmt.Errorf("task %q: %w", t.Key, err)
		}
		ids[t.Key] = child.ID
		out = append(out, map[string]string{"key": t.Key, "chat_id": child.ID, "title": t.Title})
	}
	if _, err := h.execMetadata(
		false,
		s.ID,
		"UPDATE sessions SET plan_state='running' WHERE id=?",
		s.ID,
	); err != nil {
		return nil, err
	}
	go h.runPlan(s.ID)
	return map[string]any{
		"tasks": out,
		"next": "The tasks run on their own, at most " + fmt.Sprint(maxTaskChats) +
			" at a time. Tell the user the plan is running and end your turn; you will get " +
			"every task's report in one message when they are done.",
	}, nil
}

// reportCall is the report tool: a task chat says it is done or blocked, with a short note.
func (h *Hub) reportCall(s Session, raw json.RawMessage) (any, error) {
	var p struct {
		Status string `json:"status"`
		Note   string `json:"note"`
	}
	if err := json.Unmarshal(raw, &p); err != nil {
		return nil, err
	}
	if s.Spawn != "task" || s.ParentID == "" {
		return nil, fmt.Errorf("report is only for task chats of a split plan")
	}
	p.Status, p.Note = strings.TrimSpace(p.Status), strings.TrimSpace(p.Note)
	if p.Status != taskDone && p.Status != taskBlocked {
		return nil, fmt.Errorf("status must be done or blocked")
	}
	if p.Note == "" {
		return nil, fmt.Errorf("note is required")
	}
	if len(p.Note) > maxTaskReport {
		return nil, fmt.Errorf("note must be at most %d bytes; keep it short", maxTaskReport)
	}
	if _, err := h.execMetadata(
		false,
		s.ID,
		"UPDATE sessions SET task_state=?,task_report=? WHERE id=?",
		p.Status,
		p.Note,
		s.ID,
	); err != nil {
		return nil, err
	}
	go h.runPlan(s.ParentID)
	return map[string]string{"ok": "Reported. Stop here; the planning chat has your note."}, nil
}

// planTurnEnded runs after any chat's turn: a task's turn may free a slot, and a planner that
// was busy when its tasks finished gets their reports now.
func (h *Hub) planTurnEnded(id string) {
	defer recoverJob("planTurnEnded")
	s, err := h.session(id)
	if err != nil {
		return
	}
	if s.Spawn == "task" && s.ParentID != "" {
		h.runPlan(s.ParentID)
	}
	if s.PlanState == "running" {
		h.runPlan(s.ID)
	}
}

// sweepPlans catches plans a missed event or a restart left waiting.
func (h *Hub) sweepPlans() {
	rows, err := h.records("SELECT id FROM sessions WHERE plan_state='running' AND delete_pending=0")
	if err != nil {
		return
	}
	for _, r := range rows {
		h.runPlan(r["id"].(string))
	}
}

func (h *Hub) planTasks(plannerID string) ([]Session, error) {
	rows, err := h.records(
		`SELECT id FROM sessions WHERE parent_id=? AND spawn='task' AND task_state<>?
		AND archived=0 AND delete_pending=0 ORDER BY created_at,rowid`,
		plannerID,
		taskContinued,
	)
	if err != nil {
		return nil, err
	}
	var out []Session
	for _, r := range rows {
		if t, err := h.session(r["id"].(string)); err == nil {
			out = append(out, t)
		}
	}
	return out, nil
}

// runPlan starts the tasks whose turn has come and wakes the planner when nothing is left to do.
func (h *Hub) runPlan(plannerID string) {
	defer recoverJob("runPlan")
	h.planMu.Lock()
	defer h.planMu.Unlock()
	planner, err := h.session(plannerID)
	if err != nil || planner.PlanState != "running" {
		return
	}
	tasks, err := h.planTasks(plannerID)
	if err != nil {
		return
	}
	state := map[string]string{}
	for _, t := range tasks {
		state[t.ID] = t.TaskState
	}
	var busy int
	h.db.QueryRow(
		"SELECT COUNT(*) FROM sessions WHERE spawn='task' AND task_state=? AND delete_pending=0",
		taskWorking,
	).Scan(&busy)
	waiting := false
	for _, t := range tasks {
		if t.TaskState != taskQueued {
			if t.TaskState == taskWorking {
				waiting = true
			}
			continue
		}
		var deps []string
		json.Unmarshal(t.DependsOn, &deps)
		ready, stuck := true, false
		for _, dep := range deps {
			switch state[dep] {
			case taskDone, "":
				// A removed task no longer holds anything up.
			case taskBlocked:
				stuck = true
			default:
				ready = false
			}
		}
		if stuck {
			continue
		}
		waiting = true
		if !ready || busy >= maxTaskChats {
			continue
		}
		if _, err := h.execMetadata(
			false,
			t.ID,
			"UPDATE sessions SET task_state=? WHERE id=? AND task_state=?",
			taskWorking,
			t.ID,
			taskQueued,
		); err != nil {
			continue
		}
		busy++
		state[t.ID] = taskWorking
		go func(t Session) {
			ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
			defer cancel()
			if _, err := h.command(
				ctx,
				proto.Message{Type: "session.input", SessionID: t.ID, Text: t.TaskBrief},
			); err != nil {
				slog.Warn("task did not start", "task", t.ID, "error", err)
				h.execMetadata(
					false,
					t.ID,
					"UPDATE sessions SET task_state=? WHERE id=? AND task_state=?",
					taskQueued,
					t.ID,
					taskWorking,
				)
			}
		}(t)
	}
	if waiting || planner.Status == "running" || planner.Status == "starting" {
		return
	}
	// Every task reported, or the rest wait on a blocked one: wake the planner once.
	if _, err := h.execMetadata(
		false,
		planner.ID,
		"UPDATE sessions SET plan_state='reported' WHERE id=? AND plan_state='running'",
		planner.ID,
	); err != nil {
		return
	}
	text := planReports(tasks, state)
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
		defer cancel()
		if _, err := h.command(
			ctx,
			proto.Message{Type: "session.input", SessionID: planner.ID, Text: text},
		); err != nil {
			slog.Warn("planner not woken", "chat", planner.ID, "error", err)
			h.execMetadata(
				false,
				planner.ID,
				"UPDATE sessions SET plan_state='running' WHERE id=?",
				planner.ID,
			)
		}
	}()
}

func planReports(tasks []Session, state map[string]string) string {
	var b strings.Builder
	done := 0
	for _, t := range tasks {
		if state[t.ID] == taskDone {
			done++
		}
	}
	fmt.Fprintf(&b, "[Switchboard] Your split plan finished: %d of %d tasks done.\n", done, len(tasks))
	for _, t := range tasks {
		st := state[t.ID]
		label := map[string]string{
			taskDone:    "done",
			taskBlocked: "blocked",
			taskQueued:  "not started (waits on a blocked task)",
		}[st]
		if label == "" {
			label = st
		}
		fmt.Fprintf(&b, "\n### %s (%s)\n", t.Title, label)
		if t.TaskReport != "" {
			b.WriteString(t.TaskReport + "\n")
		}
	}
	b.WriteString("\nNext: merge the task branches, run the full checks, and give the user " +
		"a short summary. If a task is blocked, say what it needs. " +
		"Do not deploy until the user says go.")
	return b.String()
}

// longChatNudge is put before a message to a long chat, once per nudgeStep of growth: it asks
// the agent to hand off or split instead of piling more work on a huge context.
func (h *Hub) longChatNudge(s Session) string {
	if s.ContextTokens < nudgeTokens || s.ContextTokens < s.NudgedTokens+nudgeStep {
		return ""
	}
	if _, err := h.execMetadata(
		false,
		s.ID,
		"UPDATE sessions SET nudged_tokens=? WHERE id=?",
		s.ContextTokens,
		s.ID,
	); err != nil {
		return ""
	}
	return fmt.Sprintf(
		"<switchboard-context>\nThis chat's context is %dk tokens; every turn re-reads all of it. "+
			"Unless what is left is one or two short steps: if the remaining work splits into "+
			"independent parts, plan them and call the `split` tool; otherwise call `handoff` "+
			"to continue in a fresh chat. Then stop.\n</switchboard-context>\n\n",
		s.ContextTokens/1000,
	)
}

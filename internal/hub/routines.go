package hub

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"regexp"
	"strings"
	"time"

	"github.com/example/switchboard/internal/proto"
)

// Routines are todos you run again: instructions for a recurring job ("get me
// the latest updates"), run on demand or on a schedule. Each run is a new chat
// that starts from the instructions plus what earlier runs learned, and the
// agent rewrites those learnings (routine_learn) so the next run goes better.

type Routine struct {
	ID             int64           `json:"id"`
	ProjectID      string          `json:"project_id"`
	Title          string          `json:"title"`
	InstructionsMD string          `json:"instructions_md"`
	LearningsMD    string          `json:"learnings_md"`
	Schedule       RoutineSchedule `json:"schedule"`
	Agent          string          `json:"agent"`
	Enabled        bool            `json:"enabled"`
	Runs           int             `json:"runs"`
	LastRunAt      string          `json:"last_run_at"`
	LastSessionID  string          `json:"last_session_id"`
	NextRunAt      string          `json:"next_run_at"`
	CreatedAt      string          `json:"created_at"`
}

// RoutineSchedule: manual, daily or weekdays at a local time, or every N hours.
type RoutineSchedule struct {
	Kind  string `json:"kind"`
	Time  string `json:"time,omitempty"`
	Hours int    `json:"hours,omitempty"`
	TZ    string `json:"tz,omitempty"`
}

var routineClock = regexp.MustCompile(`^([01]\d|2[0-3]):[0-5]\d$`)

func (s RoutineSchedule) validate() error {
	switch s.Kind {
	case "manual":
	case "daily", "weekdays":
		if !routineClock.MatchString(s.Time) {
			return fmt.Errorf("schedule time must be HH:MM")
		}
		if _, err := time.LoadLocation(s.TZ); err != nil {
			return fmt.Errorf("unknown time zone %q", s.TZ)
		}
	case "interval":
		if s.Hours < 1 || s.Hours > 24*30 {
			return fmt.Errorf("interval must be 1–720 hours")
		}
	default:
		return fmt.Errorf("schedule kind must be manual, daily, weekdays or interval")
	}
	return nil
}

// next is when the schedule fires after from; zero for manual.
func (s RoutineSchedule) next(from time.Time) time.Time {
	switch s.Kind {
	case "interval":
		return from.Add(time.Duration(s.Hours) * time.Hour)
	case "daily", "weekdays":
		loc, err := time.LoadLocation(s.TZ)
		if err != nil {
			loc = time.UTC
		}
		var hh, mm int
		fmt.Sscanf(s.Time, "%d:%d", &hh, &mm)
		local := from.In(loc)
		t := time.Date(local.Year(), local.Month(), local.Day(), hh, mm, 0, 0, loc)
		for !t.After(from) ||
			(s.Kind == "weekdays" && (t.Weekday() == time.Saturday || t.Weekday() == time.Sunday)) {
			t = t.AddDate(0, 0, 1)
		}
		return t
	}
	return time.Time{}
}

const routineCols = "id,project_id,title,instructions_md,learnings_md,schedule,agent,enabled," +
	"runs,last_run_at,last_session_id,next_run_at,created_at"

func scanRoutine(row interface{ Scan(...any) error }) (Routine, error) {
	var r Routine
	var sched string
	err := row.Scan(
		&r.ID,
		&r.ProjectID,
		&r.Title,
		&r.InstructionsMD,
		&r.LearningsMD,
		&sched,
		&r.Agent,
		&r.Enabled,
		&r.Runs,
		&r.LastRunAt,
		&r.LastSessionID,
		&r.NextRunAt,
		&r.CreatedAt,
	)
	if err == nil && json.Unmarshal([]byte(sched), &r.Schedule) != nil {
		r.Schedule = RoutineSchedule{Kind: "manual"}
	}
	return r, err
}

func (h *Hub) routine(id int64) (Routine, error) {
	return scanRoutine(h.db.QueryRow("SELECT "+routineCols+" FROM routines WHERE id=?", id))
}

func (h *Hub) routines(project string) ([]Routine, error) {
	rows, err := h.db.Query(
		"SELECT "+routineCols+" FROM routines WHERE (?='' OR project_id=?) ORDER BY id",
		project,
		project,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Routine{}
	for rows.Next() {
		r, err := scanRoutine(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

func validRoutine(r Routine) error {
	if strings.TrimSpace(r.Title) == "" || len(r.Title) > 200 {
		return fmt.Errorf("routine title must contain 1–200 bytes")
	}
	if strings.TrimSpace(r.InstructionsMD) == "" || len(r.InstructionsMD) > 16384 {
		return fmt.Errorf("routine instructions must contain 1–16384 bytes")
	}
	if len(r.LearningsMD) > 16384 {
		return fmt.Errorf("routine learnings must be at most 16384 bytes")
	}
	return r.Schedule.validate()
}

// saveRoutine inserts (ID 0) or updates a routine and recomputes its next run.
func (h *Hub) saveRoutine(r Routine) (Routine, error) {
	r.Title = strings.TrimSpace(r.Title)
	if r.Schedule.Kind == "" {
		r.Schedule.Kind = "manual"
	}
	if err := validRoutine(r); err != nil {
		return r, err
	}
	p, err := h.project(r.ProjectID)
	if err != nil {
		return r, err
	}
	if r.Agent != "" && !h.nodeHasAgent(p.NodeID, r.Agent) {
		return r, fmt.Errorf("agent %q is not installed on this project's machine", r.Agent)
	}
	next := ""
	if r.Enabled {
		if t := r.Schedule.next(time.Now()); !t.IsZero() {
			next = t.UTC().Format(time.RFC3339)
		}
	}
	sched := string(proto.Raw(r.Schedule))
	h.mu.Lock()
	defer h.mu.Unlock()
	if r.ID == 0 {
		res, err := h.db.Exec(
			"INSERT INTO routines(project_id,title,instructions_md,learnings_md,schedule,agent,"+
				"enabled,next_run_at) VALUES(?,?,?,?,?,?,?,?)",
			r.ProjectID,
			r.Title,
			r.InstructionsMD,
			r.LearningsMD,
			sched,
			r.Agent,
			r.Enabled,
			next,
		)
		if err != nil {
			return r, err
		}
		r.ID, _ = res.LastInsertId()
	} else if _, err := h.db.Exec(
		`UPDATE routines
		SET title=?,instructions_md=?,learnings_md=?,schedule=?,agent=?,enabled=?,next_run_at=?
		WHERE id=?`,
		r.Title, r.InstructionsMD, r.LearningsMD, sched, r.Agent, r.Enabled, next, r.ID); err != nil {
		return r, err
	}
	if r, err = h.routine(r.ID); err != nil {
		return r, err
	}
	h.broadcast(proto.Message{Type: "routine.updated", Routine: proto.Raw(r)})
	return r, nil
}

func (h *Hub) deleteRoutine(id int64) error {
	h.mu.Lock()
	defer h.mu.Unlock()
	res, err := h.db.Exec("DELETE FROM routines WHERE id=?", id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	h.broadcast(proto.Message{Type: "routine.deleted", ID: fmt.Sprint(id)})
	return nil
}

const routineLearnHint = "When you are done, call routine_learn with an improved version of the " +
	"learnings above: " +
	"what to check first, sources and commands that worked, shortcuts, pitfalls to avoid, " +
	"and what the user cares about in the result. " +
	"Rewrite the whole list (keep what still holds, drop what didn't) so the next run is faster " +
	"and better. Then give the user the result."

// runRoutine starts one run of a routine as a new chat.
func (h *Hub) runRoutine(ctx context.Context, id int64, trigger string) (Session, error) {
	r, err := h.routine(id)
	if err != nil {
		return Session{}, err
	}
	learned := strings.TrimSpace(r.LearningsMD)
	if learned == "" {
		learned = "Nothing yet: this is the first run."
	}
	prompt := fmt.Sprintf(
		"This chat is a run of the routine \"%s\" (run #%d, started %s).\n\n## "+
			"Instructions\n\n%s\n\n## What earlier runs learned\n\n%s\n\n%s",
		r.Title,
		r.Runs+1,
		trigger,
		strings.TrimSpace(r.InstructionsMD),
		learned,
		routineLearnHint,
	)
	s, _, err := h.openChat(
		ctx,
		chatRequest{
			ProjectID: r.ProjectID,
			Agent:     r.Agent,
			Prompt:    prompt,
			Title:     r.Title + " · " + time.Now().Format("Jan 2 15:04"),
		},
	)
	if err != nil {
		return s, err
	}
	now := time.Now().UTC()
	next := ""
	if r.Enabled {
		if t := r.Schedule.next(now); !t.IsZero() {
			next = t.UTC().Format(time.RFC3339)
		}
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	h.db.Exec(
		"INSERT OR IGNORE INTO routine_runs(session_id,routine_id,trigger) VALUES(?,?,?)",
		s.ID,
		r.ID,
		trigger,
	)
	h.db.Exec(
		"UPDATE routines SET runs=runs+1,last_run_at=?,last_session_id=?,next_run_at=? WHERE id=?",
		now.Format(time.RFC3339),
		s.ID,
		next,
		r.ID,
	)
	if r, err = h.routine(r.ID); err == nil {
		h.broadcast(proto.Message{Type: "routine.updated", Routine: proto.Raw(r)})
	}
	return s, nil
}

// runDueRoutines starts scheduled runs whose time has come. A run is skipped
// (and rescheduled) while the previous one is still working; while the machine
// is offline it waits and starts once the node is back.
func (h *Hub) runDueRoutines() {
	now := time.Now().UTC()
	rows, err := h.db.Query(
		"SELECT "+routineCols+" FROM routines WHERE enabled=1 AND next_run_at<>'' AND next_run_at<=?",
		now.Format(time.RFC3339),
	)
	if err != nil {
		return
	}
	due := []Routine{}
	for rows.Next() {
		if r, err := scanRoutine(rows); err == nil {
			due = append(due, r)
		}
	}
	rows.Close()
	for _, r := range due {
		p, err := h.project(r.ProjectID)
		if err != nil {
			continue
		}
		h.mu.Lock()
		online := h.nodes[p.NodeID] != nil
		h.mu.Unlock()
		if !online {
			continue
		}
		if r.LastSessionID != "" {
			if last, err := h.session(r.LastSessionID); err == nil &&
				(last.Status == "running" || last.Status == "starting") {
				h.db.Exec(
					"UPDATE routines SET next_run_at=? WHERE id=?",
					r.Schedule.next(now).UTC().Format(time.RFC3339),
					r.ID,
				)
				continue
			}
		}
		ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
		if _, err := h.runRoutine(ctx, r.ID, "on schedule"); err != nil {
			slog.Error("routine run", "routine", r.ID, "error", err)
		}
		cancel()
	}
}

// routineLearn is the routine_learn tool: the run's agent replaces the
// routine's learnings with its improved version.
func (h *Hub) routineLearn(s Session, raw json.RawMessage) (any, error) {
	var p struct {
		Learnings string `json:"learnings"`
	}
	if json.Unmarshal(raw, &p) != nil || strings.TrimSpace(p.Learnings) == "" {
		return nil, fmt.Errorf("learnings must be the full, improved list")
	}
	if len(p.Learnings) > 16384 {
		return nil, fmt.Errorf(
			"learnings must be at most 16384 bytes; keep only what helps the next run",
		)
	}
	var id int64
	if err := h.db.QueryRow("SELECT routine_id FROM routine_runs WHERE session_id=?", s.ID).
		Scan(&id); err != nil {
		return nil, fmt.Errorf("this chat is not a routine run")
	}
	r, err := h.routine(id)
	if err != nil {
		return nil, err
	}
	r.LearningsMD = strings.TrimSpace(p.Learnings)
	h.mu.Lock()
	_, err = h.db.Exec("UPDATE routines SET learnings_md=? WHERE id=?", r.LearningsMD, id)
	if err == nil {
		r, err = h.routine(id)
		if err == nil {
			h.broadcast(proto.Message{Type: "routine.updated", Routine: proto.Raw(r)})
		}
	}
	h.mu.Unlock()
	if err != nil {
		return nil, err
	}
	return map[string]string{
		"ok": "Saved; the next run of \"" + r.Title + "\" starts from these learnings.",
	}, nil
}

// routineCall serves the add_routine and list_routines tools: a chat saves a
// routine into its own project (scheduled routines run on this hub).
func (h *Hub) routineCall(s Session, method string, raw json.RawMessage) (any, error) {
	if method == "list_routines" {
		return h.routines(s.ProjectID)
	}
	var p struct {
		Title        string          `json:"title"`
		Instructions string          `json:"instructions"`
		Agent        string          `json:"agent"`
		Schedule     RoutineSchedule `json:"schedule"`
	}
	if err := json.Unmarshal(raw, &p); err != nil {
		return nil, fmt.Errorf("invalid routine")
	}
	if p.Schedule.Kind == "" {
		p.Schedule.Kind = "manual"
	}
	if (p.Schedule.Kind == "daily" || p.Schedule.Kind == "weekdays") && p.Schedule.TZ == "" {
		// Same zone as the project's other timed routines, else UTC.
		h.db.QueryRow(
			`SELECT json_extract(schedule,'$.tz')
			FROM routines
			WHERE project_id=? AND COALESCE(json_extract(schedule,'$.tz'),'')<>''
			ORDER BY id DESC
			LIMIT 1`,
			s.ProjectID,
		).
			Scan(&p.Schedule.TZ)
		if p.Schedule.TZ == "" {
			p.Schedule.TZ = "UTC"
		}
	}
	r, err := h.saveRoutine(
		Routine{
			ProjectID:      s.ProjectID,
			Title:          p.Title,
			InstructionsMD: p.Instructions,
			Agent:          p.Agent,
			Schedule:       p.Schedule,
			Enabled:        true,
		},
	)
	if err != nil {
		return nil, err
	}
	return map[string]any{
		"id":          r.ID,
		"title":       r.Title,
		"schedule":    r.Schedule,
		"next_run_at": r.NextRunAt,
		"saved": "The routine is saved in this project's Routines page; " +
			"the user can start it there or it runs on its schedule.",
	}, nil
}

func (h *Hub) routineAPI(w http.ResponseWriter, r *http.Request) bool {
	parts := strings.Split(strings.TrimPrefix(r.URL.Path, "/api/"), "/")
	var result any
	var err error
	status := 200
	id := func() (int64, error) {
		var v int64
		_, e := fmt.Sscan(parts[1], &v)
		return v, e
	}
	switch {
	case len(parts) == 1 && parts[0] == "routines" && r.Method == "GET":
		result, err = h.routines(r.URL.Query().Get("project_id"))
	case len(parts) == 3 && parts[0] == "projects" && parts[2] == "routines" && r.Method == "POST":
		rt := Routine{Enabled: true}
		if err = decode(w, r, &rt); err == nil {
			rt.ID, rt.ProjectID = 0, parts[1]
			result, err = h.saveRoutine(rt)
			status = 201
		}
	case len(parts) == 2 && parts[0] == "routines" && (r.Method == "PATCH" || r.Method == "DELETE"):
		var rid int64
		if rid, err = id(); err != nil {
			break
		}
		if r.Method == "DELETE" {
			err = h.deleteRoutine(rid)
			result = map[string]bool{"ok": err == nil}
			break
		}
		var rt Routine
		if rt, err = h.routine(rid); err != nil {
			break
		}
		if err = decode(w, r, &rt); err == nil {
			rt.ID = rid
			result, err = h.saveRoutine(rt)
		}
	case len(parts) == 3 && parts[0] == "routines" && parts[2] == "run" && r.Method == "POST":
		var rid int64
		if rid, err = id(); err == nil {
			result, err = h.runRoutine(r.Context(), rid, "by hand")
			status = 201
		}
	case len(parts) == 3 && parts[0] == "routines" && parts[2] == "runs" && r.Method == "GET":
		var rid int64
		if rid, err = id(); err != nil {
			break
		}
		var rows *sql.Rows
		if rows, err = h.db.Query(
			`SELECT rr.session_id,rr.trigger,rr.started_at,COALESCE(s.title,''),COALESCE(s.status,'deleted')
			FROM routine_runs rr
			LEFT JOIN sessions s ON s.id=rr.session_id
			WHERE rr.routine_id=?
			ORDER BY rr.started_at DESC
			LIMIT 50`,
			rid,
		); err != nil {
			break
		}
		runs := []map[string]string{}
		for rows.Next() {
			var sid, trig, at, title, st string
			if rows.Scan(&sid, &trig, &at, &title, &st) == nil {
				runs = append(
					runs,
					map[string]string{
						"session_id": sid,
						"trigger":    trig,
						"started_at": at,
						"title":      title,
						"status":     st,
					},
				)
			}
		}
		rows.Close()
		result = runs
	default:
		return false
	}
	if err != nil {
		status = 400
		if err == sql.ErrNoRows {
			status = 404
		}
		fail(w, status, err)
		return true
	}
	respond(w, status, result)
	return true
}

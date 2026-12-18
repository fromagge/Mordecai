package hub

import (
	"context"
	"encoding/json"
	"strings"
	"testing"

	"github.com/example/switchboard/internal/proto"
)

func TestOrderTasks(t *testing.T) {
	task := func(key string, after ...string) splitTask {
		return splitTask{Key: key, Title: "T " + key, BriefMD: "do " + key, After: after}
	}
	got, err := orderTasks([]splitTask{task("c", "a", "b"), task("a"), task("b", "a")})
	if err != nil {
		t.Fatal(err)
	}
	var keys []string
	for _, x := range got {
		keys = append(keys, x.Key)
	}
	if strings.Join(keys, ",") != "a,b,c" {
		t.Fatalf("order = %v", keys)
	}
	for name, tasks := range map[string][]splitTask{
		"one":     {task("a")},
		"loop":    {task("a", "b"), task("b", "a")},
		"unknown": {task("a", "z"), task("b")},
		"dup":     {task("a"), task("a")},
		"empty":   {task("a"), {Key: "b", Title: "x"}},
	} {
		if _, err := orderTasks(tasks); err == nil {
			t.Errorf("%s: accepted", name)
		}
	}
}

func splitTasks(t *testing.T, h *Hub) map[string]Session {
	t.Helper()
	tasks, err := h.planTasks("s")
	if err != nil {
		t.Fatal(err)
	}
	out := map[string]Session{}
	for _, x := range tasks {
		out[x.Title] = x
	}
	return out
}

func TestSplitRunsTasksAndWakesThePlanner(t *testing.T) {
	h, sent := handoffFixture(t)
	out, err := h.hubCall("laptop", "s", "split", json.RawMessage(`{"tasks":[
		{"key":"db","title":"DB schema","brief_md":"Add table","model":"sonnet"},
		{"key":"api","title":"API","brief_md":"Add endpoint","model":"haiku"},
		{"key":"ui","title":"UI","brief_md":"Add table view","after":["db","api"]}]}`))
	if err != nil {
		t.Fatal(err)
	}
	if n := len(out.(map[string]any)["tasks"].([]map[string]string)); n != 3 {
		t.Fatalf("tasks = %d", n)
	}
	if s, _ := h.session("s"); s.PlanState != "running" {
		t.Fatalf("plan state = %q", s.PlanState)
	}
	// The two tasks with nothing to wait for start, from their brief, on their own model.
	eventually(t, func() bool {
		ts := splitTasks(t, h)
		return ts["DB schema"].TaskState == taskWorking && ts["API"].TaskState == taskWorking &&
			lastStart(sent(), ts["DB schema"].ID) != nil && lastStart(sent(), ts["API"].ID) != nil
	})
	ts := splitTasks(t, h)
	db, ui := ts["DB schema"], ts["UI"]
	start := lastStart(sent(), db.ID)
	if !strings.Contains(start.Prompt, "## Task: DB schema") || !strings.Contains(start.Prompt, "Add table") ||
		!strings.Contains(start.Prompt, "`report`") || start.Model != "sonnet" {
		t.Fatalf("db start = %+v", start)
	}
	if ts["API"].Model != "haiku" || ui.Model != "opus" || db.ParentID != "s" || db.Spawn != "task" ||
		db.WorkstreamID != "w" {
		t.Fatalf("tasks = %+v", ts)
	}
	if ui.TaskState != taskQueued || lastStart(sent(), ui.ID) != nil {
		t.Fatalf("ui started early: %+v", ui)
	}
	// A queued task is not tidied away as an empty chat.
	metadataExec(t, h.db, "UPDATE sessions SET updated_at='2000-01-01T00:00:00Z' WHERE id=?", ui.ID)
	h.tidyEmpty()
	if _, err := h.session(ui.ID); err != nil {
		t.Fatal("queued task was deleted")
	}
	// The planning chat cannot split twice, a task cannot split, and only tasks report.
	if _, err := h.hubCall("laptop", "s", "split", json.RawMessage(
		`{"tasks":[{"key":"a","title":"A","brief_md":"a"},{"key":"b","title":"B","brief_md":"b"}]}`)); err == nil {
		t.Fatal("second split accepted")
	}
	if _, err := h.hubCall("laptop", db.ID, "split", json.RawMessage(
		`{"tasks":[{"key":"a","title":"A","brief_md":"a"},{"key":"b","title":"B","brief_md":"b"}]}`)); err == nil {
		t.Fatal("task split accepted")
	}
	if _, err := h.hubCall("laptop", "s", "report", json.RawMessage(
		`{"status":"done","note":"x"}`)); err == nil {
		t.Fatal("planner report accepted")
	}
	// UI waits for both: one report is not enough.
	report := func(id, status, note string) {
		t.Helper()
		if _, err := h.hubCall("laptop", id, "report", json.RawMessage(
			`{"status":"`+status+`","note":"`+note+`"}`)); err != nil {
			t.Fatal(err)
		}
	}
	report(db.ID, "done", "Table added on branch db")
	eventually(t, func() bool { return splitTasks(t, h)["DB schema"].TaskState == taskDone })
	h.runPlan("s")
	if splitTasks(t, h)["UI"].TaskState != taskQueued {
		t.Fatal("ui started before api reported")
	}
	report(ts["API"].ID, "done", "Endpoint on branch api")
	eventually(t, func() bool { return lastStart(sent(), ui.ID) != nil })
	// The planner is woken once, with every note, when the last task reports.
	report(ui.ID, "done", "View on branch ui")
	var wake *proto.Message
	eventually(t, func() bool {
		for _, m := range sent() {
			if m.SessionID == "s" && (m.Type == "session.input" || m.Type == "session.start") {
				m := m
				wake = &m
			}
		}
		return wake != nil
	})
	text := wake.Text + wake.Prompt
	for _, want := range []string{"3 of 3 tasks done", "### DB schema (done)",
		"Table added on branch db", "View on branch ui", "Do not deploy"} {
		if !strings.Contains(text, want) {
			t.Fatalf("wake missing %q:\n%s", want, text)
		}
	}
	if s, _ := h.session("s"); s.PlanState != "reported" {
		t.Fatalf("plan state = %q", s.PlanState)
	}
}

func TestBlockedTaskStopsItsDependents(t *testing.T) {
	h, sent := handoffFixture(t)
	if _, err := h.hubCall("laptop", "s", "split", json.RawMessage(`{"tasks":[
		{"key":"a","title":"A","brief_md":"a"},
		{"key":"b","title":"B","brief_md":"b","after":["a"]}]}`)); err != nil {
		t.Fatal(err)
	}
	eventually(t, func() bool { return splitTasks(t, h)["A"].TaskState == taskWorking })
	if _, err := h.hubCall("laptop", splitTasks(t, h)["A"].ID, "report", json.RawMessage(
		`{"status":"blocked","note":"Needs the API key"}`)); err != nil {
		t.Fatal(err)
	}
	eventually(t, func() bool { s, _ := h.session("s"); return s.PlanState == "reported" })
	if lastStart(sent(), splitTasks(t, h)["B"].ID) != nil {
		t.Fatal("dependent of a blocked task started")
	}
}

func TestTaskHandoffPassesTheTaskOn(t *testing.T) {
	h, _ := handoffFixture(t)
	if _, err := h.hubCall("laptop", "s", "split", json.RawMessage(`{"tasks":[
		{"key":"a","title":"A","brief_md":"a"},
		{"key":"b","title":"B","brief_md":"b","after":["a"]}]}`)); err != nil {
		t.Fatal(err)
	}
	eventually(t, func() bool { return splitTasks(t, h)["A"].TaskState == taskWorking })
	a := splitTasks(t, h)["A"]
	out, err := h.hubCall("laptop", a.ID, "handoff", json.RawMessage(
		`{"title":"A, part 2","brief_md":"Half done"}`))
	if err != nil {
		t.Fatal(err)
	}
	next, _ := h.session(out.(map[string]string)["chat_id"])
	if next.ParentID != "s" || next.Spawn != "task" || next.TaskState != taskWorking {
		t.Fatalf("next = %+v", next)
	}
	if old, _ := h.session(a.ID); old.TaskState != taskContinued {
		t.Fatalf("old task state = %q", old.TaskState)
	}
	if b := splitTasks(t, h)["B"]; !strings.Contains(string(b.DependsOn), next.ID) {
		t.Fatalf("b waits for %s", b.DependsOn)
	}
}

func TestTokensTotalCountsEachCallOnce(t *testing.T) {
	h, _ := handoffFixture(t)
	p := &peer{send: make(chan proto.Message, 10), snapshot: map[string]int64{}}
	ev := func(seq int64, id string) {
		h.mu.Lock()
		defer h.mu.Unlock()
		h.nodeMessage("laptop", p, proto.Message{
			Type: "session.event", SessionID: "s", Seq: seq,
			Event: json.RawMessage(`{"type":"assistant","message":{"id":"` + id + `",` +
				`"usage":{"input_tokens":5,"cache_read_input_tokens":1000,` +
				`"cache_creation_input_tokens":200,"output_tokens":95}}}`),
		})
	}
	ev(1, "m1")
	ev(2, "m1") // second content block of the same call
	ev(3, "m2")
	if s, _ := h.session("s"); s.TokensTotal != 2600 {
		t.Fatalf("tokens total = %d", s.TokensTotal)
	}
}

func TestLongChatNudge(t *testing.T) {
	h, sent := handoffFixture(t)
	input := func(text string) string {
		t.Helper()
		if _, err := h.command(context.Background(),
			proto.Message{Type: "session.input", SessionID: "s", Text: text}); err != nil {
			t.Fatal(err)
		}
		var last string
		for _, m := range sent() {
			if m.SessionID == "s" && m.Type == "session.input" {
				last = m.Text
			}
		}
		return last
	}
	if got := input("small"); strings.Contains(got, "split") {
		t.Fatalf("short chat nudged: %q", got)
	}
	metadataExec(t, h.db, "UPDATE sessions SET context_tokens=162000 WHERE id='s'")
	got := input("next step")
	if !strings.HasPrefix(got, "<switchboard-context>") || !strings.Contains(got, "162k") ||
		!strings.Contains(got, "`split`") || !strings.HasSuffix(got, "next step") {
		t.Fatalf("not nudged: %q", got)
	}
	if got = input("again"); strings.Contains(got, "162k") {
		t.Fatal("nudged twice at the same size")
	}
	if got = input("[Switchboard] Your split plan finished"); strings.Contains(got, "<switchboard-context>") {
		t.Fatal("hub message nudged")
	}
	metadataExec(t, h.db, "UPDATE sessions SET context_tokens=215000 WHERE id='s'")
	if got = input("more"); !strings.Contains(got, "215k") {
		t.Fatalf("not nudged again after growth: %q", got)
	}
}

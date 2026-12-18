package hub

import (
	"strings"
	"testing"
	"time"

	"github.com/example/switchboard/internal/proto"
)

func TestRoutineScheduleNext(t *testing.T) {
	newyork, _ := time.LoadLocation("America/Panama")
	fri := time.Date(2026, 10, 30, 9, 0, 0, 0, newyork) // Friday 09:00
	cases := []struct {
		s    RoutineSchedule
		want time.Time
	}{
		{RoutineSchedule{Kind: "manual"}, time.Time{}},
		{
			RoutineSchedule{Kind: "daily", Time: "08:30", TZ: "America/Panama"},
			time.Date(2026, 10, 31, 8, 30, 0, 0, newyork),
		},
		{
			RoutineSchedule{Kind: "daily", Time: "17:00", TZ: "America/Panama"},
			time.Date(2026, 10, 30, 17, 0, 0, 0, newyork),
		},
		{
			RoutineSchedule{Kind: "weekdays", Time: "08:30", TZ: "America/Panama"},
			time.Date(2026, 11, 2, 8, 30, 0, 0, newyork),
		},
		{RoutineSchedule{Kind: "interval", Hours: 6}, fri.Add(6 * time.Hour)},
	}
	for _, c := range cases {
		if got := c.s.next(fri); !got.Equal(c.want) {
			t.Errorf("%+v: got %v want %v", c.s, got, c.want)
		}
	}
	for _, bad := range []RoutineSchedule{
		{Kind: "daily", Time: "25:00", TZ: "UTC"},
		{Kind: "daily", Time: "08:00", TZ: "Mars/Base"},
		{Kind: "interval"},
		{Kind: "hourly"},
	} {
		if bad.validate() == nil {
			t.Errorf("accepted %+v", bad)
		}
	}
}

func TestRoutinesAPIAndLearn(t *testing.T) {
	h, server, client := testHub(t)
	login(t, client, server.URL)
	metadataExec(t, h.db, "INSERT INTO projects(id,name,node_id) VALUES('a','a','laptop')")
	request(
		t,
		client,
		"POST",
		server.URL+"/api/projects/a/routines",
		map[string]any{"title": "Updates", "instructions_md": ""},
		400,
		nil,
	)
	var r Routine
	request(
		t,
		client,
		"POST",
		server.URL+"/api/projects/a/routines",
		map[string]any{
			"title":           " Updates ",
			"instructions_md": "Summarize Slack and Jira",
			"schedule": map[string]any{
				"kind": "daily",
				"time": "08:00",
				"tz":   "America/Panama",
			},
		},
		201,
		&r,
	)
	if r.ID == 0 || r.Title != "Updates" || !r.Enabled || r.NextRunAt == "" || r.ProjectID != "a" {
		t.Fatalf("created %+v", r)
	}
	var patched Routine
	request(
		t,
		client,
		"PATCH",
		server.URL+"/api/routines/"+itoa(r.ID),
		map[string]any{"enabled": false},
		200,
		&patched,
	)
	if patched.Enabled || patched.NextRunAt != "" ||
		patched.InstructionsMD != "Summarize Slack and Jira" {
		t.Fatalf("patched %+v", patched)
	}
	var list []Routine
	request(t, client, "GET", server.URL+"/api/routines?project_id=a", nil, 200, &list)
	if len(list) != 1 {
		t.Fatalf("list %+v", list)
	}

	metadataExec(
		t,
		h.db,
		`INSERT INTO sessions(id,project_id,node_id,agent,cwd,title,status)
		VALUES('run1','a','laptop','claude','/tmp','run','idle')`,
	)
	metadataExec(
		t,
		h.db,
		`INSERT INTO sessions(id,project_id,node_id,agent,cwd,title,status)
		VALUES('other','a','laptop','claude','/tmp','x','idle')`,
	)
	if _, err := h.hubCall(
		"laptop",
		"other",
		"routine_learn",
		proto.Raw(map[string]string{"learnings": "x"}),
	); err == nil {
		t.Fatal("learned outside a routine run")
	}
	metadataExec(t, h.db, "INSERT INTO routine_runs(session_id,routine_id) VALUES('run1',?)", r.ID)
	if _, err := h.hubCall(
		"laptop",
		"run1",
		"routine_learn",
		proto.Raw(map[string]string{"learnings": " "}),
	); err == nil {
		t.Fatal("empty learnings accepted")
	}
	if _, err := h.hubCall(
		"laptop",
		"run1",
		"routine_learn",
		proto.Raw(map[string]string{"learnings": "- Check #releases first\n"}),
	); err != nil {
		t.Fatal(err)
	}
	if got, _ := h.routine(r.ID); got.LearningsMD != "- Check #releases first" {
		t.Fatalf("learnings %q", got.LearningsMD)
	}
	var runs []map[string]string
	request(t, client, "GET", server.URL+"/api/routines/"+itoa(r.ID)+"/runs", nil, 200, &runs)
	if len(runs) != 1 || runs[0]["session_id"] != "run1" {
		t.Fatalf("runs %+v", runs)
	}
	request(t, client, "DELETE", server.URL+"/api/routines/"+itoa(r.ID), nil, 200, nil)
	request(t, client, "DELETE", server.URL+"/api/routines/"+itoa(r.ID), nil, 404, nil)
}

func TestHubCallRefusedAfterProjectMoves(t *testing.T) {
	h, _, _ := testHub(t)
	metadataExec(t, h.db, "INSERT INTO projects(id,name,node_id) VALUES('a','a','laptop')")
	metadataExec(
		t,
		h.db,
		`INSERT INTO sessions(id,project_id,node_id,agent,cwd,title,status)
		VALUES('old','a','laptop','claude','/tmp','x','idle')`,
	)
	if _, err := h.hubCall("laptop", "old", "list_todos", nil); err != nil {
		t.Fatal(err)
	}
	metadataExec(t, h.db, "UPDATE projects SET node_id='desktop' WHERE id='a'")
	if _, err := h.hubCall("laptop", "old", "list_todos", nil); err == nil {
		t.Fatal("old machine still reaches a project that moved away")
	}
}

func TestToolQuotaAndCacheSizeCap(t *testing.T) {
	h, _, _ := testHub(t)
	metadataExec(t, h.db, "INSERT INTO projects(id,name,node_id) VALUES('a','a','laptop')")
	for i := 0; i < maxProjectOpenTodos; i++ {
		metadataExec(t, h.db, "INSERT INTO todos(project_id,title) VALUES('a','t')")
	}
	if err := h.toolQuota("add_todo", "a"); err == nil {
		t.Fatal("full project accepted another todo")
	}
	if err := h.toolQuota("read_chat", "a"); err != nil {
		t.Fatal(err)
	}
	big := strings.Repeat("x", 100<<20)
	for i := 0; i < 4; i++ {
		metadataExec(
			t,
			h.db,
			"INSERT INTO rpc_cache(key,node_id,method,result,fetched_at) VALUES(?,?,?,?,?)",
			itoa(int64(i)),
			"laptop",
			"slack.history",
			big,
			time.Now().Unix()+int64(i),
		)
	}
	h.pruneCache()
	var n int
	h.db.QueryRow("SELECT COUNT(*) FROM rpc_cache").Scan(&n)
	if n != 2 {
		t.Fatalf("kept %d replies of 100 MB under a 256 MB cap", n)
	}
}

func TestAgentsSaveAndListRoutines(t *testing.T) {
	h, _, _ := testHub(t)
	metadataExec(t, h.db, "INSERT INTO projects(id,name,node_id) VALUES('a','a','laptop')")
	metadataExec(
		t,
		h.db,
		`INSERT INTO sessions(id,project_id,node_id,agent,cwd,title,status)
		VALUES('s','a','laptop','claude','/tmp','x','idle')`,
	)
	if _, err := h.hubCall(
		"laptop",
		"s",
		"add_routine",
		proto.Raw(map[string]any{"title": "PR sweep"}),
	); err == nil {
		t.Fatal("routine without instructions saved")
	}
	got, err := h.hubCall(
		"laptop",
		"s",
		"add_routine",
		proto.Raw(map[string]any{"title": "PR sweep", "instructions": "Review my team's open PRs",
			"schedule": map[string]any{
				"kind": "weekdays",
				"time": "09:00",
				"tz":   "America/Panama",
			}}),
	)
	if err != nil {
		t.Fatal(err)
	}
	if got.(map[string]any)["next_run_at"] == "" {
		t.Fatalf("scheduled routine has no next run: %v", got)
	}
	if _, err = h.hubCall("laptop", "s", "add_routine", proto.Raw(map[string]any{
		"title":        "Daily digest",
		"instructions": "Summarise",
		"schedule":     map[string]any{"kind": "daily", "time": "08:00"},
	})); err != nil {
		t.Fatal(err)
	}
	list, err := h.hubCall("laptop", "s", "list_routines", nil)
	if err != nil || len(list.([]Routine)) != 2 ||
		list.([]Routine)[1].Schedule.TZ != "America/Panama" {
		t.Fatalf("list %+v %v", list, err)
	}
}

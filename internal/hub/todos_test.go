package hub

import (
	"strconv"
	"testing"

	"github.com/example/switchboard/internal/proto"
)

func TestTodosFromChatsAndAPI(t *testing.T) {
	h, server, client := testHub(t)
	login(t, client, server.URL)
	for _, p := range []string{"a", "b"} {
		metadataExec(t, h.db, "INSERT INTO projects(id,name,node_id) VALUES(?,?,'laptop')", p, p)
	}
	metadataExec(
		t,
		h.db,
		"INSERT INTO sessions(id,project_id,node_id,agent,cwd,title,status,ticket_keys) "+
			"VALUES('one','a','laptop','claude','/tmp','one','sleeping','[\"MP-7\"]')",
	)
	metadataExec(
		t,
		h.db,
		"INSERT INTO sessions(id,project_id,node_id,agent,cwd,title,status) "+
			"VALUES('foreign','b','laptop','claude','/tmp','foreign','sleeping')",
	)
	if _, err := h.hubCall(
		"laptop", "one", "add_todo", proto.Raw(map[string]string{"title": " ", "details": "x"}),
	); err == nil {
		t.Fatal("empty title accepted")
	}
	got, err := h.hubCall(
		"laptop",
		"one",
		"add_todo",
		proto.Raw(
			map[string]string{"title": "Backfill orders", "details": "Run the script in /tmp/x"},
		),
	)
	if err != nil {
		t.Fatal(err)
	}
	todo := got.(Todo)
	if todo.SessionID != "one" || todo.ProjectID != "a" || todo.TicketKey != "MP-7" ||
		todo.Status != "open" ||
		todo.CreatedAt == "" {
		t.Fatalf("todo %+v", todo)
	}
	foreign, err := h.hubCall(
		"laptop",
		"foreign",
		"add_todo",
		proto.Raw(map[string]string{"title": "Other", "details": "y"}),
	)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = h.hubCall(
		"laptop", "foreign", "complete_todo", proto.Raw(map[string]int64{"id": todo.ID}),
	); err == nil {
		t.Fatal("completed todo outside project")
	}
	listed, err := h.hubCall("laptop", "one", "list_todos", nil)
	if err != nil || len(listed.([]Todo)) != 1 {
		t.Fatalf("list %v %v", listed, err)
	}
	if _, err = h.hubCall(
		"laptop", "one", "complete_todo", proto.Raw(map[string]int64{"id": todo.ID}),
	); err != nil {
		t.Fatal(err)
	}
	var all []Todo
	request(t, client, "GET", server.URL+"/api/todos?status=done", nil, 200, &all)
	if len(all) != 1 || all[0].ID != todo.ID || all[0].DoneAt == "" {
		t.Fatalf("done %+v", all)
	}
	var patched Todo
	request(
		t,
		client,
		"PATCH",
		server.URL+"/api/todos/"+itoa(todo.ID),
		map[string]any{"status": "open", "title": "Backfill all orders"},
		200,
		&patched,
	)
	if patched.Status != "open" || patched.DoneAt != "" || patched.Title != "Backfill all orders" {
		t.Fatalf("patched %+v", patched)
	}
	request(
		t,
		client,
		"PATCH",
		server.URL+"/api/todos/"+itoa(todo.ID),
		map[string]any{"project_id": "b"},
		400,
		nil,
	)
	var manual Todo
	request(
		t,
		client,
		"POST",
		server.URL+"/api/projects/a/todos",
		map[string]any{"title": "Manual", "body_md": "by hand"},
		201,
		&manual,
	)
	request(
		t,
		client,
		"POST",
		server.URL+"/api/projects/a/todos",
		map[string]any{"title": "Bad", "session_id": "foreign"},
		400,
		nil,
	)
	request(t, client, "DELETE", server.URL+"/api/todos/"+itoa(foreign.(Todo).ID), nil, 200, nil)
	request(t, client, "DELETE", server.URL+"/api/todos/"+itoa(foreign.(Todo).ID), nil, 404, nil)
	var state struct {
		Todos []Todo `json:"todos"`
	}
	request(t, client, "GET", server.URL+"/api/state", nil, 200, &state)
	if len(state.Todos) != 2 {
		t.Fatalf("state todos %+v", state.Todos)
	}
}

func itoa(n int64) string { return strconv.FormatInt(n, 10) }

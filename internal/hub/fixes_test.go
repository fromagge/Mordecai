package hub

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/example/switchboard/internal/node"
	"github.com/example/switchboard/internal/proto"
)

func TestMain(m *testing.M) {
	if len(os.Args) > 1 && os.Args[1] == "mcp-permission" {
		if len(os.Args) != 4 || os.Args[2] != "--socket" {
			os.Exit(2)
		}
		if err := node.ServePermissionMCP(os.Stdin, os.Stdout, os.Args[3]); err != nil {
			os.Exit(1)
		}
		return
	}
	if len(os.Args) > 1 && os.Args[1] == "--fake-claude" {
		if err := fakePermissionClaude(os.Args[2:]); err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
		return
	}
	os.Exit(m.Run())
}

func fakePermissionClaude(args []string) error {
	if len(args) == 1 && args[0] == "--version" {
		fmt.Println("fake-claude 1")
		return nil
	}
	if !strings.Contains(strings.Join(args, " "), "--permission-prompt-tool stdio") {
		return fmt.Errorf("missing stdio permission prompt")
	}
	fmt.Println(`{"type":"system","subtype":"init","session_id":"permission-cli"}`)
	scanner := bufio.NewScanner(os.Stdin)
	scanner.Buffer(make([]byte, 4096), 8<<20)
	asked := 0
	for scanner.Scan() {
		var m struct {
			Type     string          `json:"type"`
			Response json.RawMessage `json:"response"`
		}
		json.Unmarshal(scanner.Bytes(), &m)
		switch m.Type {
		case "user":
			asked++
			fmt.Printf(
				`{"type":"control_request","request_id":"req-%d",`+
					`"request":{"subtype":"can_use_tool","tool_name":"Bash",`+
					`"input":{"command":"pwd"},"tool_use_id":"t%d"}}`+"\n",
				asked,
				asked,
			)
		case "control_response":
			fmt.Printf("{\"type\":\"assistant\",\"permission_stdio\":%s}\n", m.Response)
			fmt.Println(`{"type":"result"}`)
		}
	}
	return scanner.Err()
}

func TestPersistentSlidingLogin(t *testing.T) {
	h, server, client := testHub(t)
	login(t, client, server.URL)
	req, _ := http.NewRequest("GET", server.URL, nil)
	cookies := client.Jar.Cookies(req.URL)
	if len(cookies) != 1 {
		t.Fatal("missing cookie")
	}
	token := cookies[0].Value
	var stored string
	if err := h.db.QueryRow("SELECT token_hash FROM ui_sessions").Scan(&stored); err != nil ||
		stored == token ||
		stored != tokenHash(token) {
		t.Fatalf("token storage: %s %v", stored, err)
	}
	restarted, err := New(h.Config, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer restarted.Close()
	s := httptest.NewServer(restarted.Handler())
	defer s.Close()
	oldExpiry := time.Now().Add(time.Hour).Unix()
	if _, err := h.db.Exec("UPDATE ui_sessions SET expires_at=?", oldExpiry); err != nil {
		t.Fatal(err)
	}
	request(t, client, "GET", s.URL+"/api/state", nil, 200, nil)
	var expiry int64
	if err := h.db.QueryRow("SELECT expires_at FROM ui_sessions").Scan(&expiry); err != nil ||
		expiry < time.Now().Add(29*24*time.Hour).Unix() {
		t.Fatalf("session did not slide: %d %v", expiry, err)
	}
	request(t, client, "POST", s.URL+"/api/logout", nil, 200, nil)
	client.Jar.SetCookies(req.URL, []*http.Cookie{{Name: "switchboard", Value: token, Path: "/"}})
	request(t, client, "GET", server.URL+"/api/state", nil, 401, nil)
	login(t, client, server.URL)
	h.db.Exec("UPDATE ui_sessions SET expires_at=?", time.Now().Add(-time.Second).Unix())
	request(t, client, "GET", s.URL+"/api/state", nil, 401, nil)
}

func TestDisconnectReconcileAndSleeping(t *testing.T) {
	h, _, _ := testHub(t)
	if err := h.saveProject(Project{ID: "p", Name: "P", NodeID: "laptop"}, true); err != nil {
		t.Fatal(err)
	}
	for _, id := range []string{"running", "idle", "gone"} {
		if _, err := h.db.Exec(
			`INSERT INTO sessions(id,project_id,node_id,agent,cwd,title,status)
			VALUES(?,'p','laptop','claude','/tmp',?,?)`,
			id,
			id,
			"running",
		); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := h.db.Exec(
		`INSERT INTO terminals(id,project_id,node_id,cwd,title,status)
		VALUES('term','p','laptop','/tmp','shell','open')`,
	); err != nil {
		t.Fatal(err)
	}
	if err := h.markDisconnected("laptop"); err != nil {
		t.Fatal(err)
	}
	assertStatus := func(id, want string) {
		t.Helper()
		s, err := h.session(id)
		if err != nil || s.Status != want {
			t.Fatalf("%s: %+v %v, want %s", id, s, err, want)
		}
	}
	assertStatus("running", "exited")
	var termStatus string
	h.db.QueryRow("SELECT status FROM terminals WHERE id='term'").Scan(&termStatus)
	if termStatus != "exited" {
		t.Fatal(termStatus)
	}
	if err := h.reconcile(
		"laptop",
		proto.Message{
			Sessions: []proto.LiveSession{
				{SessionID: "running", Status: "running"},
				{SessionID: "idle", Status: "idle"},
			},
			Terminals: []proto.LiveTerminal{{TermID: "term"}},
		},
	); err != nil {
		t.Fatal(err)
	}
	assertStatus("running", "running")
	assertStatus("idle", "idle")
	assertStatus("gone", "exited")
	h.db.QueryRow("SELECT status FROM terminals WHERE id='term'").Scan(&termStatus)
	if termStatus != "open" {
		t.Fatal(termStatus)
	}
	p := &peer{
		send:     make(chan proto.Message, 10),
		snapshot: map[string]int64{"session:running": 5, "term:term": 5},
	}
	if err := h.nodeMessage(
		"laptop", p, proto.Message{Type: "session.exit", SessionID: "running", Seq: 3},
	); err != nil {
		t.Fatal(err)
	}
	assertStatus("running", "running")
	if err := h.nodeMessage(
		"laptop", p, proto.Message{Type: "session.exit", SessionID: "idle", Seq: 7, Reason: "idle"},
	); err != nil {
		t.Fatal(err)
	}
	assertStatus("idle", "sleeping")
	if err := h.nodeMessage(
		"laptop", p, proto.Message{Type: "term.exit", TermID: "term", Seq: 6},
	); err != nil {
		t.Fatal(err)
	}
	var left int
	h.db.QueryRow("SELECT COUNT(*) FROM terminals WHERE id='term'").Scan(&left)
	if left != 0 {
		t.Fatal("exited terminal kept")
	}
}

func TestPermissionEndToEnd(t *testing.T) {
	h, server, client := testHub(t)
	dir := t.TempDir()
	binary, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	fake := filepath.Join(dir, "claude")
	if err := os.WriteFile(
		fake, []byte("#!/bin/sh\nexec \"$FAKE_TEST_BINARY\" --fake-claude \"$@\"\n"), 0700,
	); err != nil {
		t.Fatal(err)
	}
	n := node.New(
		node.Config{
			HubURL:       "ws" + strings.TrimPrefix(server.URL, "http") + "/node",
			NodeID:       "laptop",
			Token:        "secret",
			AllowedRoots: []string{dir},
			IdleTimeout:  "200ms",
			Agents: []node.Profile{
				{
					Name: "claude",
					Kind: "claude",
					Bin:  fake,
					Env:  map[string]string{"FAKE_TEST_BINARY": binary},
				},
			},
		},
	)
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error, 1)
	go func() { done <- n.Run(ctx) }()
	defer func() { cancel(); <-done }()
	eventually(t, func() bool { h.mu.Lock(); defer h.mu.Unlock(); return h.nodes["laptop"] != nil })
	login(t, client, server.URL)
	var project Project
	request(
		t,
		client,
		"POST",
		server.URL+"/api/projects",
		map[string]string{
			"name":                    "P",
			"node_id":                 "laptop",
			"default_agent":           "claude",
			"default_cwd":             dir,
			"default_permission_mode": "default",
			"default_model":           "fake-model",
		},
		201,
		&project,
	)
	if project.DefaultModel != "fake-model" || project.DefaultPermissionMode != "default" {
		t.Fatal(project)
	}
	request(
		t,
		client,
		"PATCH",
		server.URL+"/api/projects/"+project.ID,
		map[string]string{"default_model": "updated-model"},
		200,
		&project,
	)
	var session Session
	request(
		t,
		client,
		"POST",
		server.URL+"/api/sessions",
		map[string]string{"project_id": project.ID, "prompt": "do work"},
		201,
		&session,
	)
	if session.Model != "updated-model" || session.PermissionMode != "default" {
		t.Fatal(session)
	}
	ws := browser(t, client, server.URL)
	send(t, ws, proto.Message{Type: "sub", Stream: "session:" + session.ID})
	pending := receive(
		t,
		ws,
		func(m proto.Message) bool {
			return bytes.Contains(m.Event, []byte(`"type":"permission_request"`))
		},
	)
	var event struct {
		RequestID string `json:"request_id"`
	}
	json.Unmarshal(pending.Event, &event)
	if event.RequestID == "" {
		t.Fatal("missing request id")
	}
	h.mu.Lock()
	old := h.nodes["laptop"]
	old.cancel()
	h.mu.Unlock()
	eventually(t, func() bool {
		h.mu.Lock()
		defer h.mu.Unlock()
		return h.nodes["laptop"] != nil && h.nodes["laptop"] != old
	})
	restored, err := h.session(session.ID)
	if err != nil || restored.Status != "running" {
		t.Fatalf("live permission session lost on reconnect: %+v %v", restored, err)
	}
	ws.CloseNow()
	ws = browser(t, client, server.URL)
	send(t, ws, proto.Message{Type: "sub", Stream: "session:" + session.ID})
	replayed := receive(
		t,
		ws,
		func(m proto.Message) bool { return bytes.Contains(m.Event, []byte(event.RequestID)) },
	)
	if replayed.Seq != pending.Seq {
		t.Fatal("permission request changed on reload")
	}
	send(
		t,
		ws,
		proto.Message{
			Type:      "session.permission",
			ID:        "approve",
			SessionID: session.ID,
			RequestID: event.RequestID,
			Behavior:  "allow",
			Always:    true,
		},
	)
	response := receive(
		t,
		ws,
		func(m proto.Message) bool {
			return bytes.Contains(m.Event, []byte(`"type":"permission_response"`))
		},
	)
	if response.Seq <= pending.Seq {
		t.Fatal("permission events out of order")
	}
	receive(
		t,
		ws,
		func(m proto.Message) bool { return bytes.Contains(m.Event, []byte("updatedInput")) },
	)
	exit := receive(t, ws, func(m proto.Message) bool { return m.Type == "session.exit" })
	if exit.Reason != "idle" || exit.Code != 0 || exit.Error != "" {
		t.Fatalf("idle exit: %+v", exit)
	}
	eventually(t, func() bool { s, _ := h.session(session.ID); return s.Status == "sleeping" })
	send(
		t,
		ws,
		proto.Message{Type: "session.input", ID: "resume", SessionID: session.ID, Text: "next"},
	)
	pending = receive(
		t,
		ws,
		func(m proto.Message) bool {
			return bytes.Contains(m.Event, []byte(`"type":"permission_request"`))
		},
	)
	json.Unmarshal(pending.Event, &event)
	send(
		t,
		ws,
		proto.Message{
			Type:      "session.permission",
			ID:        "deny",
			SessionID: session.ID,
			RequestID: event.RequestID,
			Behavior:  "deny",
			Message:   "No thanks",
		},
	)
	receive(t, ws, func(m proto.Message) bool {
		return bytes.Contains(m.Event, []byte(`"type":"permission_response"`)) &&
			bytes.Contains(m.Event, []byte("No thanks"))
	})
	history, err := h.history(session.ID)
	if err != nil {
		t.Fatal(err)
	}
	requests, responses := 0, 0
	for _, item := range history {
		if bytes.Contains(item.Event, []byte(`"type":"permission_request"`)) {
			requests++
		}
		if bytes.Contains(item.Event, []byte(`"type":"permission_response"`)) {
			responses++
		}
	}
	if requests != 2 || responses != 2 {
		t.Fatalf("persisted permission events: %d requests, %d responses", requests, responses)
	}
}

func TestBackgroundTasksCount(t *testing.T) {
	h, _, _ := testHub(t)
	if err := h.saveProject(Project{ID: "p", Name: "P", NodeID: "laptop"}, true); err != nil {
		t.Fatal(err)
	}
	if _, err := h.db.Exec(
		`INSERT INTO sessions(id,project_id,node_id,agent,cwd,title,status)
		VALUES('s','p','laptop','claude','/tmp','s','running')`,
	); err != nil {
		t.Fatal(err)
	}
	p := &peer{send: make(chan proto.Message, 10), snapshot: map[string]int64{}}
	send := func(seq int64, event string) {
		t.Helper()
		h.mu.Lock()
		defer h.mu.Unlock()
		err := h.nodeMessage(
			"laptop",
			p,
			proto.Message{
				Type:      "session.event",
				SessionID: "s",
				Seq:       seq,
				Event:     json.RawMessage(event),
			},
		)
		if err != nil {
			t.Fatal(err)
		}
	}
	want := func(n int) {
		t.Helper()
		s, err := h.session("s")
		if err != nil || s.BackgroundTasks != n {
			t.Fatalf("background_tasks %d, want %d (%v)", s.BackgroundTasks, n, err)
		}
	}
	send(
		1,
		`{"type":"system","subtype":"background_tasks_changed","tasks":[`+
			`{"task_id":"a","task_type":"local_bash"},{"task_id":"b","task_type":"local_agent"}]}`,
	)
	want(2)
	send(2, `{"type":"system","subtype":"background_tasks_changed","tasks":[]}`)
	want(0)
	send(3, `{"type":"system","subtype":"background_tasks_changed","tasks":[{"task_id":"a"}]}`)
	want(1)
	send(
		4,
		`{"type":"system","subtype":"background_tasks_changed","tasks":[{"task_id":"a"},{"task_id":"b"}]}`,
	)
	want(2)
	if err := h.nodeMessage(
		"laptop", p, proto.Message{Type: "session.exit", SessionID: "s", Seq: 5, Reason: "idle"},
	); err != nil {
		t.Fatal(err)
	}
	want(0)
}

package hub

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"
	"github.com/example/switchboard/internal/node"
	"github.com/example/switchboard/internal/proto"
	"golang.org/x/crypto/bcrypt"
)

func testHub(t *testing.T) (*Hub, *httptest.Server, *http.Client) {
	t.Helper()
	hash, _ := bcrypt.GenerateFromPassword([]byte("password"), bcrypt.MinCost)
	h, err := New(
		Config{
			PasswordBcrypt: string(hash),
			DataDir:        t.TempDir(),
			Nodes:          []NodeConfig{{ID: "laptop", Token: "secret"}},
		},
		nil,
	)
	if err != nil {
		t.Fatal(err)
	}
	s := httptest.NewServer(h.Handler())
	t.Cleanup(func() { h.Close(); s.Close() })
	jar, _ := cookiejar.New(nil)
	client := &http.Client{Jar: jar, Timeout: 10 * time.Second}
	return h, s, client
}
func request(t *testing.T, c *http.Client, method, url string, body any, want int, out any) {
	t.Helper()
	var rd io.Reader
	if body != nil {
		b, err := json.Marshal(body)
		if err != nil {
			t.Fatal(err)
		}
		rd = bytes.NewReader(b)
	}
	req, _ := http.NewRequest(method, url, rd)
	req.Header.Set("Content-Type", "application/json")
	res, err := c.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	b, _ := io.ReadAll(res.Body)
	if res.StatusCode != want {
		t.Fatalf("%s %s: got %d want %d: %s", method, url, res.StatusCode, want, b)
	}
	if out != nil {
		if err = json.Unmarshal(b, out); err != nil {
			t.Fatalf("decode %s: %v", b, err)
		}
	}
}
func login(t *testing.T, c *http.Client, url string) {
	request(t, c, "POST", url+"/api/login", map[string]string{"password": "password"}, 200, nil)
}
func TestAuth(t *testing.T) {
	_, s, c := testHub(t)
	request(t, c, "GET", s.URL+"/api/state", nil, 401, nil)
	request(t, c, "POST", s.URL+"/api/login", map[string]string{"password": "wrong"}, 401, nil)
	request(t, c, "GET", s.URL+"/node", nil, 401, nil)
	login(t, c, s.URL)
	request(t, c, "GET", s.URL+"/api/state", nil, 200, nil)
	req, _ := http.NewRequest("POST", s.URL+"/api/logout", nil)
	req.Header.Set("Origin", "https://evil.example")
	res, err := c.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if res.StatusCode != 403 {
		t.Fatal("cross origin logout allowed")
	}
	req, _ = http.NewRequest(
		"POST",
		s.URL+"/api/login",
		strings.NewReader(`{"password":"password"}`),
	)
	res, err = c.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	cookies := res.Cookies()
	if len(cookies) != 1 || !cookies[0].HttpOnly || cookies[0].SameSite != http.SameSiteStrictMode {
		t.Fatal("insecure auth cookie")
	}
	request(t, c, "POST", s.URL+"/api/logout", nil, 200, nil)
	request(t, c, "GET", s.URL+"/api/state", nil, 401, nil)
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	_, resp, err := websocket.Dial(ctx, "ws"+strings.TrimPrefix(s.URL, "http")+"/api/ws", nil)
	if err == nil || resp.StatusCode != 401 {
		t.Fatal("unauthenticated browser websocket accepted")
	}
}
func eventually(t *testing.T, f func() bool) {
	t.Helper()
	deadline := time.Now().Add(12 * time.Second)
	for time.Now().Before(deadline) {
		if f() {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatal("condition did not become true")
}
func browser(t *testing.T, c *http.Client, url string) *websocket.Conn {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	ws, _, err := websocket.Dial(
		ctx,
		"ws"+strings.TrimPrefix(url, "http")+"/api/ws",
		&websocket.DialOptions{HTTPClient: c},
	)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { ws.CloseNow() })
	return ws
}
func send(t *testing.T, c *websocket.Conn, m proto.Message) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := c.Write(ctx, websocket.MessageText, proto.Raw(m)); err != nil {
		t.Fatal(err)
	}
}
func receive(t *testing.T, c *websocket.Conn, predicate func(proto.Message) bool) proto.Message {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	for {
		_, b, err := c.Read(ctx)
		if err != nil {
			t.Fatal(err)
		}
		var m proto.Message
		if err = json.Unmarshal(b, &m); err != nil {
			t.Fatal(err)
		}
		if predicate(m) {
			return m
		}
	}
}
func TestEndToEnd(t *testing.T) {
	h, s, c := testHub(t)
	dir := t.TempDir()
	argsFile := filepath.Join(dir, "args")
	fake := filepath.Join(dir, "claude")
	script := `#!/bin/sh
if [ "$1" = "terminal-test" ]; then
printf '%s\n' "$2"; if [ "$3" = "wait" ]; then read answer; fi; exit; fi
printf '%s\n' "$@" >> "$ARGS_FILE"
printf '%s\n' '{"type":"system","subtype":"init","session_id":"cli-123","model":"fake"}'
while IFS= read -r line; do
 printf '%s\n' "$line"
 printf '%s\n' '{"type":"assistant","message":{"content":[{"type":"text","text":"hello"}]}}'
 printf '%s\n' '{"type":"result","total_cost_usd":0}'
 printf '%s\n' 'fake stderr' >&2
done
`
	if err := os.WriteFile(fake, []byte(script), 0700); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error, 1)
	n := node.New(
		node.Config{
			HubURL:       "ws" + strings.TrimPrefix(s.URL, "http") + "/node",
			NodeID:       "laptop",
			Token:        "secret",
			AllowedRoots: []string{dir},
			Agents: []node.Profile{
				{
					Name: "claude",
					Kind: "claude",
					Bin:  fake,
					Env:  map[string]string{"ARGS_FILE": argsFile},
				},
			},
		},
	)
	go func() { done <- n.Run(ctx) }()
	defer func() {
		cancel()
		select {
		case <-done:
		case <-time.After(5 * time.Second):
			t.Error("node failed to stop")
		}
	}()
	eventually(t, func() bool { h.mu.Lock(); defer h.mu.Unlock(); return h.nodes["laptop"] != nil })
	login(t, c, s.URL)
	var project Project
	request(
		t,
		c,
		"POST",
		s.URL+"/api/projects",
		map[string]any{
			"name":          "Job",
			"node_id":       "laptop",
			"default_agent": "claude",
			"default_cwd":   dir,
		},
		201,
		&project,
	)
	request(
		t,
		c,
		"PUT",
		s.URL+"/api/projects/"+project.ID+"/notes",
		map[string]string{"notes_md": "project memory"},
		200,
		nil,
	)
	var session Session
	request(
		t,
		c,
		"POST",
		s.URL+"/api/sessions",
		map[string]any{
			"project_id":      project.ID,
			"prompt":          "first turn",
			"model":           "fake",
			"permission_mode": "default",
		},
		201,
		&session,
	)
	ws := browser(t, c, s.URL)
	send(t, ws, proto.Message{Type: "sub", Stream: "session:" + session.ID})
	receive(t, ws, func(m proto.Message) bool {
		return m.Type == "session.event" && bytes.Contains(m.Event, []byte("first turn"))
	})
	send(
		t,
		ws,
		proto.Message{
			Type:      "session.input",
			SessionID: session.ID,
			Text:      "second turn",
			ID:        "input",
		},
	)
	receive(t, ws, func(m proto.Message) bool {
		return m.Type == "session.event" && bytes.Contains(m.Event, []byte("second turn"))
	})
	h.mu.Lock()
	old := h.nodes["laptop"]
	old.cancel()
	h.mu.Unlock()
	eventually(t, func() bool {
		h.mu.Lock()
		defer h.mu.Unlock()
		return h.nodes["laptop"] != nil && h.nodes["laptop"] != old
	})
	send(
		t,
		ws,
		proto.Message{
			Type:      "session.input",
			SessionID: session.ID,
			Text:      "after reconnect",
			ID:        "reconnect",
		},
	)
	receive(t, ws, func(m proto.Message) bool {
		return m.Type == "session.event" && bytes.Contains(m.Event, []byte("after reconnect"))
	})
	send(t, ws, proto.Message{Type: "session.stop", SessionID: session.ID, ID: "stop"})
	receive(t, ws, func(m proto.Message) bool { return m.Type == "session.exit" })
	send(
		t,
		ws,
		proto.Message{
			Type:      "session.input",
			SessionID: session.ID,
			Text:      "resumed turn",
			ID:        "resume",
		},
	)
	receive(t, ws, func(m proto.Message) bool {
		return m.Type == "session.event" && bytes.Contains(m.Event, []byte("resumed turn"))
	})
	eventually(t, func() bool {
		args, _ := os.ReadFile(argsFile)
		return strings.Contains(string(args), "--resume\ncli-123")
	})
	args, err := os.ReadFile(argsFile)
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{
		"--resume\ncli-123",
		"--append-system-prompt\nproject memory",
		"--model\nfake",
		"--permission-mode\ndefault",
	} {
		if !strings.Contains(string(args), want) {
			t.Fatalf("missing args %q in %s", want, args)
		}
	}
	var events []proto.Message
	request(t, c, "GET", s.URL+"/api/sessions/"+session.ID+"/events", nil, 200, &events)
	if len(events) < 10 {
		t.Fatalf("missing persisted turns: %d", len(events))
	}
	for i, e := range events {
		if i > 0 && e.Seq <= events[i-1].Seq {
			t.Fatal("events out of order")
		}
	}
	h.mu.Lock()
	before := len(events)
	err = h.nodeMessage("laptop", h.nodes["laptop"], events[0])
	h.mu.Unlock()
	if err != nil {
		t.Fatal(err)
	}
	history, err := h.history(session.ID)
	if err != nil || len(history) < before {
		t.Fatal("history damaged")
	}
	var count int
	h.db.QueryRow(
		"SELECT count(*) FROM session_events WHERE session_id=? AND seq=?",
		session.ID,
		events[0].Seq,
	).
		Scan(&count)
	if count != 1 {
		t.Fatal("duplicate persisted")
	}
	replay := browser(t, c, s.URL)
	send(t, replay, proto.Message{Type: "sub", Stream: "session:" + session.ID})
	for _, want := range events {
		got := receive(t, replay, func(m proto.Message) bool { return m.Type == "session.event" })
		if got.Seq != want.Seq || !bytes.Equal(got.Event, want.Event) {
			t.Fatalf("replay differs at %d", want.Seq)
		}
	}
	cancel()
	select {
	case <-done:
	case <-time.After(5 * time.Second):
		t.Fatal("old node did not stop")
	}
	ctx, cancel = context.WithCancel(context.Background())
	defer cancel()
	done = make(chan error, 1)
	n = node.New(n.Config)
	h.mu.Lock()
	previous := h.nodes["laptop"]
	h.mu.Unlock()
	go func() { done <- n.Run(ctx) }()
	eventually(t, func() bool {
		h.mu.Lock()
		defer h.mu.Unlock()
		return h.nodes["laptop"] != nil && h.nodes["laptop"] != previous
	})
	send(
		t,
		ws,
		proto.Message{
			Type:      "session.input",
			ID:        "reboot",
			SessionID: session.ID,
			Text:      "after daemon reboot",
		},
	)
	rebootEvent := receive(t, ws, func(m proto.Message) bool {
		return m.Type == "session.event" && bytes.Contains(m.Event, []byte("after daemon reboot"))
	})
	if rebootEvent.Seq <= events[len(events)-1].Seq {
		t.Fatal("sequence reset after daemon reboot")
	}
	termID := "terminal-test"
	send(t, ws, proto.Message{Type: "sub", Stream: "term:" + termID})
	send(
		t,
		ws,
		proto.Message{
			Type:      "term.open",
			ID:        "term",
			TermID:    termID,
			ProjectID: project.ID,
			Cmd:       []string{fake, "terminal-test", "terminal-ok"},
			Cols:      80,
			Rows:      24,
		},
	)
	output := receive(t, ws, func(m proto.Message) bool { return m.Type == "term.output" })
	decoded, _ := base64.StdEncoding.DecodeString(output.DataB64)
	if !bytes.Contains(decoded, []byte("terminal-ok")) {
		t.Fatalf("terminal output: %q", decoded)
	}
	receive(t, ws, func(m proto.Message) bool { return m.Type == "term.exit" })
	gone := func(id string) bool {
		var n int
		h.db.QueryRow("SELECT COUNT(*) FROM terminals WHERE id=?", id).Scan(&n)
		return n == 0
	}
	eventually(t, func() bool { return gone(termID) })
	termID = "terminal-live"
	send(t, ws, proto.Message{Type: "sub", Stream: "term:" + termID})
	send(
		t,
		ws,
		proto.Message{
			Type:      "term.open",
			ID:        "live-term",
			TermID:    termID,
			ProjectID: project.ID,
			Cmd:       []string{fake, "terminal-test", "terminal-live", "wait"},
		},
	)
	receive(t, ws, func(m proto.Message) bool { return m.Type == "term.output" })
	h.mu.Lock()
	old = h.nodes["laptop"]
	old.cancel()
	h.mu.Unlock()
	eventually(t, func() bool {
		h.mu.Lock()
		defer h.mu.Unlock()
		return h.nodes["laptop"] != nil && h.nodes["laptop"] != old
	})
	var liveStatus string
	if err := h.db.QueryRow(
		"SELECT status FROM terminals WHERE id=?",
		termID,
	).Scan(&liveStatus); err != nil ||
		liveStatus != "open" {
		t.Fatalf("live terminal lost on reconnect: %s %v", liveStatus, err)
	}
	send(t, ws, proto.Message{Type: "term.close", ID: "close-live", TermID: termID})
	receive(t, ws, func(m proto.Message) bool { return m.Type == "term.exit" })
	eventually(t, func() bool { return gone(termID) })
	var result map[string]any
	request(
		t,
		c,
		"POST",
		fmt.Sprintf("%s/api/nodes/laptop/rpc", s.URL),
		map[string]any{
			"method": "fs.write",
			"params": map[string]string{
				"path":    filepath.Join(dir, "memory.md"),
				"content": "memory",
			},
		},
		200,
		&result,
	)
	request(
		t,
		c,
		"POST",
		s.URL+"/api/nodes/laptop/rpc",
		map[string]any{
			"method": "fs.read",
			"params": map[string]string{"path": filepath.Join(dir, "memory.md")},
		},
		200,
		&result,
	)
	if result["content"] != "memory" {
		t.Fatal("fs RPC failed")
	}
}

func TestStoreReopen(t *testing.T) {
	hash, _ := bcrypt.GenerateFromPassword([]byte("password"), bcrypt.MinCost)
	config := Config{
		PasswordBcrypt: string(hash),
		DataDir:        t.TempDir(),
		Nodes:          []NodeConfig{{ID: "laptop", Token: "secret"}},
	}
	h, err := New(config, nil)
	if err != nil {
		t.Fatal(err)
	}
	if err = h.saveProject(Project{ID: "p", Name: "job", NodeID: "laptop"}, true); err != nil {
		t.Fatal(err)
	}
	_, err = h.db.Exec(
		`INSERT INTO sessions(id,project_id,node_id,agent,cwd,title,status)
		VALUES('s','p','laptop','claude','/tmp','saved','running')`,
	)
	if err != nil {
		t.Fatal(err)
	}
	p := &peer{send: make(chan proto.Message, 10)}
	event := proto.Message{
		Type:      "session.event",
		SessionID: "s",
		Seq:       1,
		Event: proto.Raw(
			map[string]string{"type": "system", "subtype": "init", "session_id": "saved-cli"},
		),
	}
	if err = h.nodeMessage("laptop", p, event); err != nil {
		t.Fatal(err)
	}
	if err = h.Close(); err != nil {
		t.Fatal(err)
	}
	h, err = New(config, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer h.Close()
	s, err := h.session("s")
	if err != nil || s.CLISessionID != "saved-cli" || s.Status != "exited" {
		t.Fatalf("metadata lost across hub restart: %+v %v", s, err)
	}
	events, err := h.history("s")
	if err != nil || len(events) != 1 || string(events[0].Event) != string(event.Event) {
		t.Fatalf("history lost across hub restart: %+v %v", events, err)
	}
}

func TestNodeFeatures(t *testing.T) {
	h, server, client := testHub(t)
	login(t, client, server.URL)
	ws := browser(t, client, server.URL)
	checkStatus := func(conn *websocket.Conn, online bool, features []string) {
		t.Helper()
		m := receive(t, conn, func(m proto.Message) bool { return m.Type == "node.status" })
		if m.NodeID != "laptop" || m.Online != online || !reflect.DeepEqual(m.Features, features) {
			t.Fatalf(
				"unexpected node status: %+v, want online=%v features=%#v",
				m,
				online,
				features,
			)
		}
	}
	checkState := func(url string, online bool, features []string) {
		t.Helper()
		var state struct {
			Nodes []struct {
				ID       string   `json:"id"`
				Online   bool     `json:"online"`
				Features []string `json:"features"`
			} `json:"nodes"`
		}
		request(t, client, "GET", url+"/api/state", nil, 200, &state)
		if len(state.Nodes) != 1 || state.Nodes[0].ID != "laptop" ||
			state.Nodes[0].Online != online ||
			!reflect.DeepEqual(state.Nodes[0].Features, features) {
			t.Fatalf(
				"unexpected state nodes: %+v, want online=%v features=%#v",
				state.Nodes,
				online,
				features,
			)
		}
	}
	checkState(server.URL, false, []string{})
	send(t, ws, proto.Message{Type: "sub", Stream: "nodes"})
	checkStatus(ws, false, []string{})
	for _, advertised := range [][]string{{"jira"}, nil, {}} {
		want := advertised
		if want == nil {
			want = []string{}
		}
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		conn, _, err := websocket.Dial(
			ctx,
			"ws"+strings.TrimPrefix(server.URL, "http")+"/node",
			&websocket.DialOptions{HTTPHeader: http.Header{"Authorization": {"Bearer secret"}}},
		)
		cancel()
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { conn.CloseNow() })
		send(t, conn, proto.Message{Type: "hello", NodeID: "laptop", Features: advertised})
		checkStatus(ws, true, want)
		checkState(server.URL, true, want)
		snapshot := browser(t, client, server.URL)
		send(t, snapshot, proto.Message{Type: "sub", Stream: "nodes"})
		checkStatus(snapshot, true, want)
		snapshot.CloseNow()
		conn.CloseNow()
		checkStatus(ws, false, want)
		checkState(server.URL, false, want)
		reopened, err := New(h.Config, nil)
		if err != nil {
			t.Fatal(err)
		}
		persisted := httptest.NewServer(reopened.Handler())
		login(t, client, persisted.URL)
		checkState(persisted.URL, false, want)
		offline := browser(t, client, persisted.URL)
		send(t, offline, proto.Message{Type: "sub", Stream: "nodes"})
		checkStatus(offline, false, want)
		offline.CloseNow()
		reopened.Close()
		persisted.Close()
	}
}

func TestNodeFeaturesMigration(t *testing.T) {
	dir := t.TempDir()
	db, err := sql.Open("sqlite", filepath.Join(dir, "switchboard.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	core, err := migrations.ReadFile("migrations/001_core.sql")
	if err != nil {
		t.Fatal(err)
	}
	if _, err = db.Exec(string(core)); err != nil {
		t.Fatal(err)
	}
	if _, err = db.Exec(
		`CREATE TABLE schema_migrations (name TEXT PRIMARY KEY);
		INSERT INTO schema_migrations VALUES('001_core.sql');
		INSERT INTO nodes(id,hostname) VALUES('laptop','legacy-host')`,
	); err != nil {
		t.Fatal(err)
	}
	if err = db.Close(); err != nil {
		t.Fatal(err)
	}
	migrated, err := openDB(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer migrated.Close()
	h := &Hub{db: migrated, Config: Config{Nodes: []NodeConfig{{ID: "laptop"}}}}
	state, err := h.state()
	if err != nil {
		t.Fatal(err)
	}
	nodes := state.(map[string]any)["nodes"].([]map[string]any)
	if len(nodes) != 1 || nodes[0]["hostname"] != "legacy-host" ||
		string(nodes[0]["features"].(json.RawMessage)) != "[]" {
		t.Fatalf("unexpected migrated nodes: %+v", nodes)
	}
	status, err := h.nodeStatus("laptop")
	if err != nil || status.Online || !reflect.DeepEqual(status.Features, []string{}) {
		t.Fatalf("unexpected migrated status: %+v, %v", status, err)
	}
}

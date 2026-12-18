package hub

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/example/switchboard/internal/proto"
)

func TestImageValidation(t *testing.T) {
	good := proto.Image{MediaType: "image/png", DataB64: "aGk="}
	for _, images := range [][]proto.Image{{good}, {}, {good, good, good, good, good}} {
		if err := validateImages(images); err != nil {
			t.Fatal(err)
		}
	}
	tooBig := base64.StdEncoding.EncodeToString(make([]byte, (5<<20)+1))
	for _, images := range [][]proto.Image{
		{{MediaType: "text/plain", DataB64: "aGk="}},
		{{MediaType: "image/png", DataB64: "!"}},
		{{MediaType: "image/png"}},
		{good, good, good, good, good, good},
		{{MediaType: "image/png", DataB64: tooBig}},
	} {
		if validateImages(images) == nil {
			t.Fatal("accepted invalid images")
		}
	}
	if len(
		proto.Raw(
			proto.Message{
				Images: []proto.Image{
					{DataB64: strings.Repeat("A", base64.StdEncoding.EncodedLen(5<<20))},
					{DataB64: strings.Repeat("A", base64.StdEncoding.EncodedLen(5<<20))},
					{DataB64: strings.Repeat("A", base64.StdEncoding.EncodedLen(5<<20))},
					{DataB64: strings.Repeat("A", base64.StdEncoding.EncodedLen(5<<20))},
					{DataB64: strings.Repeat("A", base64.StdEncoding.EncodedLen(5<<20))},
				},
			},
		),
	) > proto.MaxFrameSize {
		t.Fatal("frame too small")
	}
}

func TestStoredImages(t *testing.T) {
	h := metadataHub(t)
	h.Config.DataDir = t.TempDir()
	raw := json.RawMessage(
		`{"type":"user","message":{"role":"user","content":[` +
			`{"type":"image","source":{"type":"base64","media_type":"image/png","data":"aGk="}},` +
			`{"type":"text","text":"hello"}]}}`,
	)
	stored, err := h.storeEventImages(raw)
	if err != nil {
		t.Fatal(err)
	}
	sum := sha256.Sum256([]byte("hi"))
	id := hex.EncodeToString(sum[:])
	if bytes.Contains(stored, []byte("aGk=")) || !bytes.Contains(stored, []byte(id)) ||
		!bytes.Contains(stored, []byte("hello")) {
		t.Fatalf("stored: %s", stored)
	}
	b, err := os.ReadFile(filepath.Join(h.Config.DataDir, "images", id))
	if err != nil || string(b) != "hi" {
		t.Fatalf("bytes %s, %v", b, err)
	}
	again, err := h.storeEventImages(stored)
	if err != nil || !bytes.Equal(again, stored) {
		t.Fatal("stored replay changed")
	}
	recorder := httptest.NewRecorder()
	h.Handler().ServeHTTP(recorder, httptest.NewRequest("GET", "/api/images/"+id, nil))
	if recorder.Code != 401 {
		t.Fatal("unauthenticated image served")
	}
	recorder = httptest.NewRecorder()
	h.api(recorder, httptest.NewRequest("GET", "/api/images/"+id, nil))
	if recorder.Code != 200 || recorder.Header().Get("Content-Type") != "image/png" ||
		recorder.Body.String() != "hi" {
		t.Fatalf("image: %+v", recorder)
	}
	recorder = httptest.NewRecorder()
	h.api(recorder, httptest.NewRequest("GET", "/api/images/invalid", nil))
	if recorder.Code != 404 {
		t.Fatal(recorder.Code)
	}
}

func TestTUIHandoff(t *testing.T) {
	h := metadataHub(t)
	metadataExec(
		t,
		h.db,
		"UPDATE sessions SET cli_session_id='cli-id',title='Chat',status='idle' WHERE id='s'",
	)
	metadataExec(
		t,
		h.db,
		"INSERT INTO nodes(id,agents) VALUES('laptop',?)",
		string(proto.Raw([]proto.Agent{{Name: "claude", Bin: "/fake/claude"}})),
	)
	metadataExec(t, h.db, "UPDATE sessions SET agent='claude' WHERE id='s'")
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	p := &peer{
		send:    make(chan proto.Message, 10),
		pending: map[string]chan proto.Message{},
		done:    ctx.Done(),
		cancel:  cancel,
	}
	h.nodes = map[string]*peer{"laptop": p}
	h.browsers = map[*peer]bool{}
	defer func() { h.mu.Lock(); delete(h.nodes, "laptop"); h.mu.Unlock() }()
	commands := make(chan proto.Message, 2)
	go func() {
		for {
			select {
			case m := <-p.send:
				if m.ID == "" {
					continue
				}
				commands <- m
				h.mu.Lock()
				h.nodeMessage(
					"laptop",
					p,
					proto.Message{
						Type:   "reply",
						ID:     m.ID,
						OK:     true,
						Result: proto.Raw(map[string]int64{"seq": 2}),
					},
				)
				h.mu.Unlock()
			case <-ctx.Done():
				return
			}
		}
	}()
	_, err := h.command(ctx, proto.Message{Type: "term.open", TermID: "tui", ResumeSessionID: "s"})
	if err != nil {
		t.Fatal(err)
	}
	stop, open := <-commands, <-commands
	if stop.Type != "session.stop" || open.Type != "term.open" || open.Agent != "claude" ||
		strings.Join(open.Cmd, " ") != "/fake/claude --resume cli-id" ||
		open.Title != "TUI · Chat" {
		t.Fatalf("commands: %+v %+v", stop, open)
	}
	s, _ := h.session("s")
	if s.Status != "tui" {
		t.Fatal(s.Status)
	}
	blocked := proto.Message{Type: "session.input", SessionID: "s", Text: "blocked"}
	if _, err = h.command(ctx, blocked); err == nil {
		t.Fatal("input accepted during TUI")
	}
	h.mu.Lock()
	err = h.nodeMessage(
		"laptop",
		p,
		proto.Message{Type: "session.exit", SessionID: "s", Reason: "tui", Seq: 1},
	)
	h.mu.Unlock()
	if err != nil {
		t.Fatal(err)
	}
	s, _ = h.session("s")
	if s.Status != "tui" {
		t.Fatal("stream exit overwrote TUI")
	}
	h.mu.Lock()
	err = h.nodeMessage("laptop", p, proto.Message{Type: "term.exit", TermID: "tui", Seq: 1})
	h.mu.Unlock()
	if err != nil {
		t.Fatal(err)
	}
	s, _ = h.session("s")
	if s.Status != "sleeping" {
		t.Fatal(s.Status)
	}
	h.mu.Lock()
	err = h.nodeMessage(
		"laptop",
		p,
		proto.Message{
			Type:      "session.event",
			SessionID: "s",
			Seq:       2,
			Event:     proto.Raw(map[string]string{"type": "result"}),
		},
	)
	h.mu.Unlock()
	if err != nil {
		t.Fatal(err)
	}
	s, _ = h.session("s")
	if s.Status != "sleeping" {
		t.Fatal("late result overwrote sleeping")
	}
	var left int
	h.db.QueryRow("SELECT COUNT(*) FROM terminals WHERE id='tui'").Scan(&left)
	if left != 0 {
		t.Fatal("exited TUI terminal kept")
	}
	metadataExec(t, h.db, "UPDATE sessions SET status='sleeping',cli_session_id='' WHERE id='s'")
	if _, err = h.command(ctx, proto.Message{Type: "term.open", ResumeSessionID: "s"}); err == nil {
		t.Fatal("missing resume ID accepted")
	}
}

func TestImageRequests(t *testing.T) {
	h := metadataHub(t)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	p := &peer{
		send:    make(chan proto.Message, 10),
		pending: map[string]chan proto.Message{},
		done:    ctx.Done(),
		cancel:  cancel,
	}
	h.nodes = map[string]*peer{"laptop": p}
	h.browsers = map[*peer]bool{}
	commands := make(chan proto.Message, 10)
	go func() {
		for {
			select {
			case m := <-p.send:
				if m.ID == "" {
					continue
				}
				commands <- m
				h.mu.Lock()
				h.nodeMessage("laptop", p, proto.Message{Type: "reply", ID: m.ID, OK: true})
				h.mu.Unlock()
			case <-ctx.Done():
				return
			}
		}
	}()
	image := proto.Image{MediaType: "image/webp", DataB64: "aGk="}
	recorder := httptest.NewRecorder()
	body := proto.Raw(
		map[string]any{"project_id": "p", "prompt": "new", "images": []proto.Image{image}},
	)
	h.api(recorder, httptest.NewRequest("POST", "/api/sessions", bytes.NewReader(body)))
	if recorder.Code != 201 {
		t.Fatal(recorder.Body.String())
	}
	start := <-commands
	if start.Type != "session.start" || len(start.Images) != 1 || start.Images[0] != image {
		t.Fatalf("start: %+v", start)
	}
	metadataExec(t, h.db, "UPDATE sessions SET status='idle' WHERE id='s'")
	withImage := proto.Message{Type: "session.input", SessionID: "s", Images: []proto.Image{image}}
	if _, err := h.command(ctx, withImage); err != nil {
		t.Fatal(err)
	}
	input := <-commands
	if input.Type != "session.input" || len(input.Images) != 1 || input.Images[0] != image {
		t.Fatalf("input: %+v", input)
	}
	metadataExec(
		t,
		h.db,
		"UPDATE sessions SET status='sleeping',cli_session_id='resume-me' WHERE id='s'",
	)
	withImage = proto.Message{Type: "session.input", SessionID: "s", Images: []proto.Image{image}}
	if _, err := h.command(ctx, withImage); err != nil {
		t.Fatal(err)
	}
	resumed := <-commands
	if resumed.Type != "session.start" || resumed.ResumeID != "resume-me" ||
		len(resumed.Images) != 1 {
		t.Fatalf("resume: %+v", resumed)
	}
	invalid := []proto.Image{{MediaType: "application/pdf", DataB64: "aGk="}}
	withInvalid := proto.Message{Type: "session.input", SessionID: "s", Images: invalid}
	if _, err := h.command(ctx, withInvalid); err == nil {
		t.Fatal("invalid WS images accepted")
	}
	recorder = httptest.NewRecorder()
	h.api(
		recorder,
		httptest.NewRequest(
			"POST",
			"/api/sessions",
			bytes.NewReader(proto.Raw(map[string]any{"project_id": "p", "images": invalid})),
		),
	)
	if recorder.Code != http.StatusBadRequest {
		t.Fatal("invalid POST images accepted")
	}
	select {
	case <-commands:
		t.Fatal("invalid images forwarded")
	default:
	}
	h.Config.DataDir = t.TempDir()
	browser := &peer{
		send:   make(chan proto.Message, 10),
		subs:   map[string]bool{"session:s": true},
		cancel: func() {},
	}
	h.browsers[browser] = true
	raw := json.RawMessage(
		`{"type":"user","message":{"content":[{"type":"image",` +
			`"source":{"type":"base64","media_type":"image/webp","data":"aGk="}}]}}`,
	)
	h.mu.Lock()
	err := h.nodeMessage(
		"laptop",
		p,
		proto.Message{Type: "session.event", SessionID: "s", Seq: 1, Event: raw},
	)
	h.mu.Unlock()
	if err != nil {
		t.Fatal(err)
	}
	history, err := h.history("s")
	if err != nil {
		t.Fatal(err)
	}
	if len(history) != 1 || bytes.Contains(history[0].Event, []byte("aGk=")) ||
		!bytes.Contains(history[0].Event, []byte(`"stored"`)) {
		t.Fatalf("history: %+v", history)
	}
	delivered := <-browser.send
	if !bytes.Equal(delivered.Event, history[0].Event) {
		t.Fatal("fanout differs from sanitized history")
	}
	h.mu.Lock()
	delete(h.nodes, "laptop")
	h.mu.Unlock()
}

func TestSharedMediaIsStoredListedAndServed(t *testing.T) {
	h := metadataHub(t)
	h.Config.DataDir = t.TempDir()
	video := base64.StdEncoding.EncodeToString([]byte("fake mp4 bytes"))
	stored, err := h.storeEventImages(
		json.RawMessage(
			`{"type":"switchboard_media","caption":"repro","name":"clip.mp4",` +
				`"media":[{"type":"video","source":{"type":"base64","media_type":"video/mp4",` +
				`"data":"` + video + `"}}]}`,
		),
	)
	if err != nil {
		t.Fatal(err)
	}
	sum := sha256.Sum256([]byte("fake mp4 bytes"))
	id := hex.EncodeToString(sum[:])
	if bytes.Contains(stored, []byte(video)) || !bytes.Contains(stored, []byte(`"id":"`+id+`"`)) ||
		!bytes.Contains(stored, []byte(`"caption":"repro"`)) {
		t.Fatalf("stored: %s", stored)
	}
	metadataExec(
		t,
		h.db,
		"INSERT INTO session_events(session_id,seq,json) "+
			"VALUES('s',4,?),('s',5,'{\"type\":\"assistant\"}')",
		string(stored),
	)
	recorder := httptest.NewRecorder()
	h.api(recorder, httptest.NewRequest("GET", "/api/sessions/s/media", nil))
	if recorder.Code != 200 || !strings.Contains(recorder.Body.String(), `"seq":4`) ||
		strings.Contains(recorder.Body.String(), `"seq":5`) {
		t.Fatalf("media list: %d %s", recorder.Code, recorder.Body.String())
	}
	recorder = httptest.NewRecorder()
	req := httptest.NewRequest("GET", "/api/images/"+id, nil)
	req.Header.Set("Range", "bytes=0-3")
	h.api(recorder, req)
	if recorder.Code != 206 || recorder.Header().Get("Content-Type") != "video/mp4" ||
		recorder.Body.String() != "fake" {
		t.Fatalf(
			"video range: %d %q %q",
			recorder.Code,
			recorder.Header().Get("Content-Type"),
			recorder.Body.String(),
		)
	}
	if h.cleanupImages() != nil {
		t.Fatal("cleanup failed")
	}
	if _, err = os.Stat(filepath.Join(h.Config.DataDir, "images", id)); err != nil {
		t.Fatal("cleanup removed a shared video still in a chat")
	}
	for _, bad := range []string{
		`{"type":"switchboard_media","media":[{"type":"video",` +
			`"source":{"type":"base64","media_type":"text/html","data":"aGk="}}]}`,
		`{"type":"switchboard_media","media":[{"type":"image",` +
			`"source":{"type":"base64","media_type":"image/png","data":"` +
			base64.StdEncoding.EncodeToString(make([]byte, 5<<20+1)) + `"}}]}`,
		`{"type":"switchboard_media","media":"nope"}`,
	} {
		out, err := h.storeEventImages(json.RawMessage(bad))
		if err != nil || !bytes.Contains(out, []byte(`"type":"stderr"`)) {
			t.Fatalf("bad media must become a visible error, not a rejected frame: %s %v", out, err)
		}
	}
}

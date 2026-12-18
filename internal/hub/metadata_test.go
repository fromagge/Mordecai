package hub

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/example/switchboard/internal/proto"
)

func pushHub(t *testing.T) (*Hub, *peer, *peer) {
	t.Helper()
	h := metadataHub(t)
	subscribed := &peer{send: make(chan proto.Message, 64), subs: map[string]bool{"sessions": true}}
	other := &peer{
		send: make(chan proto.Message, 64),
		subs: map[string]bool{"session:s": true, "nodes": true},
	}
	h.browsers = map[*peer]bool{subscribed: true, other: true}
	t.Cleanup(func() {
		h.mu.Lock()
		defer h.mu.Unlock()
		h.closed = true
		for _, push := range h.metadata {
			if push.timer != nil {
				push.timer.Stop()
			}
		}
	})
	return h, subscribed, other
}

func nextMetadata(t *testing.T, p *peer) proto.Message {
	t.Helper()
	select {
	case m := <-p.send:
		return m
	case <-time.After(2 * time.Second):
		t.Fatal("missing metadata push")
		return proto.Message{}
	}
}

func noMetadata(t *testing.T, p *peer) {
	t.Helper()
	select {
	case m := <-p.send:
		t.Fatalf("unexpected push: %s", proto.Raw(m))
	case <-time.After(metadataInterval + 40*time.Millisecond):
	}
}

func checkMetadataRow(t *testing.T, h *Hub, m proto.Message, terminal bool, id string) {
	t.Helper()
	state, err := h.state()
	if err != nil {
		t.Fatal(err)
	}
	rows := state.(map[string]any)
	var want, got json.RawMessage
	if terminal {
		want = proto.Raw(rows["terminals"].([]Terminal)[0])
		got = m.Terminal
		if m.Type != "terminal.updated" {
			t.Fatal(m.Type)
		}
	} else {
		want = proto.Raw(rows["sessions"].([]Session)[0])
		got = m.Session
		if m.Type != "session.updated" {
			t.Fatal(m.Type)
		}
	}
	if string(got) != string(want) {
		t.Fatalf("push %s != state %s for %s", got, want, id)
	}
	if m.StreamName() != "sessions" {
		t.Fatal("incorrect metadata stream")
	}
}

func TestMetadataPushPatchAndCoalescing(t *testing.T) {
	h, p, other := pushHub(t)
	patch := func(body string) {
		t.Helper()
		w := httptest.NewRecorder()
		h.api(w, httptest.NewRequest(http.MethodPatch, "/api/sessions/s", strings.NewReader(body)))
		if w.Code != 200 {
			t.Fatal(w.Body.String())
		}
	}
	patch(`{"title":"first"}`)
	patch(`{"title":"latest","archived":true}`)
	first := nextMetadata(t, p)
	checkMetadataRow(t, h, first, false, "s")
	started := time.Now()
	patch(`{"title":"middle"}`)
	patch(`{"title":"final"}`)
	second := nextMetadata(t, p)
	if time.Since(started) < metadataInterval-10*time.Millisecond {
		t.Fatal("metadata pushes were not throttled")
	}
	checkMetadataRow(t, h, second, false, "s")
	patch(`{"title":"final","archived":true}`)
	noMetadata(t, p)
	noMetadata(t, other)
	h.mu.Lock()
	delete(p.subs, "sessions")
	h.mu.Unlock()
	patch(`{"title":"unsubscribed"}`)
	noMetadata(t, p)
}

func TestMetadataPushEventsAndLifecycle(t *testing.T) {
	h, p, _ := pushHub(t)
	node := &peer{send: make(chan proto.Message, 64)}
	emit := func(seq int64, event string) {
		t.Helper()
		h.mu.Lock()
		err := h.nodeMessage(
			"laptop",
			node,
			proto.Message{
				Type:      "session.event",
				SessionID: "s",
				Seq:       seq,
				Event:     json.RawMessage(event),
			},
		)
		h.mu.Unlock()
		if err != nil {
			t.Fatal(err)
		}
	}
	emit(1, `{"type":"system","subtype":"init","session_id":"cli-id"}`)
	emit(2, `{"type":"permission_request","request_id":"a"}`)
	emit(3, `{"type":"result","total_cost_usd":1.25}`)
	checkMetadataRow(t, h, nextMetadata(t, p), false, "s")
	if _, err := h.execMetadata(
		false,
		"s",
		"UPDATE sessions SET updated_at='2099-01-01T00:00:00Z',status='running' WHERE id='s'",
	); err != nil {
		t.Fatal(err)
	}
	nextMetadata(t, p)
	emit(4, `{"type":"system","subtype":"thinking_tokens"}`)
	emit(5, `{"type":"stream_event","event":{"type":"content_block_delta"}}`)
	emit(6, `{"type":"assistant","message":{"content":"hello"}}`)
	noMetadata(t, p)
	emit(7, `{"type":"permission_response","request_id":"a"}`)
	checkMetadataRow(t, h, nextMetadata(t, p), false, "s")
	emit(7, `{"type":"permission_response","request_id":"a"}`)
	noMetadata(t, p)
	h.mu.Lock()
	err := h.markDisconnected("laptop")
	h.mu.Unlock()
	if err != nil {
		t.Fatal(err)
	}
	checkMetadataRow(t, h, nextMetadata(t, p), false, "s")
	h.mu.Lock()
	err = h.reconcile(
		"laptop",
		proto.Message{Sessions: []proto.LiveSession{{SessionID: "s", Status: "idle"}}},
	)
	h.mu.Unlock()
	if err != nil {
		t.Fatal(err)
	}
	checkMetadataRow(t, h, nextMetadata(t, p), false, "s")
}

func TestMetadataPushCreationAndTerminal(t *testing.T) {
	h, p, _ := pushHub(t)
	w := httptest.NewRecorder()
	h.api(
		w,
		httptest.NewRequest(
			http.MethodPost,
			"/api/sessions",
			strings.NewReader(`{"project_id":"p","prompt":"created"}`),
		),
	)
	m := nextMetadata(t, p)
	var session Session
	if err := json.Unmarshal(m.Session, &session); err != nil {
		t.Fatal(err)
	}
	stored, err := h.session(session.ID)
	if err != nil || string(m.Session) != string(proto.Raw(stored)) || stored.Status != "exited" {
		t.Fatalf("creation push: %s %v", m.Session, err)
	}
	metadataExec(t, h.db, "DELETE FROM sessions WHERE project_id='p'")
	_, _ = h.command(
		context.Background(),
		proto.Message{Type: "term.open", ProjectID: "p", TermID: "t"},
	)
	checkMetadataRow(t, h, nextMetadata(t, p), true, "t")
	h.mu.Lock()
	err = h.reconcile("laptop", proto.Message{Terminals: []proto.LiveTerminal{{TermID: "t"}}})
	h.mu.Unlock()
	if err != nil {
		t.Fatal(err)
	}
	checkMetadataRow(t, h, nextMetadata(t, p), true, "t")
	node := &peer{send: make(chan proto.Message, 16)}
	h.mu.Lock()
	err = h.nodeMessage(
		"laptop",
		node,
		proto.Message{Type: "term.output", TermID: "t", Seq: 1, DataB64: "YQ=="},
	)
	h.mu.Unlock()
	if err != nil {
		t.Fatal(err)
	}
	noMetadata(t, p)
	h.mu.Lock()
	err = h.nodeMessage("laptop", node, proto.Message{Type: "term.exit", TermID: "t", Seq: 2})
	h.mu.Unlock()
	if err != nil {
		t.Fatal(err)
	}
	if m := nextMetadata(t, p); m.Type != "terminal.deleted" || m.ID != "t" {
		t.Fatalf("exited terminal not deleted: %s", proto.Raw(m))
	}
}

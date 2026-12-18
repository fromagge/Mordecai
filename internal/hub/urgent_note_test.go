package hub

import (
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/example/switchboard/internal/proto"
)

func urgentFixture(t *testing.T) (*Hub, func() []proto.Message) {
	h, sent := handoffFixture(t)
	for _, id := range []string{"a", "b"} {
		metadataExec(t, h.db,
			`INSERT INTO sessions(id,project_id,node_id,agent,cwd,title,status,cli_session_id)
			VALUES(?,'p','laptop','claude-team','/repo',?,'running','sid-'||?)`, id, "Chat "+id, id)
	}
	return h, sent
}

func sendNote(t *testing.T, h *Hub, from, args string) map[string]any {
	t.Helper()
	out, err := h.hubCall("laptop", from, "share_note", json.RawMessage(args))
	if err != nil {
		t.Fatal(err)
	}
	m, _ := out.(map[string]any)
	return m
}

func wakes(sent func() []proto.Message, session string) int {
	n := 0
	for _, m := range sent() {
		if m.Type == "session.input" && m.SessionID == session &&
			strings.Contains(m.Text, urgentWakePrefix) {
			n++
		}
	}
	return n
}

func waitWakes(t *testing.T, sent func() []proto.Message, session string, want int) {
	t.Helper()
	for i := 0; i < 100; i++ {
		if wakes(sent, session) >= want {
			return
		}
		time.Sleep(20 * time.Millisecond)
	}
	t.Fatalf("wakes for %s = %d, want %d", session, wakes(sent, session), want)
}

func TestUrgentNoteWakesTarget(t *testing.T) {
	h, sent := urgentFixture(t)
	out := sendNote(t, h, "a", `{"text":"fix it","to_chat_id":"b","urgent":true}`)
	if out["woken"] != true {
		t.Fatalf("result: %v", out)
	}
	waitWakes(t, sent, "b", 1)
	for _, m := range sent() {
		if strings.Contains(m.Text, urgentWakePrefix) &&
			!strings.Contains(m.Text, `"Chat a"`) {
			t.Fatalf("wake text: %q", m.Text)
		}
	}
}

func TestNoWakeUnlessUrgentAndTargeted(t *testing.T) {
	h, sent := urgentFixture(t)
	sendNote(t, h, "a", `{"text":"fyi","to_chat_id":"b"}`)
	out := sendNote(t, h, "a", `{"text":"all","urgent":true}`)
	if out["woken"] != false || out["wake_note"] == nil {
		t.Fatalf("broadcast: %v", out)
	}
	time.Sleep(100 * time.Millisecond)
	if wakes(sent, "b") != 0 {
		t.Fatal("woke without cause")
	}
}

func TestNoWakeFromAWokenChat(t *testing.T) {
	h, sent := urgentFixture(t)
	sendNote(t, h, "a", `{"text":"one","to_chat_id":"b","urgent":true}`)
	waitWakes(t, sent, "b", 1)
	// b was woken by a note, so its own urgent note to a is not delivered as a wake.
	out := sendNote(t, h, "b", `{"text":"reply","to_chat_id":"a","urgent":true}`)
	if out["woken"] != false || !strings.Contains(out["wake_note"].(string), "woken by a note") {
		t.Fatalf("result: %v", out)
	}
	// A user message to b ends the mark.
	h.noteWoke("b", "hello")
	out = sendNote(t, h, "b", `{"text":"reply","to_chat_id":"a","urgent":true}`)
	if out["woken"] != true {
		t.Fatalf("after user message: %v", out)
	}
}

func TestWakeCooldownAndRateLimit(t *testing.T) {
	h, sent := urgentFixture(t)
	sendNote(t, h, "a", `{"text":"one","to_chat_id":"b","urgent":true}`)
	waitWakes(t, sent, "b", 1)
	out := sendNote(t, h, "a", `{"text":"two","to_chat_id":"b","urgent":true}`)
	if out["woken"] != false || !strings.Contains(out["wake_note"].(string), "recently") {
		t.Fatalf("cooldown: %v", out)
	}
	h.urgent.target["b"] = time.Now().Add(-time.Hour)
	h.urgent.author["a"] = make([]time.Time, urgentAuthorHour)
	for i := range h.urgent.author["a"] {
		h.urgent.author["a"][i] = time.Now()
	}
	out = sendNote(t, h, "a", `{"text":"three","to_chat_id":"b","urgent":true}`)
	if out["woken"] != false || !strings.Contains(out["wake_note"].(string), "rate limit") {
		t.Fatalf("rate limit: %v", out)
	}
}

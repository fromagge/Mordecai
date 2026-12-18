package hub

import (
	"fmt"
	"strings"
	"sync"
	"testing"
)

func TestEarlyTitlePass(t *testing.T) {
	for _, c := range []struct{ n, done, want int }{
		{0, 0, 0}, {2, 0, 0}, {3, 0, 1}, {9, 1, 0}, {10, 1, 2}, {10, 0, 2}, {40, 2, 0}, {5, 1, 0},
	} {
		if got := earlyTitlePass(c.n, c.done); got != c.want {
			t.Errorf("earlyTitlePass(%d,%d)=%d want %d", c.n, c.done, got, c.want)
		}
	}
}

func TestCleanTitle(t *testing.T) {
	if got := cleanTitle("\"Fix the login bug.\"\nextra"); got != "Fix the login bug" {
		t.Fatalf("got %q", got)
	}
	long := cleanTitle(strings.Repeat("word ", 30))
	if len([]rune(long)) > earlyTitleMaxChars {
		t.Fatalf("too long: %q", long)
	}
}

type titleRig struct {
	h     *Hub
	mu    sync.Mutex
	calls []string
	free  []bool // whether the hub lock was free during each call
}

func newTitleRig(t *testing.T) *titleRig {
	h, _, _ := testHub(t)
	seedMemoryProject(t, h)
	r := &titleRig{h: h}
	h.titleCall = func(s Session, p Project, input string) (string, error) {
		free := h.mu.TryLock()
		if free {
			h.mu.Unlock()
		}
		r.mu.Lock()
		r.calls = append(r.calls, input)
		r.free = append(r.free, free)
		n := len(r.calls)
		r.mu.Unlock()
		return fmt.Sprintf("Title %d", n), nil
	}
	return r
}

func (r *titleRig) say(t *testing.T, from, count int) {
	t.Helper()
	seq := from * 10
	for i := from; i < from+count; i++ {
		for _, e := range []string{
			fmt.Sprintf(`{"type":"user","message":{"role":"user","content":"question %d"}}`, i),
			`{"type":"user","message":{"role":"user","content":[{"type":"tool_result","content":"x"}]}}`,
			fmt.Sprintf(
				`{"type":"assistant","message":{"content":[{"type":"text","text":"answer %d"}]}}`, i),
		} {
			seq++
			metadataExec(
				t, r.h.db,
				"INSERT INTO session_events(session_id,seq,json) VALUES('chat',?,?)", seq, e,
			)
		}
	}
}

func (r *titleRig) title(t *testing.T) (string, int) {
	var title string
	var pass int
	if err := r.h.db.QueryRow("SELECT title,early_title_pass FROM sessions WHERE id='chat'").
		Scan(&title, &pass); err != nil {
		t.Fatal(err)
	}
	return title, pass
}

func TestEarlyTitleTriggers(t *testing.T) {
	r := newTitleRig(t)
	r.say(t, 1, 2)
	r.h.maybeEarlyTitle("chat")
	if len(r.calls) != 0 {
		t.Fatal("called before the 3rd message")
	}
	r.say(t, 3, 1)
	r.h.maybeEarlyTitle("chat")
	r.h.maybeEarlyTitle("chat")
	if title, pass := r.title(t); len(r.calls) != 1 || title != "Title 1" || pass != 1 {
		t.Fatalf("after 3rd: calls=%d title=%q pass=%d", len(r.calls), title, pass)
	}
	if !strings.Contains(r.calls[0], "question 3") || strings.Contains(r.calls[0], "question 4") ||
		!strings.Contains(r.calls[0], "Assistant: answer 1") {
		t.Fatalf("input: %s", r.calls[0])
	}
	r.say(t, 4, 5) // 8 messages
	r.h.maybeEarlyTitle("chat")
	if len(r.calls) != 1 {
		t.Fatal("called again before the 10th message")
	}
	r.say(t, 9, 2) // 10 messages
	r.h.maybeEarlyTitle("chat")
	r.h.maybeEarlyTitle("chat")
	if title, pass := r.title(t); len(r.calls) != 2 || title != "Title 2" || pass != 2 {
		t.Fatalf("after 10th: calls=%d title=%q pass=%d", len(r.calls), title, pass)
	}
	if !strings.Contains(r.calls[1], "Current title: Title 1") ||
		!strings.Contains(r.calls[1], "question 10") {
		t.Fatalf("second input: %s", r.calls[1])
	}
	r.say(t, 11, 3)
	r.h.maybeEarlyTitle("chat")
	if len(r.calls) != 2 {
		t.Fatal("ran a third pass")
	}
	for i, free := range r.free {
		if !free {
			t.Errorf("call %d ran while the hub lock was held", i)
		}
	}
}

func TestEarlyTitleRespectsLock(t *testing.T) {
	r := newTitleRig(t)
	metadataExec(t, r.h.db, "UPDATE sessions SET title_locked=1 WHERE id='chat'")
	r.say(t, 1, 12)
	r.h.maybeEarlyTitle("chat")
	if title, pass := r.title(t); len(r.calls) != 0 || title != "Chat" || pass != 0 {
		t.Fatalf("locked chat: calls=%d title=%q pass=%d", len(r.calls), title, pass)
	}
}

func TestEarlyTitleLockedDuringCall(t *testing.T) {
	r := newTitleRig(t)
	r.say(t, 1, 3)
	r.h.titleCall = func(Session, Project, string) (string, error) {
		metadataExec(t, r.h.db, "UPDATE sessions SET title_locked=1,title='Mine' WHERE id='chat'")
		return "Model title", nil
	}
	r.h.maybeEarlyTitle("chat")
	if title, _ := r.title(t); title != "Mine" {
		t.Fatalf("title overwritten: %q", title)
	}
}

func TestEarlyTitleRetriesAfterFailure(t *testing.T) {
	r := newTitleRig(t)
	r.say(t, 1, 3)
	fail := true
	r.h.titleCall = func(Session, Project, string) (string, error) {
		if fail {
			return "", fmt.Errorf("node offline")
		}
		return "Fixed", nil
	}
	r.h.maybeEarlyTitle("chat")
	if _, pass := r.title(t); pass != 0 {
		t.Fatalf("pass kept after failure: %d", pass)
	}
	fail = false
	r.h.maybeEarlyTitle("chat")
	if title, pass := r.title(t); title != "Fixed" || pass != 1 {
		t.Fatalf("title=%q pass=%d", title, pass)
	}
}

func TestEarlyTitleGivesUpAfterThreeFailures(t *testing.T) {
	r := newTitleRig(t)
	r.say(t, 1, 3)
	calls := 0
	r.h.titleCall = func(Session, Project, string) (string, error) {
		calls++
		return "", fmt.Errorf("node offline")
	}
	for i := 0; i < 6; i++ {
		r.h.maybeEarlyTitle("chat")
	}
	if title, pass := r.title(t); calls != 3 || pass != 1 || title != "Chat" {
		t.Fatalf("calls=%d pass=%d title=%q", calls, pass, title)
	}
	// The next pass starts with a fresh budget.
	r.say(t, 4, 7)
	r.h.maybeEarlyTitle("chat")
	if calls != 4 {
		t.Fatalf("second pass calls=%d", calls)
	}
}

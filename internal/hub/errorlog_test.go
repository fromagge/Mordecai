package hub

import (
	"context"
	"log/slog"
	"strings"
	"testing"
	"time"
)

func TestStuckHubLockIsLoggedAndRestarts(t *testing.T) {
	h, _, _ := testHub(t)
	defer func(slow, stuck, check time.Duration) {
		lockSlow, lockStuck, lockCheck = slow, stuck, check
	}(
		lockSlow,
		lockStuck,
		lockCheck,
	)
	lockSlow, lockStuck, lockCheck = 50*time.Millisecond, 300*time.Millisecond, 10*time.Millisecond
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	exited := make(chan int, 1)
	go h.watchLock(ctx, func(code int) { exited <- code })

	h.mu.Lock() // never released, like a goroutine that locks again under its own lock
	select {
	case code := <-exited:
		if code != 1 {
			t.Fatalf("exit code %d", code)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("watchdog didn't fire")
	}
	h.mu.Unlock()
	var msg, detail string
	if err := h.db.QueryRow(
		"SELECT message, detail FROM error_log WHERE source='hub'",
	).Scan(&msg, &detail); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(msg, "TestStuckHubLockIsLoggedAndRestarts") ||
		!strings.Contains(detail, "goroutine ") {
		t.Fatalf("entry %q (stacks %d bytes)", msg, len(detail))
	}
}

func TestBriefHoldsDoNotTripTheWatchdog(t *testing.T) {
	h, _, _ := testHub(t)
	defer func(slow, stuck, check time.Duration) {
		lockSlow, lockStuck, lockCheck = slow, stuck, check
	}(
		lockSlow,
		lockStuck,
		lockCheck,
	)
	lockSlow, lockStuck, lockCheck = 50*time.Millisecond, 200*time.Millisecond, 5*time.Millisecond
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	exited := make(chan int, 1)
	go h.watchLock(ctx, func(code int) { exited <- code })
	for end := time.Now().Add(600 * time.Millisecond); time.Now().Before(end); {
		h.mu.Lock()
		time.Sleep(20 * time.Millisecond)
		h.mu.Unlock()
	}
	select {
	case <-exited:
		t.Fatal("busy but healthy lock tripped the watchdog")
	default:
	}
}

func TestHubLogAndBrowserErrorsAreGrouped(t *testing.T) {
	h, server, client := testHub(t)
	login(t, client, server.URL)
	log := slog.New(h.LogHandler(slog.DiscardHandler))
	log.Info("routine")
	log.With("job", "digest").Warn("model call failed", "status", 529)
	log.Error("recovered panic", "in", "tick", "stack", "goroutine 7 [running]:\nmain.go:12")
	var n int
	for end := time.Now().Add(3 * time.Second); n < 2 &&
		time.Now().Before(end); time.Sleep(10 * time.Millisecond) {
		h.db.QueryRow("SELECT count(*) FROM error_log WHERE source='hub'").Scan(&n)
	}
	time.Sleep(50 * time.Millisecond)
	h.db.QueryRow("SELECT count(*) FROM error_log WHERE source='hub'").Scan(&n)
	if n != 2 {
		t.Fatalf("%d hub entries, want 2 (warnings and errors, not info)", n)
	}
	now := time.Now().UnixMilli()
	request(t, client, "POST", server.URL+"/api/errors", map[string]any{"entries": []map[string]any{
		{
			"at":      now,
			"message": "TypeError: x is undefined at 12:40",
			"detail":  "at render (index.js:1:2)\nxoxb-1234567890-abcdefghij",
			"view":    "slack",
			"device":  "phone",
		},
		{
			"at":      now,
			"message": "TypeError: x is undefined at 13:02",
			"view":    "chat",
			"device":  "desktop",
			"source":  "hub",
		},
	}}, 200, nil)
	request(
		t,
		client,
		"POST",
		server.URL+"/api/errors",
		map[string]any{"entries": make([]map[string]any, errorBatchMax+1)},
		400,
		nil,
	)

	var out struct{ Groups []errorGroup }
	request(t, client, "GET", server.URL+"/api/errors", nil, 200, &out)
	if len(out.Groups) != 3 {
		t.Fatalf("groups %+v", out.Groups)
	}
	var browser errorGroup
	for _, g := range out.Groups {
		if g.Source == "browser" {
			browser = g
		}
		if g.Message == "model call failed job=digest status=529" && g.Level != "warn" {
			t.Fatalf("warn level: %+v", g)
		}
	}
	if browser.Count != 2 || browser.Views == "" {
		t.Fatalf("browser group %+v", browser)
	}
	var occ []logEntry
	request(t, client, "GET", server.URL+"/api/errors/"+browser.Fingerprint, nil, 200, &occ)
	if len(occ) != 2 || strings.Contains(occ[1].Detail, "xoxb-") ||
		!strings.Contains(occ[1].Detail, "render") {
		t.Fatalf("occurrences %+v", occ)
	}
	request(t, client, "GET", server.URL+"/api/errors?source=hub", nil, 200, &out)
	if len(out.Groups) != 2 {
		t.Fatalf("hub groups %+v", out.Groups)
	}
	var stack string
	h.db.QueryRow("SELECT detail FROM error_log WHERE message LIKE 'recovered panic%'").Scan(&stack)
	if !strings.HasPrefix(stack, "goroutine 7") {
		t.Fatalf("stack %q", stack)
	}
	request(t, client, "DELETE", server.URL+"/api/errors", nil, 200, nil)
	request(t, client, "GET", server.URL+"/api/errors", nil, 200, &out)
	if len(out.Groups) != 0 {
		t.Fatalf("after clear %+v", out.Groups)
	}
}

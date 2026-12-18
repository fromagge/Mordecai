package node

import (
	"context"
	"encoding/json"
	"github.com/coder/websocket"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/example/switchboard/internal/proto"
)

type idleFakeClock struct{ now time.Time }

func (c *idleFakeClock) advance(d time.Duration) { c.now = c.now.Add(d) }
func idleTestNode(t *testing.T, clock *idleFakeClock) (*Node, *idlePolicy) {
	t.Helper()
	p, err := (&IdleShutdownConfig{After: "6h", DailyAfter: "22:00", Timezone: "America/Panama"}).policy()
	if err != nil {
		t.Fatal(err)
	}
	n := &Node{
		now:      func() time.Time { return clock.now },
		idle:     idleTracker{boot: clock.now, since: clock.now},
		runners:  map[string]Runner{},
		statuses: map[string]string{},
		terms:    map[string]*terminal{},
		streams:  map[string][]proto.Message{},
		replies:  make(chan proto.Message, 128),
	}
	return n, p
}
func TestIdleShutdownElapsedAndActivity(t *testing.T) {
	c := &idleFakeClock{now: time.Date(2026, 11, 7, 6, 0, 0, 0, time.UTC)}
	n, p := idleTestNode(t, c)
	c.advance(6*time.Hour - time.Second)
	if got := n.idle.reason(c.now, n.idleBusyLocked(), p); got != "" {
		t.Fatal(got)
	}
	c.advance(time.Second)
	if got := n.idle.reason(c.now, n.idleBusyLocked(), p); !strings.HasPrefix(got, "idle for") {
		t.Fatal(got)
	}
	n.beginWork(false)
	c.advance(7 * time.Hour)
	if got := n.idle.reason(c.now, n.idleBusyLocked(), p); got != "" {
		t.Fatal(got)
	}
	n.endWork(false)
	c.advance(6*time.Hour - time.Second)
	p.daily = -1
	if got := n.idle.reason(c.now, n.idleBusyLocked(), p); got != "" {
		t.Fatal(got)
	}
	c.advance(time.Second)
	if got := n.idle.reason(c.now, n.idleBusyLocked(), p); got == "" {
		t.Fatal("activity did not reset idle clock")
	}
}
func TestIdleShutdownDaily(t *testing.T) {
	for _, tc := range []struct {
		name                 string
		bootHour, bootMinute int
		elapsed              time.Duration
		busy                 bool
		want                 bool
	}{
		{"before cutoff", 20, 0, 119 * time.Minute, false, false},
		{"cutoff", 20, 0, 2 * time.Hour, false, true},
		{"busy", 20, 0, 2 * time.Hour, true, false},
		{"boot grace", 22, 0, 39 * time.Minute, false, false},
		{"boot grace over", 22, 0, 40 * time.Minute, false, true},
		{"next morning", 22, 0, 3 * time.Hour, false, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			loc, _ := time.LoadLocation("America/Panama")
			c := &idleFakeClock{now: time.Date(2026, 11, 7, tc.bootHour, tc.bootMinute, 0, 0, loc)}
			n, p := idleTestNode(t, c)
			p.after = 0
			c.advance(tc.elapsed)
			if got := n.idle.reason(c.now, tc.busy, p); (got != "") != tc.want {
				t.Fatalf("reason=%q want fire=%v", got, tc.want)
			}
		})
	}
	c := &idleFakeClock{now: time.Date(2026, 11, 7, 20, 0, 0, 0, time.UTC)}
	n, p := idleTestNode(t, c)
	p.after = 0
	c.advance(8 * time.Hour)
	n.beginWork(false)
	n.endWork(false)
	c.advance(9 * time.Minute)
	if got := n.idle.reason(c.now, false, p); got != "" {
		t.Fatal(got)
	}
	c.advance(time.Minute)
	if got := n.idle.reason(c.now, false, p); got == "" {
		t.Fatal("daily grace did not expire")
	}
}
func TestIdleShutdownBusySourcesAndViewers(t *testing.T) {
	c := &idleFakeClock{now: time.Now()}
	n, _ := idleTestNode(t, c)
	n.terms["t"] = &terminal{}
	if !n.idleBusyLocked() {
		t.Fatal("terminal ignored")
	}
	delete(n.terms, "t")
	n.statuses["s"] = "running"
	if !n.idleBusyLocked() {
		t.Fatal("session ignored")
	}
	n.statuses["s"] = "idle"
	n.runners["s"] = nil
	if !n.idleBusyLocked() {
		t.Fatal("live idle subprocess ignored")
	}
	delete(n.runners, "s")
	n.hubPending = map[string]chan proto.Message{"rpc": nil}
	if !n.idleBusyLocked() {
		t.Fatal("hub RPC ignored")
	}
	delete(n.hubPending, "rpc")
	since := n.idle.since
	c.advance(time.Hour)
	n.beginWork(true)
	if !n.idleBusyLocked() {
		t.Fatal("mid-RPC ignored")
	}
	n.endWork(true)
	if !n.idle.since.Equal(since) || n.idleBusyLocked() {
		t.Fatal("viewer reset idle")
	}
}
func TestIdleShutdownDryRunAndDrain(t *testing.T) {
	c := &idleFakeClock{now: time.Now()}
	n, p := idleTestNode(t, c)
	p.daily = -1
	c.advance(6 * time.Hour)
	calls := 0
	n.shutdownCommand = func(context.Context) error { calls++; return nil }
	p.dryRun = true
	if err := n.checkIdleShutdown(context.Background(), p); err != nil {
		t.Fatal(err)
	}
	if calls != 0 || n.draining {
		t.Fatal("dry run changed node")
	}
	p.dryRun = false
	if err := n.checkIdleShutdown(context.Background(), p); err == nil {
		t.Fatal("offline shutdown")
	}
	n.connected = true
	closed := false
	n.closeHub = func(string) error { closed = true; return nil }
	n.flushHub = func(context.Context) error { return nil }
	n.streams["session:s"] = []proto.Message{{Seq: 1}}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if err := n.checkIdleShutdown(ctx, p); err == nil {
		t.Fatal("unacknowledged output ignored")
	}
	if calls != 0 || closed {
		t.Fatal("shutdown before drain")
	}
	delete(n.streams, "session:s")
	n.flushHub = func(context.Context) error {
		if n.beginWork(false) {
			t.Fatal("accepted work while draining")
		}
		return nil
	}
	if err := n.checkIdleShutdown(context.Background(), p); err != nil {
		t.Fatal(err)
	}
	if calls != 1 || !closed {
		t.Fatal("shutdown not invoked")
	}
}
func TestIdleShutdownConfig(t *testing.T) {
	for _, block := range []string{
		"", "after='6h'", "daily_after='22:00'", "after='3h'\ndaily_after='20:00'\ntimezone='America/Panama'",
		"after='wat'", "after='0s'", "after='-1h'", "daily_after='24:00'", "daily_after='2:00'",
		"after='6h'\ndaily_grace='bad'", "after='6h'\ntimezone='Mars/Crater'", "dry_run=true",
	} {
		t.Run(block, func(t *testing.T) {
			config := "hub_url='ws://localhost/node'\nnode_id='test'\ntoken='test'\n"
			if block != "" {
				config += "[idle_shutdown]\n" + block + "\n"
			}
			path := filepath.Join(t.TempDir(), "node.toml")
			if err := os.WriteFile(path, []byte(config), 0600); err != nil {
				t.Fatal(err)
			}
			_, err := LoadConfig(path)
			valid := block == "" || block == "after='6h'" || block == "daily_after='22:00'" ||
				strings.Contains(block, "after='3h'")
			if (err == nil) != valid {
				t.Fatalf("valid=%v err=%v", valid, err)
			}
		})
	}
}

// Exercise the real transport: replay must be acknowledged and a reply written
// before the close handshake and the shutdown command, even with an empty RPC lane.
func TestIdleShutdownFlushesTransport(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	frames := make(chan proto.Message, 4)
	allowAck := make(chan struct{})
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		c, err := websocket.Accept(w, r, nil)
		if err != nil {
			return
		}
		defer c.CloseNow()
		for {
			_, raw, err := c.Read(ctx)
			if err != nil {
				return
			}
			var m proto.Message
			if json.Unmarshal(raw, &m) != nil {
				return
			}
			frames <- m
			if m.Type == "session.event" {
				select {
				case <-allowAck:
				case <-ctx.Done():
					return
				}
				if err := c.Write(ctx, websocket.MessageText, proto.Raw(proto.Message{Type: "ack", Stream: m.StreamName(), Seq: m.Seq})); err != nil {
					return
				}
			}
		}
	}))
	defer server.Close()
	n := New(
		Config{
			HubURL: "ws" + strings.TrimPrefix(server.URL, "http"),
			NodeID: "test",
			Token:  "test",
		},
	)
	n.emit(
		proto.Message{
			Type:      "session.event",
			SessionID: "s",
			Event:     proto.Raw(map[string]string{"type": "result"}),
		},
	)
	n.replies <- proto.Message{Type: "reply", ID: "owed", OK: true}
	n.idle = idleTracker{
		boot:  time.Now().Add(-7 * time.Hour),
		since: time.Now().Add(-7 * time.Hour),
	}
	connectedDone := make(chan error, 1)
	go func() { connectedDone <- n.connect(ctx) }()
	for i := 0; i < 2; i++ {
		select {
		case <-frames:
		case <-ctx.Done():
			t.Fatal(ctx.Err())
		}
	}
	called := make(chan struct{}, 1)
	n.shutdownCommand = func(context.Context) error { called <- struct{}{}; return nil }
	p, _ := (&IdleShutdownConfig{After: "6h"}).policy()
	checked := make(chan error, 1)
	go func() { checked <- n.checkIdleShutdown(ctx, p) }()
	select {
	case <-called:
		t.Fatal("shutdown before ack")
	default:
	}
	close(allowAck)
	select {
	case err := <-checked:
		if err != nil {
			t.Fatal(err)
		}
	case <-ctx.Done():
		t.Fatal(ctx.Err())
	}
	select {
	case <-called:
	default:
		t.Fatal("shutdown command missing")
	}
	select {
	case m := <-frames:
		if m.Type != "reply" || m.ID != "owed" {
			t.Fatalf("reply not flushed: %+v", m)
		}
	case <-ctx.Done():
		t.Fatal(ctx.Err())
	}
	select {
	case <-connectedDone:
	case <-ctx.Done():
		t.Fatal(ctx.Err())
	}
}

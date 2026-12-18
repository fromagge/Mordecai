package hub

import (
	"context"
	"encoding/json"
	"testing"
	"time"

	"github.com/example/switchboard/internal/proto"
)

func TestUsageResetTime(t *testing.T) {
	at := time.Date(2026, 10, 22, 17, 0, 0, 0, time.UTC)
	for _, tc := range []struct {
		message, want string
		limited       bool
	}{
		{"You've hit your session limit · resets 1:30pm (America/Panama)", "2026-10-22T18:30:00Z", true},
		{"usage limit resets 9am (America/Panama)", "2026-10-23T14:00:00Z", true},
		{"rate limit", "2026-10-22T17:30:00Z", true},
		{"resets 1:30pm (Missing/Zone)", "2026-10-22T17:30:00Z", true},
		{
			"analysis: You've hit your weekly limit · resets Nov 4, 11am (UTC)",
			"2026-11-04T11:00:00Z",
			true,
		},
		{
			"You've hit your weekly limit · resets Jan 2, 9:30am (America/Panama)",
			"2027-01-02T14:30:00Z",
			true,
		},
		{"analysis process: exit status 1", "", false},
	} {
		got, limited := usageRetry(tc.message, at)
		if limited != tc.limited || limited && got.UTC().Format(time.RFC3339) != tc.want {
			t.Fatalf("%q: %v %v", tc.message, got, limited)
		}
	}
}
func TestUsageCooldownPausesAndResumesWithoutBurningCalls(t *testing.T) {
	h, _, _ := testHub(t)
	seedMemoryProject(t, h)
	metadataExec(
		t,
		h.db,
		"INSERT INTO session_analysis(session_id,status) VALUES('chat','running')",
	)
	p := &peer{
		send:    make(chan proto.Message, 10),
		pending: map[string]chan proto.Message{},
		done:    make(chan struct{}),
	}
	h.mu.Lock()
	h.nodes["laptop"] = p
	h.mu.Unlock()
	defer func() { h.mu.Lock(); delete(h.nodes, "laptop"); h.mu.Unlock() }()
	k := &h.knowledgeJobs
	k.mu.Lock()
	k.jobs["memory"] = Job{ID: "memory", ProjectID: "p", Kind: "memory", Status: "running"}
	k.mu.Unlock()
	until := time.Now().Add(250 * time.Millisecond).UTC().Format(time.RFC3339Nano)
	metadataExec(
		t,
		h.db,
		`INSERT INTO usage_pauses(node_id,agent,retry_at,message)
		VALUES('laptop','team',?,'session limit')`,
		until,
	)
	done := make(chan error, 1)
	go func() {
		_, e := h.analyzeCall(
			context.WithValue(context.Background(), usageJobID{}, "memory"),
			"laptop",
			proto.Message{
				Type:   "rpc",
				Method: "analyze",
				Params: proto.Raw(map[string]string{"agent": "team"}),
			},
		)
		done <- e
	}()
	eventually(
		t,
		func() bool { k.mu.Lock(); defer k.mu.Unlock(); return k.jobs["memory"].Status == "paused" },
	)
	var status, retry string
	if e := h.db.QueryRow(
		"SELECT status,retry_at FROM session_analysis WHERE session_id='chat'",
	).Scan(&status, &retry); e != nil ||
		status != "paused" ||
		retry != until {
		t.Fatalf("analysis pause: %s %s %v", status, retry, e)
	}
	select {
	case <-p.send:
		t.Fatal("called during cooldown")
	case <-time.After(40 * time.Millisecond):
	}
	k.mu.Lock()
	k.jobs["other-agent"] = Job{
		ID:        "other-agent",
		ProjectID: "p",
		Kind:      "memory",
		Status:    "running",
	}
	k.mu.Unlock()
	otherDone := make(chan error, 1)
	go func() {
		_, err := h.analyzeCall(
			context.WithValue(context.Background(), usageJobID{}, "other-agent"),
			"laptop",
			proto.Message{
				Type:   "rpc",
				Method: "analyze",
				Params: proto.Raw(map[string]string{"agent": "other"}),
			},
		)
		otherDone <- err
	}()
	var otherRequest proto.Message
	select {
	case otherRequest = <-p.send:
	case <-time.After(time.Second):
		t.Fatal("other profile blocked by pause")
	}
	h.mu.Lock()
	e := h.nodeMessage(
		"laptop",
		p,
		proto.Message{
			Type:   "reply",
			ID:     otherRequest.ID,
			OK:     true,
			Result: json.RawMessage(`{"result":{}}`),
		},
	)
	h.mu.Unlock()
	if e != nil {
		t.Fatal(e)
	}
	select {
	case e := <-otherDone:
		if e != nil {
			t.Fatal(e)
		}
	case <-time.After(time.Second):
		t.Fatal("other profile stuck")
	}
	k.mu.Lock()
	paused := k.jobs["memory"].Status == "paused"
	otherRunning := k.jobs["other-agent"].Status == "running"
	k.mu.Unlock()
	if !paused || !otherRunning {
		t.Fatal("cooldown crossed profile boundary")
	}
	var request proto.Message
	select {
	case request = <-p.send:
	case <-time.After(2 * time.Second):
		t.Fatal("did not automatically resume")
	}
	h.mu.Lock()
	e = h.nodeMessage(
		"laptop",
		p,
		proto.Message{
			Type:   "reply",
			ID:     request.ID,
			OK:     true,
			Result: json.RawMessage(`{"result":{}}`),
		},
	)
	h.mu.Unlock()
	if e != nil {
		t.Fatal(e)
	}
	select {
	case e := <-done:
		if e != nil {
			t.Fatal(e)
		}
	case <-time.After(time.Second):
		t.Fatal("call stuck")
	}
	k.mu.Lock()
	job := k.jobs["memory"]
	k.mu.Unlock()
	if job.Status != "running" || job.RetryAt != "" {
		t.Fatalf("not resumed: %+v", job)
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go func() {
		_, e := h.analyzeCall(
			context.WithValue(ctx, usageJobID{}, "memory"),
			"laptop",
			proto.Message{
				Type:   "rpc",
				Method: "analyze",
				Params: proto.Raw(map[string]string{"agent": "team"}),
			},
		)
		done <- e
	}()
	request = <-p.send
	h.mu.Lock()
	e = h.nodeMessage(
		"laptop",
		p,
		proto.Message{
			Type:  "reply",
			ID:    request.ID,
			OK:    false,
			Error: "You've hit your session limit",
		},
	)
	h.mu.Unlock()
	if e != nil {
		t.Fatal(e)
	}
	eventually(
		t,
		func() bool { k.mu.Lock(); defer k.mu.Unlock(); return k.jobs["memory"].Status == "paused" },
	)
	select {
	case <-p.send:
		t.Fatal("retried before reset")
	case <-time.After(80 * time.Millisecond):
	}
	cancel()
	select {
	case <-done:
	case <-time.After(time.Second):
		t.Fatal("pause ignored shutdown")
	}
}

func TestBackgroundUsageIsRecordedPerProject(t *testing.T) {
	h, _, _ := testHub(t)
	seedMemoryProject(t, h)
	p := &peer{
		send:    make(chan proto.Message, 10),
		pending: map[string]chan proto.Message{},
		done:    make(chan struct{}),
	}
	h.mu.Lock()
	h.nodes["laptop"] = p
	h.mu.Unlock()
	defer func() { h.mu.Lock(); delete(h.nodes, "laptop"); h.mu.Unlock() }()
	call := func(ctx context.Context, reply string) {
		done := make(chan error, 1)
		go func() {
			_, e := h.analyzeCall(
				ctx,
				"laptop",
				proto.Message{
					Type:   "rpc",
					Method: "analyze",
					Params: proto.Raw(map[string]string{"agent": "team", "model": "haiku"}),
				},
			)
			done <- e
		}()
		request := <-p.send
		h.mu.Lock()
		e := h.nodeMessage(
			"laptop",
			p,
			proto.Message{Type: "reply", ID: request.ID, OK: true, Result: json.RawMessage(reply)},
		)
		h.mu.Unlock()
		if e != nil {
			t.Fatal(e)
		}
		if e = <-done; e != nil {
			t.Fatal(e)
		}
	}
	call(withUsage(context.Background(), "p", "digest"), `{"result":{},"cost_usd":0.25}`)
	call(withUsage(context.Background(), "p", "digest"), `{"result":{},"cost_usd":0.5}`)
	call(
		withUsage(context.Background(), "p", "analysis"),
		`{"result":{},"cost_usd":0,"premium_requests":2}`,
	)
	call(context.Background(), `{"result":{},"cost_usd":9}`)
	m, err := h.metrics(7, time.Now().UTC())
	if err != nil {
		t.Fatal(err)
	}
	got := map[string]metricBackground{}
	for _, b := range m.Background {
		got[b.Kind] = b
	}
	if d := got["digest"]; len(m.Background) != 2 || d.Project != "p" || d.Calls != 2 ||
		d.Cost != 0.75 ||
		got["analysis"].Premium != 2 {
		t.Fatalf("background usage: %+v", m.Background)
	}
}

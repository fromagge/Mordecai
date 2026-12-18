package hub

import (
	"encoding/binary"
	"errors"
	"testing"
	"time"
)

func feed(tr *aiHealthTracker, name string, ms int, err error) {
	tr.record(name, time.Duration(ms)*time.Millisecond, err)
}

func status(tr *aiHealthTracker, name string) AIHealth {
	for _, v := range tr.snapshot(func(string) bool { return false }) {
		if v.Service == name {
			return v
		}
	}
	return AIHealth{}
}

func TestJeffStatusDerivation(t *testing.T) {
	var tr aiHealthTracker
	changes := 0
	tr.onChange = func() { changes++ }
	for range 5 {
		feed(&tr, aiJeff, 120, nil)
	}
	if v := status(&tr, aiJeff); v.Status != aiOK || v.MedianMS != 120 || v.LastAt == "" {
		t.Fatalf("fast: %+v", v)
	}
	if v := (&aiHealthTracker{}).snapshot(func(string) bool { return false }); v[0].LastAt != "" {
		t.Fatalf("last_at before any sample: %+v", v[0])
	}
	// The median of the last 5 passes 400 ms once three of them are slow.
	feed(&tr, aiJeff, 800, nil)
	feed(&tr, aiJeff, 800, nil)
	if v := status(&tr, aiJeff); v.Status != aiOK {
		t.Fatalf("two slow of five: %+v", v)
	}
	feed(&tr, aiJeff, 800, nil)
	if v := status(&tr, aiJeff); v.Status != aiSlow || v.MedianMS != 800 {
		t.Fatalf("median slow: %+v", v)
	}
	// Recovery.
	for range 3 {
		feed(&tr, aiJeff, 100, nil)
	}
	if v := status(&tr, aiJeff); v.Status != aiOK {
		t.Fatalf("recovered: %+v", v)
	}
	if changes != 2 {
		t.Fatalf("want 2 transitions, got %d", changes)
	}
}

func TestJeffTimeoutsCountAsSlow(t *testing.T) {
	var tr aiHealthTracker
	timeout := errors.New("jeff is unavailable: context deadline exceeded")
	for range 3 {
		feed(&tr, aiJeff, 500, timeout)
	}
	v := status(&tr, aiJeff)
	if v.Status != aiSlow || v.Error == "" {
		t.Fatalf("timeouts: %+v", v)
	}
}

func TestJeffDownOnConsecutiveErrors(t *testing.T) {
	var tr aiHealthTracker
	refused := errors.New("jeff is unavailable: dial tcp: connection refused")
	feed(&tr, aiJeff, 1, refused)
	feed(&tr, aiJeff, 1, refused)
	if v := status(&tr, aiJeff); v.Status != aiOK {
		t.Fatalf("two errors: %+v", v)
	}
	feed(&tr, aiJeff, 1, refused)
	v := status(&tr, aiJeff)
	if v.Status != aiDown || v.Since == "" || v.Error == "" {
		t.Fatalf("three errors: %+v", v)
	}
	feed(&tr, aiJeff, 100, nil)
	if v := status(&tr, aiJeff); v.Status != aiOK {
		t.Fatalf("recovered: %+v", v)
	}
}

func TestWhisperStatus(t *testing.T) {
	var tr aiHealthTracker
	tr.recordWhisper(40*time.Second, nil) // a long clip says nothing about speed
	if v := status(&tr, aiWhisper); v.Status != aiOK {
		t.Fatalf("real call: %+v", v)
	}
	tr.recordWhisper(time.Second, errors.New("transcription service: connection refused"))
	if v := status(&tr, aiWhisper); v.Status != aiOK {
		t.Fatalf("one error: %+v", v)
	}
	tr.recordWhisper(time.Second, errors.New("transcription service returned 500"))
	if v := status(&tr, aiWhisper); v.Status != aiDown {
		t.Fatalf("two errors: %+v", v)
	}
	tr.recordWhisper(2*time.Second, nil)
	if v := status(&tr, aiWhisper); v.Status != aiOK {
		t.Fatalf("recovered: %+v", v)
	}
}

func TestAIHealthOffAndRing(t *testing.T) {
	var tr aiHealthTracker
	for range 25 {
		feed(&tr, aiJeff, 10, nil)
	}
	if n := len(tr.svc[aiJeff].samples); n != aiRing {
		t.Fatalf("ring holds %d", n)
	}
	for _, v := range tr.snapshot(func(string) bool { return true }) {
		if v.Status != aiOff {
			t.Fatalf("%+v", v)
		}
	}
}

func TestRouteWarnRateLimit(t *testing.T) {
	var tr aiHealthTracker
	now := time.Now()
	tr.now = func() time.Time { return now }
	if !tr.allowRouteWarn("role") || tr.allowRouteWarn("role") {
		t.Fatal("second warning inside the window was allowed")
	}
	if !tr.allowRouteWarn("skill") {
		t.Fatal("steps are limited separately")
	}
	now = now.Add(routeWarnEvery + time.Second)
	if !tr.allowRouteWarn("role") {
		t.Fatal("window did not reopen")
	}
}

func TestSilentWAVHeader(t *testing.T) {
	b := silentWAVFor(time.Second)
	if len(b) != 44+32000 || string(b[0:4]) != "RIFF" || string(b[8:16]) != "WAVEfmt " ||
		string(b[36:40]) != "data" {
		t.Fatalf("bad header: %q", b[:44])
	}
	le := binary.LittleEndian
	if le.Uint32(b[4:]) != uint32(len(b)-8) || le.Uint16(b[20:]) != 1 || le.Uint16(b[22:]) != 1 ||
		le.Uint32(b[24:]) != 16000 || le.Uint32(b[28:]) != 32000 || le.Uint16(b[34:]) != 16 ||
		le.Uint32(b[40:]) != 32000 {
		t.Fatalf("bad fields: %v", b[:44])
	}
}

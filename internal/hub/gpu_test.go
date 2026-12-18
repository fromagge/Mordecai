package hub

import (
	"context"
	"errors"
	"fmt"
	"sync"
	"testing"
	"time"
)

// fakeUnits records unit control calls.
type fakeUnits struct {
	mu      sync.Mutex
	calls   []string
	failing map[string]error // "start x" -> error
}

func (f *fakeUnits) do(verb, unit string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.calls = append(f.calls, verb+" "+unit)
	return f.failing[verb+" "+unit]
}
func (f *fakeUnits) Start(_ context.Context, u string) error { return f.do("start", u) }
func (f *fakeUnits) Stop(_ context.Context, u string) error  { return f.do("stop", u) }
func (f *fakeUnits) log() []string {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]string(nil), f.calls...)
}

// fakeTimers is a manual clock for the idle timer.
type fakeTimers struct {
	mu      sync.Mutex
	next    int
	pending map[int]func()
}

func (f *fakeTimers) after(_ time.Duration, fn func()) func() {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.pending == nil {
		f.pending = map[int]func(){}
	}
	f.next++
	id := f.next
	f.pending[id] = fn
	return func() {
		f.mu.Lock()
		defer f.mu.Unlock()
		delete(f.pending, id)
	}
}

// fire runs the live timers.
func (f *fakeTimers) fire() {
	f.mu.Lock()
	p := f.pending
	f.pending = nil
	f.mu.Unlock()
	for _, fn := range p {
		fn()
	}
}

func newTestGPU() (*gpuScheduler, *fakeUnits, *fakeTimers) {
	u, tm := &fakeUnits{}, &fakeTimers{}
	s := newGPUScheduler(GPUConfig{Enabled: true}, u)
	s.afterFunc = tm.after
	return s, u, tm
}

func gpuWait(t *testing.T, what string, cond func() bool) {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for !cond() {
		if time.Now().After(deadline) {
			t.Fatalf("timed out waiting for %s", what)
		}
		time.Sleep(time.Millisecond)
	}
}

// hold starts a job that blocks until released and returns the release func.
func hold(t *testing.T, s *gpuScheduler, model string) (release func()) {
	t.Helper()
	started, done := make(chan struct{}), make(chan struct{})
	go s.Run(t.Context(), model, prioBackground, "", func(context.Context) error {
		close(started)
		<-done
		return nil
	})
	<-started
	return func() { close(done) }
}

func TestGPUPriorityAndFIFO(t *testing.T) {
	s, _, _ := newTestGPU()
	release := hold(t, s, gpuJeff)
	var mu sync.Mutex
	var order []string
	var wg sync.WaitGroup
	queue := func(name string, prio int) {
		wg.Add(1)
		n := len(s.Snapshot().Queue)
		go func() {
			defer wg.Done()
			s.Run(t.Context(), gpuJeff, prio, name, func(context.Context) error {
				mu.Lock()
				order = append(order, name)
				mu.Unlock()
				return nil
			})
		}()
		gpuWait(t, name+" queued", func() bool { return len(s.Snapshot().Queue) == n+1 })
	}
	queue("bg1", prioBackground)
	queue("personal1", prioPersonalRoute)
	queue("voice1", prioVoice)
	queue("personal2", prioPersonalRoute)
	queue("voice2", prioVoice)
	if p := s.Position("voice2"); p != 2 {
		t.Fatalf("voice2 position %d", p)
	}
	if p := s.Position("bg1"); p != 5 {
		t.Fatalf("bg1 position %d", p)
	}
	release()
	wg.Wait()
	want := "[voice1 voice2 personal1 personal2 bg1]"
	if got := fmt.Sprint(order); got != want {
		t.Fatalf("order %s, want %s", got, want)
	}
}

func TestGPUNeverPreempts(t *testing.T) {
	s, _, _ := newTestGPU()
	release := hold(t, s, gpuJeff)
	go s.Run(t.Context(), gpuWhisper, prioVoice, "v", func(context.Context) error { return nil })
	gpuWait(t, "voice queued", func() bool { return len(s.Snapshot().Queue) == 1 })
	if r := s.Snapshot().Running; r == nil || r.Model != gpuJeff {
		t.Fatalf("running %+v", r)
	}
	release()
}

func TestGPUTryRunBusy(t *testing.T) {
	s, _, _ := newTestGPU()
	// Free: loads the model and runs.
	ran := false
	if err := s.TryRun(t.Context(), gpuJeff, "", func(context.Context) error {
		ran = true
		return nil
	}); err != nil || !ran {
		t.Fatalf("free gpu: %v ran=%v", err, ran)
	}
	// Running.
	release := hold(t, s, gpuJeff)
	err := s.TryRun(t.Context(), gpuJeff, "", func(context.Context) error { return nil })
	if !errors.Is(err, errGPUBusy) {
		t.Fatalf("running: %v", err)
	}
	// Queued (nothing else running is impossible, so queue behind the running job).
	go s.Run(t.Context(), gpuJeff, prioVoice, "", func(context.Context) error { return nil })
	gpuWait(t, "queued", func() bool { return len(s.Snapshot().Queue) == 1 })
	release()
	gpuWait(t, "drained", func() bool {
		sn := s.Snapshot()
		return sn.Running == nil && len(sn.Queue) == 0
	})
	if err := s.TryRun(t.Context(), gpuJeff, "", func(context.Context) error { return nil }); err != nil {
		t.Fatalf("after drain: %v", err)
	}
}

func TestGPUCancelWhileQueued(t *testing.T) {
	s, _, _ := newTestGPU()
	release := hold(t, s, gpuJeff)
	ctx, cancel := context.WithCancel(t.Context())
	errc := make(chan error, 1)
	ran := false
	go func() {
		errc <- s.Run(ctx, gpuJeff, prioVoice, "x", func(context.Context) error {
			ran = true
			return nil
		})
	}()
	gpuWait(t, "queued", func() bool { return len(s.Snapshot().Queue) == 1 })
	cancel()
	if err := <-errc; !errors.Is(err, context.Canceled) {
		t.Fatalf("err %v", err)
	}
	if n := len(s.Snapshot().Queue); n != 0 {
		t.Fatalf("queue still holds %d", n)
	}
	release()
	gpuWait(t, "idle", func() bool { return s.Snapshot().State == gpuIdle })
	if ran {
		t.Fatal("cancelled job ran")
	}
}

func TestGPUModelSwitchAndIdleUnload(t *testing.T) {
	s, u, tm := newTestGPU()
	run := func(model string) {
		t.Helper()
		if err := s.Run(t.Context(), model, prioVoice, "", func(context.Context) error {
			return nil
		}); err != nil {
			t.Fatal(err)
		}
	}
	run(gpuWhisper)
	run(gpuWhisper) // already loaded: no unit call
	if got := fmt.Sprint(u.log()); got != "[start whisper-server.service]" {
		t.Fatalf("calls %s", got)
	}
	if sn := s.Snapshot(); sn.State != gpuIdle || sn.Loaded != gpuWhisper {
		t.Fatalf("%+v", sn)
	}
	run(gpuJeff)
	want := "[start whisper-server.service stop whisper-server.service start jeff.service]"
	if got := fmt.Sprint(u.log()); got != want {
		t.Fatalf("calls %s", got)
	}
	tm.fire()
	gpuWait(t, "unloaded", func() bool { return s.Snapshot().State == gpuOff })
	if l := u.log(); l[len(l)-1] != "stop jeff.service" {
		t.Fatalf("calls %v", l)
	}
}

func TestGPUIdleTimerCancelledByNewJob(t *testing.T) {
	s, u, tm := newTestGPU()
	s.Run(t.Context(), gpuJeff, prioVoice, "", func(context.Context) error { return nil })
	release := hold(t, s, gpuJeff) // taking the GPU cancels the idle timer
	tm.fire()
	release()
	gpuWait(t, "idle", func() bool { return s.Snapshot().State == gpuIdle })
	if sn := s.Snapshot(); sn.Loaded != gpuJeff {
		t.Fatalf("unloaded under a job: %+v", sn)
	}
	if got := fmt.Sprint(u.log()); got != "[start jeff.service]" {
		t.Fatalf("calls %s", got)
	}
}

func TestGPULoadFailureIsRecorded(t *testing.T) {
	s, u, _ := newTestGPU()
	u.failing = map[string]error{"start qwen.service": errors.New("unit not found")}
	err := s.Run(t.Context(), gpuQwen, prioPersonalRoute, "", func(context.Context) error {
		t.Fatal("ran without the model")
		return nil
	})
	if err == nil {
		t.Fatal("no error")
	}
	sn := s.Snapshot()
	if sn.Errors[gpuQwen] == "" || sn.State != gpuOff {
		t.Fatalf("%+v", sn)
	}
	delete(u.failing, "start qwen.service")
	if err := s.Run(t.Context(), gpuQwen, prioPersonalRoute, "", func(context.Context) error {
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	if s.Snapshot().Errors[gpuQwen] != "" {
		t.Fatal("error not cleared by a good load")
	}
}

func TestGPUHealthWait(t *testing.T) {
	s, _, _ := newTestGPU()
	tries := 0
	s.health = func(context.Context, string) error {
		if tries++; tries < 2 {
			return errors.New("loading")
		}
		return nil
	}
	if err := s.Run(t.Context(), gpuJeff, prioVoice, "", func(context.Context) error {
		return nil
	}); err != nil || tries != 2 {
		t.Fatalf("err %v tries %d", err, tries)
	}
}

func TestGPUSnapshotLoadingState(t *testing.T) {
	s, _, _ := newTestGPU()
	gate := make(chan struct{})
	s.health = func(context.Context, string) error { <-gate; return nil }
	go s.Run(t.Context(), gpuJeff, prioVoice, "s1", func(context.Context) error { return nil })
	gpuWait(t, "loading", func() bool { return s.Snapshot().State == gpuLoading })
	if r := s.Snapshot().Running; r == nil || r.Kind != "transcribe" || r.SessionID != "s1" {
		t.Fatalf("running %+v", r)
	}
	close(gate)
	gpuWait(t, "idle", func() bool { return s.Snapshot().State == gpuIdle })
}

func TestGPUDisabledPassthrough(t *testing.T) {
	for _, s := range []*gpuScheduler{nil, newGPUScheduler(GPUConfig{}, &fakeUnits{})} {
		ran := 0
		fn := func(context.Context) error { ran++; return errors.New("boom") }
		if err := s.Run(t.Context(), gpuJeff, prioVoice, "", fn); err == nil ||
			err.Error() != "boom" {
			t.Fatalf("run: %v", err)
		}
		if err := s.TryRun(t.Context(), gpuJeff, "", fn); err == nil || err.Error() != "boom" {
			t.Fatalf("tryrun: %v", err)
		}
		if ran != 2 || s.Snapshot().Enabled {
			t.Fatalf("ran %d", ran)
		}
	}
	u := &fakeUnits{}
	newGPUScheduler(GPUConfig{}, u).Run(t.Context(), gpuJeff, 0, "", func(context.Context) error {
		return nil
	})
	if len(u.log()) != 0 {
		t.Fatal("disabled scheduler touched units")
	}
}

func TestRouteSkippedWhenGPUBusy(t *testing.T) {
	r := newRouteRig(t)
	s, _, _ := newTestGPU()
	r.h.gpu = s
	r.f.picks[routeRoleAsk] = JeffChoice{"Builder", 0.95}
	release := hold(t, s, gpuWhisper)
	out := r.h.routeChat(context.Background(), r.p, "/tmp", "fix the api", "", true, true)
	if out.Record || out.RoleID != "" || r.f.askedAbout(routeRoleAsk) {
		t.Fatalf("routed while the GPU was busy: %+v", out)
	}
	release()
	gpuWait(t, "free", func() bool { return s.Snapshot().Running == nil })
	out = r.h.routeChat(context.Background(), r.p, "/tmp", "fix the api", "", true, true)
	if !r.f.askedAbout(routeRoleAsk) || !out.Record {
		t.Fatalf("not routed on a free GPU: %+v", out)
	}
}

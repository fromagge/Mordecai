package hub

import (
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"sync"
	"testing"
	"time"
)

type fakeClock struct {
	mu sync.Mutex
	t  time.Time
}

func (c *fakeClock) now() time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.t
}
func (c *fakeClock) add(d time.Duration) {
	c.mu.Lock()
	c.t = c.t.Add(d)
	c.mu.Unlock()
}

func writeCard(t *testing.T, root, card string, total, used, busy int64) {
	t.Helper()
	dir := filepath.Join(root, card, "device")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	for name, v := range map[string]int64{
		"mem_info_vram_total": total, "mem_info_vram_used": used, "gpu_busy_percent": busy,
	} {
		if err := os.WriteFile(filepath.Join(dir, name), []byte(strconv.FormatInt(v, 10)+"\n"), 0o644); err != nil {
			t.Fatal(err)
		}
	}
}

func TestGPUSamplerPicksBiggestCard(t *testing.T) {
	root := t.TempDir()
	writeCard(t, root, "card1", 4<<30, 300<<20, 7)
	writeCard(t, root, "card2", 512<<20, 100<<20, 99)
	m, ok := (&gpuSampler{root: root}).sample()
	if !ok || m.Total != 4<<30 || m.Used != 300<<20 || m.BusyPercent != 7 {
		t.Fatalf("sample = %+v ok=%v", m, ok)
	}
	if _, ok := (&gpuSampler{root: t.TempDir()}).sample(); ok {
		t.Fatal("empty root must read nothing")
	}
	if _, ok := (*gpuSampler)(nil).sample(); ok {
		t.Fatal("nil sampler must read nothing")
	}
}

func TestGPURecordsSessionsAndJobs(t *testing.T) {
	root := t.TempDir()
	writeCard(t, root, "card1", 4<<30, 200<<20, 0)
	s, units, tm := newTestGPU()
	clock := &fakeClock{t: time.Date(2026, 5, 1, 12, 0, 0, 0, time.UTC)}
	s.clock = clock.now
	s.sampler = &gpuSampler{root: root}
	var mu sync.Mutex
	var sessions []gpuSession
	var jobs []gpuJobRow
	s.record = func(x gpuSession) { mu.Lock(); sessions = append(sessions, x); mu.Unlock() }
	s.recordJob = func(x gpuJobRow) { mu.Lock(); jobs = append(jobs, x); mu.Unlock() }
	// Starting a unit makes the card fill up and takes 2 s.
	s.units = unitHook{units, func(verb, unit string) {
		switch {
		case verb == "start" && unit == "whisper-server.service":
			writeCard(t, root, "card1", 4<<30, 1800<<20, 0)
			clock.add(2 * time.Second)
		case verb == "start":
			writeCard(t, root, "card1", 4<<30, 1200<<20, 0)
			clock.add(3 * time.Second)
		case verb == "stop":
			writeCard(t, root, "card1", 4<<30, 200<<20, 0)
		}
	}}
	run := func(model string, prio int, d time.Duration) {
		t.Helper()
		err := s.Run(context.Background(), model, prio, "", func(context.Context) error {
			clock.add(d)
			return nil
		})
		if err != nil {
			t.Fatal(err)
		}
	}
	run(gpuWhisper, prioVoice, 4*time.Second)
	run(gpuWhisper, prioBackground, time.Second)
	if snap := s.Snapshot(); snap.Memory == nil || snap.Memory.Models[gpuWhisper] != 1600<<20 {
		t.Fatalf("live vram = %+v", snap.Memory)
	}
	clock.add(10 * time.Second)
	run(gpuJeff, prioWorkRoute, 2*time.Second) // stops whisper first: its row must be written
	mu.Lock()
	if len(sessions) != 1 {
		t.Fatalf("sessions after switch = %d", len(sessions))
	}
	w := sessions[0]
	mu.Unlock()
	if w.Model != gpuWhisper || w.LoadMS != 2000 || w.BusyMS != 5000 || w.Jobs != 2 ||
		w.VRAM != 1600<<20 || w.UnloadedAt.Sub(w.LoadedAt) != 15*time.Second {
		t.Fatalf("whisper session = %+v", w)
	}
	clock.add(60 * time.Second)
	tm.fire()
	mu.Lock()
	defer mu.Unlock()
	if len(sessions) != 2 || sessions[1].Model != gpuJeff || sessions[1].LoadMS != 3000 ||
		sessions[1].VRAM != 1000<<20 || sessions[1].Jobs != 1 {
		t.Fatalf("sessions = %+v", sessions)
	}
	if len(jobs) != 3 || jobs[0].Kind != "transcribe" || jobs[1].Kind != "background" ||
		jobs[2].Kind != "route" || jobs[0].RunMS != 4000 {
		t.Fatalf("jobs = %+v", jobs)
	}
}

// unitHook runs a callback around fake unit control.
type unitHook struct {
	*fakeUnits
	hook func(verb, unit string)
}

func (u unitHook) Start(ctx context.Context, unit string) error {
	err := u.fakeUnits.Start(ctx, unit)
	u.hook("start", unit)
	return err
}
func (u unitHook) Stop(ctx context.Context, unit string) error {
	err := u.fakeUnits.Stop(ctx, unit)
	u.hook("stop", unit)
	return err
}

func TestGPUSessionFallsBackToPeakWithoutBaseline(t *testing.T) {
	s, _, tm := newTestGPU() // no sampler: nothing readable
	var got []gpuSession
	s.record = func(x gpuSession) { got = append(got, x) }
	if err := s.Run(context.Background(), gpuQwen, prioPersonalRoute, "", func(context.Context) error {
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	tm.fire()
	gpuWait(t, "session recorded", func() bool { return s.Snapshot().Loaded == "" })
	if len(got) != 1 || got[0].Model != gpuQwen || got[0].VRAM != 0 || got[0].Jobs != 1 {
		t.Fatalf("got %+v", got)
	}
	if s.Snapshot().Memory != nil {
		t.Fatal("no card, no memory")
	}
}

func TestGPUMetricsAggregate(t *testing.T) {
	h := metadataHub(t)
	now := time.Date(2026, 5, 10, 18, 0, 0, 0, time.UTC)
	at := func(d time.Duration) int64 { return now.Add(-d).UnixMilli() }
	exec := func(q string, args ...any) { t.Helper(); metadataExec(t, h.db, q, args...) }
	ses := `INSERT INTO gpu_sessions(model,loaded_at,unloaded_at,load_ms,busy_ms,jobs,vram_bytes)
		VALUES(?,?,?,?,?,?,?)`
	exec(ses, "whisper", at(3*time.Hour), at(3*time.Hour-300*time.Second), 2000, 40000, 4, 1600<<20)
	exec(ses, "whisper", at(2*time.Hour), at(2*time.Hour-100*time.Second), 4000, 10000, 1, 0)
	exec(ses, "jeff", at(time.Hour), at(time.Hour-600*time.Second), 3000, 100000, 5, 1000<<20)
	exec(ses, "qwen", at(40*24*time.Hour), at(40*24*time.Hour-60*time.Second), 1, 1, 1, 1) // too old
	job := `INSERT INTO gpu_jobs(at,kind,model,wait_ms,run_ms) VALUES(?,?,?,?,?)`
	exec(job, at(3*time.Hour), "transcribe", "whisper", 100, 9000)
	exec(job, at(3*time.Hour), "background", "whisper", 300, 1000)
	exec(job, at(time.Hour), "route", "jeff", 0, 400)
	m, err := h.metrics(7, now)
	if err != nil {
		t.Fatal(err)
	}
	g := m.GPU
	if len(g.Models) != 2 || g.Models[0].Model != "jeff" || g.Models[1].Model != "whisper" {
		t.Fatalf("models = %+v", g.Models)
	}
	jeff, w := g.Models[0], g.Models[1]
	if jeff.Loads != 1 || jeff.LoadedSec != 600 || jeff.BusySec != 100 || jeff.Jobs != 1 ||
		jeff.JobsByKind["route"] != 1 || jeff.AvgLoadMS != 3000 || jeff.VRAMBytes != 1000<<20 {
		t.Fatalf("jeff = %+v", jeff)
	}
	if w.Loads != 2 || w.LoadedSec != 400 || w.BusySec != 50 || w.Jobs != 2 || w.AvgWaitMS != 200 ||
		w.AvgLoadMS != 3000 || w.VRAMBytes != 1600<<20 || w.JobsByKind["transcribe"] != 1 {
		t.Fatalf("whisper = %+v", w)
	}
	if jeff.SharePct != 60 || w.SharePct != 40 {
		t.Fatalf("share = %v / %v", jeff.SharePct, w.SharePct)
	}
	if len(g.Daily) != 2 || g.Daily[0].Day != "2026-05-10" || g.Daily[1].LoadedSec != 400 {
		t.Fatalf("daily = %+v", g.Daily)
	}
}

func writePower(t *testing.T, root, card string, uw int64) {
	t.Helper()
	dir := filepath.Join(root, card, "device", "hwmon", "hwmon3")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "power1_average"),
		[]byte(strconv.FormatInt(uw, 10)+"\n"), 0o644); err != nil {
		t.Fatal(err)
	}
}

func TestGPUEnergyAboveIdleAndJobUsage(t *testing.T) {
	root := t.TempDir()
	writeCard(t, root, "card1", 4<<30, 200<<20, 0)
	writePower(t, root, "card1", 3_000_000) // idle: 3 W, measured while nothing is loaded
	s, _, _ := newTestGPU()
	clock := &fakeClock{t: time.Date(2026, 5, 1, 12, 0, 0, 0, time.UTC)}
	s.clock = clock.now
	s.sampler = &gpuSampler{root: root}
	var sessions []gpuSession
	var jobs []gpuJobRow
	s.record = func(x gpuSession) { sessions = append(sessions, x) }
	s.recordJob = func(x gpuJobRow) { jobs = append(jobs, x) }

	ctx := gpuHintAudio(context.Background(), 90_000)
	err := s.Run(ctx, gpuWhisper, prioVoice, "", func(ctx context.Context) error {
		writePower(t, root, "card1", 23_000_000) // 20 W above idle
		clock.add(10 * time.Second)
		s.tickPower() // 20 W * 10 s = 200 J
		clock.add(5 * time.Second)
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	err = s.Run(context.Background(), gpuWhisper, prioBackground, "", func(ctx context.Context) error {
		gpuNoteTokens(ctx, 1500, 40)
		gpuNoteTokens(ctx, 300, 20)
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	writePower(t, root, "card1", 1_000_000) // below idle never counts
	clock.add(5 * time.Second)
	s.mu.Lock()
	ended := s.endSession() // the last 5 s: the card read 20 W until the final sample
	s.mu.Unlock()
	if ended == nil || ended.EnergyMJ != 200_000 {
		t.Fatalf("energy = %+v", ended)
	}
	_ = sessions
	if len(jobs) != 2 || jobs[0].AudioMS != 90_000 || jobs[0].InTokens != 0 ||
		jobs[1].InTokens != 1800 || jobs[1].OutTokens != 60 || jobs[1].AudioMS != 0 {
		t.Fatalf("jobs = %+v", jobs)
	}
}

func TestGPUIdlePowerDefaultsTo2W(t *testing.T) {
	root := t.TempDir()
	writeCard(t, root, "card1", 4<<30, 200<<20, 0) // a card with no power sensor
	s, _, _ := newTestGPU()
	clock := &fakeClock{t: time.Date(2026, 5, 1, 12, 0, 0, 0, time.UTC)}
	s.clock = clock.now
	s.sampler = &gpuSampler{root: root}
	if err := s.Run(context.Background(), gpuJeff, prioWorkRoute, "", func(context.Context) error {
		clock.add(time.Second)
		s.tickPower()
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	s.mu.Lock()
	ses := s.endSession()
	s.mu.Unlock()
	if ses.EnergyMJ != 0 || ses.idleUW != defaultIdleMicroWatts {
		t.Fatalf("session = %+v", ses)
	}
}

func TestGPUPricesAndSavings(t *testing.T) {
	p := GPUPrices{}.withDefaults()
	if p.WhisperPerMinuteUSD != 0.006 || p.KWhUSD != 0.20 || p.RouteOutputPerMTokUSD != 0.50 {
		t.Fatalf("defaults = %+v", p)
	}
	if got := p.cloudUSD(gpuWhisper, 600_000, 0, 0); got < 0.0599 || got > 0.0601 {
		t.Fatalf("10 audio minutes = %v", got)
	}
	// 1M in + 1M out tokens = 0.10 + 0.50
	if got := p.cloudUSD(gpuQwen, 0, 1_000_000, 1_000_000); got < 0.5999 || got > 0.6001 {
		t.Fatalf("tokens = %v", got)
	}
	// 1 kWh = 3.6e9 mJ
	if got := p.powerUSD(3_600_000_000); got < 0.1999 || got > 0.2001 {
		t.Fatalf("1 kWh = %v", got)
	}
	h := metadataHub(t)
	h.Config.GPU.Prices = GPUPrices{KWhUSD: 1}
	now := time.Date(2026, 5, 10, 18, 0, 0, 0, time.UTC)
	at := func(d time.Duration) int64 { return now.Add(-d).UnixMilli() }
	metadataExec(t, h.db, `INSERT INTO gpu_sessions
		(model,loaded_at,unloaded_at,load_ms,busy_ms,jobs,vram_bytes,energy_mj)
		VALUES('whisper',?,?,1000,1000,1,0,?)`, at(time.Hour), at(time.Hour-time.Minute), 3_600_000)
	metadataExec(t, h.db, `INSERT INTO gpu_jobs(at,kind,model,wait_ms,run_ms,audio_ms)
		VALUES(?, 'transcribe','whisper',0,900,600000)`, at(time.Hour))
	metadataExec(t, h.db, `INSERT INTO gpu_jobs(at,kind,model,in_tokens,out_tokens)
		VALUES(?, 'route','qwen',2000000,1000000)`, at(time.Hour))
	g, err := h.gpuMetrics(7, now)
	if err != nil {
		t.Fatal(err)
	}
	if g.Prices.KWhUSD != 1 || g.Prices.WhisperPerMinuteUSD != 0.006 {
		t.Fatalf("prices = %+v", g.Prices)
	}
	var w, q metricGPUModel
	for _, m := range g.Models {
		if m.Model == "whisper" {
			w = m
		} else {
			q = m
		}
	}
	// 3.6e6 mJ = 0.001 kWh = $0.001 at $1/kWh
	if w.AudioMinutes != 10 || abs(w.PowerUSD-0.001) > 1e-9 || abs(w.CloudUSD-0.06) > 1e-9 ||
		abs(w.SavedUSD-0.059) > 1e-9 {
		t.Fatalf("whisper = %+v", w)
	}
	if q.InTokens != 2_000_000 || abs(q.CloudUSD-0.7) > 1e-9 || q.PowerUSD != 0 {
		t.Fatalf("qwen = %+v", q)
	}
	tot := g.Totals
	if abs(tot.CloudUSD-0.76) > 1e-9 || abs(tot.SavedUSD-0.759) > 1e-9 || abs(tot.KWh-0.001) > 1e-9 {
		t.Fatalf("totals = %+v", tot)
	}
	var daySaved float64
	for _, d := range g.Daily {
		daySaved += d.SavedUSD
	}
	if abs(daySaved-tot.SavedUSD) > 1e-9 {
		t.Fatalf("daily saved %v != total %v", daySaved, tot.SavedUSD)
	}
}

func abs(f float64) float64 {
	if f < 0 {
		return -f
	}
	return f
}

func TestQwenReportsTokens(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Write([]byte(`{"choices":[{"message":{"content":"{\"role\":\"x\"}"}}],` +
			`"usage":{"prompt_tokens":1800,"completion_tokens":60}}`))
	}))
	defer srv.Close()
	u := &gpuUsage{}
	ctx := context.WithValue(context.Background(), gpuUsageKey{}, u)
	if _, err := (&QwenRouter{URL: srv.URL}).ask(ctx, []byte(`{}`)); err != nil {
		t.Fatal(err)
	}
	if u.inTok != 1800 || u.outTok != 60 {
		t.Fatalf("usage = %+v", u)
	}
}

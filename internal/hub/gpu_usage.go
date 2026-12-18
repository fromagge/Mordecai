package hub

import (
	"context"
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

// What the GPU scheduler records about each model's use of the card: one gpu_sessions row per
// load session, one gpu_jobs row per job, and the live memory numbers read from sysfs.

const gpuDRMRoot = "/sys/class/drm"

// gpuSampler reads the card's memory and load from sysfs. The hub has two cards (the 4 GB
// discrete one and a small iGPU): it uses the one with the most VRAM. A nil sampler, or a box
// without a card, reads nothing.
type gpuSampler struct {
	root string // where card*/device lives; /sys/class/drm unless a test sets it

	mu   sync.Mutex
	card string // the chosen card's device dir
}

// GPUMemory is the card's live state, as the UI shows it.
type GPUMemory struct {
	Used        int64 `json:"vram_used"`
	Total       int64 `json:"vram_total"`
	BusyPercent int   `json:"busy_percent"`
	// Models is each model's last known VRAM use in bytes.
	Models map[string]int64 `json:"model_vram,omitempty"`
}

func readSysfsInt(path string) (int64, bool) {
	b, err := os.ReadFile(path)
	if err != nil {
		return 0, false
	}
	n, err := strconv.ParseInt(strings.TrimSpace(string(b)), 10, 64)
	return n, err == nil && n >= 0
}

// device is the chosen card's directory, found once and kept while it keeps answering.
func (g *gpuSampler) device() string {
	g.mu.Lock()
	defer g.mu.Unlock()
	if g.card != "" {
		if _, ok := readSysfsInt(filepath.Join(g.card, "mem_info_vram_total")); ok {
			return g.card
		}
		g.card = ""
	}
	root := g.root
	if root == "" {
		root = gpuDRMRoot
	}
	dirs, _ := filepath.Glob(filepath.Join(root, "card*", "device"))
	var best int64
	for _, d := range dirs {
		if total, ok := readSysfsInt(filepath.Join(d, "mem_info_vram_total")); ok && total > best {
			best, g.card = total, d
		}
	}
	return g.card
}

// sample reads the card; ok is false when there is none.
func (g *gpuSampler) sample() (m GPUMemory, ok bool) {
	if g == nil {
		return m, false
	}
	dev := g.device()
	if dev == "" {
		return m, false
	}
	total, ok1 := readSysfsInt(filepath.Join(dev, "mem_info_vram_total"))
	used, ok2 := readSysfsInt(filepath.Join(dev, "mem_info_vram_used"))
	if !ok1 || !ok2 {
		return m, false
	}
	busy, _ := readSysfsInt(filepath.Join(dev, "gpu_busy_percent"))
	return GPUMemory{Used: used, Total: total, BusyPercent: int(min(busy, 100))}, true
}

// power reads the card's average power draw in microwatts from its hwmon sensor.
func (g *gpuSampler) power() (int64, bool) {
	if g == nil {
		return 0, false
	}
	dev := g.device()
	if dev == "" {
		return 0, false
	}
	files, _ := filepath.Glob(filepath.Join(dev, "hwmon", "hwmon*", "power1_average"))
	for _, f := range files {
		if uw, ok := readSysfsInt(f); ok {
			return uw, true
		}
	}
	return 0, false
}

// defaultIdleMicroWatts is the card's idle draw until the hub has measured it.
const defaultIdleMicroWatts = 2_000_000

// gpuUsage is what a running job reports about its work, so it can be priced as a cloud call.
type gpuUsage struct {
	mu                     sync.Mutex
	audioMS, inTok, outTok int64
}

type gpuUsageKey struct{}

// gpuHintAudio tells the scheduler, for the job started with ctx, how long its audio is.
func gpuHintAudio(ctx context.Context, ms int64) context.Context {
	if ms <= 0 {
		return ctx
	}
	return context.WithValue(ctx, gpuUsageKey{}, &gpuUsage{audioMS: ms})
}

// gpuNoteTokens adds a routing call's tokens to the job running under ctx.
func gpuNoteTokens(ctx context.Context, in, out int) {
	if u, _ := ctx.Value(gpuUsageKey{}).(*gpuUsage); u != nil {
		u.mu.Lock()
		u.inTok += int64(in)
		u.outTok += int64(out)
		u.mu.Unlock()
	}
}

// gpuNoteAudio sets the job's audio length when the caller did not know it up front.
func gpuNoteAudio(ctx context.Context, ms int64) {
	if u, _ := ctx.Value(gpuUsageKey{}).(*gpuUsage); u != nil && ms > 0 {
		u.mu.Lock()
		u.audioMS = ms
		u.mu.Unlock()
	}
}

// gpuAudioHinted is whether the caller already gave the audio length.
func gpuAudioHinted(ctx context.Context) bool {
	u, _ := ctx.Value(gpuUsageKey{}).(*gpuUsage)
	return u != nil && u.audioMS > 0
}

// probeAudioMS measures a file's length with ffprobe; 0 when it cannot (the job then simply does
// not count toward the savings).
func probeAudioMS(ctx context.Context, path string) int64 {
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	out, err := exec.CommandContext(ctx, "ffprobe", "-v", "error", "-show_entries",
		"format=duration", "-of", "default=nw=1:nk=1", path).Output()
	if err != nil {
		return 0
	}
	sec, err := strconv.ParseFloat(strings.TrimSpace(string(out)), 64)
	if err != nil || sec <= 0 || sec > 36000 {
		return 0
	}
	return int64(sec * 1000)
}

// gpuSession is one load of a model, from its first health answer to its unload.
type gpuSession struct {
	Model      string
	LoadedAt   time.Time
	UnloadedAt time.Time
	LoadMS     int64
	BusyMS     int64
	Jobs       int
	EnergyMJ   int64 // millijoules drawn above the idle power while loaded
	VRAM       int64 // after the load minus the empty-card baseline; 0 when unknown

	baseline   int64
	baselineOK bool
	peak       int64 // highest used VRAM seen while loaded

	lastPowerAt time.Time
	idleUW      int64 // idle power this session is measured against
}

// gpuJobRow is one finished job.
type gpuJobRow struct {
	At     time.Time
	Kind   string
	Model  string
	WaitMS int64
	RunMS  int64
	// What the job did, for pricing it as a cloud call: audio length, or tokens read and written.
	AudioMS, InTokens, OutTokens int64
}

// beginSession starts recording a loaded model. t0 is when its unit was started and baseline the
// card's used memory just before that, while nothing was loaded. Callers hold mu.
func (s *gpuScheduler) beginSession(model string, t0 time.Time, base GPUMemory, baseOK bool) {
	now := s.now()
	ses := &gpuSession{
		Model: model, LoadedAt: now, LoadMS: now.Sub(t0).Milliseconds(),
		baseline: base.Used, baselineOK: baseOK, lastPowerAt: now, idleUW: s.idleUW,
	}
	if ses.idleUW <= 0 {
		ses.idleUW = defaultIdleMicroWatts
	}
	if m, ok := s.sampler.sample(); ok {
		ses.peak = m.Used
		if baseOK && m.Used > base.Used {
			ses.VRAM = m.Used - base.Used
		}
	}
	s.session = ses
	s.rememberVRAM(ses)
	if s.tickEvery > 0 {
		stop := make(chan struct{})
		s.tickStop = stop
		go func() {
			t := time.NewTicker(s.tickEvery)
			defer t.Stop()
			for {
				select {
				case <-stop:
					return
				case <-t.C:
					s.tickPower()
					s.changed()
				}
			}
		}()
	}
}

// tickPower adds the energy the card drew above idle since the last reading to the open session.
func (s *gpuScheduler) tickPower() {
	uw, ok := s.sampler.power()
	s.mu.Lock()
	defer s.mu.Unlock()
	s.addPower(uw, ok)
}

// addPower integrates one reading (a rectangle from the previous one). Callers hold mu.
func (s *gpuScheduler) addPower(uw int64, ok bool) {
	ses := s.session
	if ses == nil {
		return
	}
	now := s.now()
	dt := now.Sub(ses.lastPowerAt).Milliseconds()
	ses.lastPowerAt = now
	if ok && dt > 0 && uw > ses.idleUW {
		ses.EnergyMJ += (uw - ses.idleUW) * dt / 1_000_000
	}
}

// noteIdlePower remembers the lowest power seen while nothing was loaded.
func (s *gpuScheduler) noteIdlePower(uw int64, ok bool) {
	if ok && uw > 0 && (s.idleUW == 0 || uw < s.idleUW) {
		s.idleUW = uw
	}
}

func (s *gpuScheduler) rememberVRAM(ses *gpuSession) {
	v := ses.VRAM
	if v == 0 {
		v = ses.peak
	}
	if v > 0 {
		if s.vramBy == nil {
			s.vramBy = map[string]int64{}
		}
		s.vramBy[ses.Model] = v
	}
}

// endSession closes the open session and returns it for recording, or nil. Callers hold mu and
// pass the result to emitSession after unlocking.
func (s *gpuScheduler) endSession() *gpuSession {
	ses := s.session
	if ses == nil {
		return nil
	}
	s.session = nil
	if s.tickStop != nil {
		close(s.tickStop)
		s.tickStop = nil
	}
	uw, ok := s.sampler.power()
	s.addPower(uw, ok)
	ses.UnloadedAt = s.now()
	if ses.VRAM == 0 {
		ses.VRAM = ses.peak
	}
	s.rememberVRAM(ses)
	return ses
}

func (s *gpuScheduler) emitSession(ses *gpuSession) {
	if ses != nil && s.record != nil {
		s.record(*ses)
	}
}

// noteJob adds a finished job to the open session and the job log.
func (s *gpuScheduler) noteJob(job *gpuJob, usage *gpuUsage, started, ended time.Time) {
	m, sampled := s.sampler.sample()
	var audio, in, out int64
	usage.mu.Lock()
	audio, in, out = usage.audioMS, usage.inTok, usage.outTok
	usage.mu.Unlock()
	s.mu.Lock()
	run := ended.Sub(started).Milliseconds()
	if ses := s.session; ses != nil && ses.Model == job.model {
		ses.BusyMS += run
		ses.Jobs++
		if sampled && m.Used > ses.peak {
			ses.peak = m.Used
		}
	}
	s.mu.Unlock()
	if s.recordJob != nil {
		s.recordJob(gpuJobRow{
			At: ended, Kind: job.info(0).Kind, Model: job.model,
			WaitMS: max(job.grantedAt.Sub(job.queuedAt).Milliseconds(), 0), RunMS: run,
			AudioMS: audio, InTokens: in, OutTokens: out,
		})
	}
}

// memory is the card's live numbers with each model's last known VRAM; nil without a card.
func (s *gpuScheduler) memory() *GPUMemory {
	m, ok := s.sampler.sample()
	if !ok {
		return nil
	}
	s.mu.Lock()
	if len(s.vramBy) > 0 {
		m.Models = map[string]int64{}
		for k, v := range s.vramBy {
			m.Models[k] = v
		}
	}
	s.mu.Unlock()
	return &m
}

// initGPUUsage wires the scheduler's recording to the database and reads each model's last known
// VRAM so the card shows it before the model loads again.
func (h *Hub) initGPUUsage() {
	g := h.gpu
	g.sampler = &gpuSampler{}
	g.tickEvery = 5 * time.Second
	g.record = func(ses gpuSession) {
		_, err := h.db.Exec(`INSERT INTO gpu_sessions
			(model,loaded_at,unloaded_at,load_ms,busy_ms,jobs,vram_bytes,energy_mj)
			VALUES(?,?,?,?,?,?,?,?)`,
			ses.Model, ses.LoadedAt.UnixMilli(), ses.UnloadedAt.UnixMilli(), ses.LoadMS, ses.BusyMS,
			ses.Jobs, ses.VRAM, ses.EnergyMJ)
		if err != nil {
			log.Printf("gpu: recording %s session: %v", ses.Model, err)
		}
	}
	g.recordJob = func(j gpuJobRow) {
		_, err := h.db.Exec(`INSERT INTO gpu_jobs(at,kind,model,wait_ms,run_ms,audio_ms,in_tokens,out_tokens)
			VALUES(?,?,?,?,?,?,?,?)`,
			j.At.UnixMilli(), j.Kind, j.Model, j.WaitMS, j.RunMS, j.AudioMS, j.InTokens, j.OutTokens)
		if err != nil {
			log.Printf("gpu: recording %s job: %v", j.Model, err)
		}
	}
	rows, err := h.db.Query(`SELECT model,vram_bytes FROM gpu_sessions
		WHERE vram_bytes>0 ORDER BY id`)
	if err != nil {
		return
	}
	defer rows.Close()
	for rows.Next() {
		var model string
		var v int64
		if rows.Scan(&model, &v) == nil {
			if g.vramBy == nil {
				g.vramBy = map[string]int64{}
			}
			g.vramBy[model] = v
		}
	}
}

// Metrics: what the Overview dashboard shows of the GPU.

type metricGPUDay struct {
	Day       string  `json:"day"`
	Model     string  `json:"model"`
	LoadedSec float64 `json:"loaded_sec"`
	BusySec   float64 `json:"busy_sec"`
	SavedUSD  float64 `json:"saved_usd"`
}

type metricGPUModel struct {
	Model      string         `json:"model"`
	Loads      int            `json:"loads"`
	Jobs       int            `json:"jobs"`
	JobsByKind map[string]int `json:"jobs_by_kind"`
	BusySec    float64        `json:"busy_sec"`
	LoadedSec  float64        `json:"loaded_sec"`
	AvgLoadMS  int64          `json:"avg_load_ms"`
	AvgWaitMS  int64          `json:"avg_wait_ms"`
	VRAMBytes  int64          `json:"vram_bytes"`
	// SharePct is this model's part of all models' loaded time, 0-100.
	SharePct float64 `json:"share_pct"`
	// Units the cloud would have billed.
	AudioMinutes float64 `json:"audio_minutes"`
	InTokens     int64   `json:"in_tokens"`
	OutTokens    int64   `json:"out_tokens"`
	// CloudUSD is what the cloud API would have charged, PowerUSD the extra electricity the card
	// drew, SavedUSD the difference.
	CloudUSD float64 `json:"cloud_usd"`
	PowerUSD float64 `json:"power_usd"`
	SavedUSD float64 `json:"saved_usd"`
	KWh      float64 `json:"kwh"`
}

type metricGPUTotals struct {
	CloudUSD float64 `json:"cloud_usd"`
	PowerUSD float64 `json:"power_usd"`
	SavedUSD float64 `json:"saved_usd"`
	KWh      float64 `json:"kwh"`
}

type metricGPU struct {
	Daily  []metricGPUDay   `json:"daily"`
	Models []metricGPUModel `json:"models"`
	Totals metricGPUTotals  `json:"totals"`
	Prices GPUPrices        `json:"prices"`
}

// mjPerKWh is how many millijoules make a kilowatt-hour.
const mjPerKWh = 3.6e9

// cloudUSD is what a cloud API would have charged for the model's work: Whisper by the minute of
// audio, the routers by tokens. Other models have no cloud stand-in.
func (p GPUPrices) cloudUSD(model string, audioMS, inTok, outTok int64) float64 {
	if model == gpuWhisper {
		return float64(audioMS) / 60000 * p.WhisperPerMinuteUSD
	}
	return float64(inTok)/1e6*p.RouteInputPerMTokUSD + float64(outTok)/1e6*p.RouteOutputPerMTokUSD
}

func (p GPUPrices) powerUSD(energyMJ int64) float64 {
	return float64(energyMJ) / mjPerKWh * p.KWhUSD
}

// gpuMetrics sums the sessions that were loaded in the last `days` user days. A session counts
// on the day it was loaded, a job on the day it finished.
func (h *Hub) gpuMetrics(days int, now time.Time) (metricGPU, error) {
	prices := h.Config.GPU.Prices.withDefaults()
	out := metricGPU{Daily: []metricGPUDay{}, Models: []metricGPUModel{}, Prices: prices}
	start := userMidnight(now, days-1).UnixMilli()
	shift := dayShift(now)
	type dayKey struct{ day, model string }
	daily := map[dayKey]*metricGPUDay{}
	dayRow := func(day, model string) *metricGPUDay {
		k := dayKey{day, model}
		if daily[k] == nil {
			daily[k] = &metricGPUDay{Day: day, Model: model}
		}
		return daily[k]
	}
	rows, err := h.db.Query(zoned(`SELECT date(loaded_at/1000,'unixepoch','{shift}'),model,
		SUM(unloaded_at-loaded_at),SUM(busy_ms),SUM(energy_mj)
		FROM gpu_sessions WHERE loaded_at>=? GROUP BY 1,2`, shift), start)
	if err != nil {
		return out, err
	}
	for rows.Next() {
		var day, model string
		var loaded, busy, energy int64
		if err = rows.Scan(&day, &model, &loaded, &busy, &energy); err != nil {
			rows.Close()
			return out, err
		}
		d := dayRow(day, model)
		d.LoadedSec, d.BusySec = float64(loaded)/1000, float64(busy)/1000
		d.SavedUSD -= prices.powerUSD(energy)
	}
	err = rows.Err()
	rows.Close()
	if err != nil {
		return out, err
	}
	rows, err = h.db.Query(zoned(`SELECT date(at/1000,'unixepoch','{shift}'),model,
		SUM(audio_ms),SUM(in_tokens),SUM(out_tokens)
		FROM gpu_jobs WHERE at>=? GROUP BY 1,2`, shift), start)
	if err != nil {
		return out, err
	}
	for rows.Next() {
		var day, model string
		var audio, in, outTok int64
		if err = rows.Scan(&day, &model, &audio, &in, &outTok); err != nil {
			rows.Close()
			return out, err
		}
		dayRow(day, model).SavedUSD += prices.cloudUSD(model, audio, in, outTok)
	}
	err = rows.Err()
	rows.Close()
	if err != nil {
		return out, err
	}
	for _, d := range daily {
		out.Daily = append(out.Daily, *d)
	}
	sort.Slice(out.Daily, func(i, j int) bool {
		if out.Daily[i].Day != out.Daily[j].Day {
			return out.Daily[i].Day < out.Daily[j].Day
		}
		return out.Daily[i].Model < out.Daily[j].Model
	})
	byModel := map[string]*metricGPUModel{}
	get := func(model string) *metricGPUModel {
		m := byModel[model]
		if m == nil {
			m = &metricGPUModel{Model: model, JobsByKind: map[string]int{}}
			byModel[model] = m
		}
		return m
	}
	energy := map[string]int64{}
	rows, err = h.db.Query(`SELECT model,COUNT(*),SUM(unloaded_at-loaded_at),SUM(busy_ms),
		SUM(load_ms),SUM(CASE WHEN vram_bytes>0 THEN vram_bytes ELSE 0 END),
		SUM(vram_bytes>0),SUM(energy_mj) FROM gpu_sessions WHERE loaded_at>=? GROUP BY model`, start)
	if err != nil {
		return out, err
	}
	var totalLoaded float64
	for rows.Next() {
		var model string
		var loads, loaded, busy, load, vram, vramN, mj int64
		if err = rows.Scan(&model, &loads, &loaded, &busy, &load, &vram, &vramN, &mj); err != nil {
			rows.Close()
			return out, err
		}
		m := get(model)
		m.Loads, m.LoadedSec, m.BusySec = int(loads), float64(loaded)/1000, float64(busy)/1000
		if loads > 0 {
			m.AvgLoadMS = load / loads
		}
		if vramN > 0 {
			m.VRAMBytes = vram / vramN
		}
		energy[model] = mj
		totalLoaded += m.LoadedSec
	}
	err = rows.Err()
	rows.Close()
	if err != nil {
		return out, err
	}
	rows, err = h.db.Query(`SELECT model,kind,COUNT(*),SUM(wait_ms),SUM(audio_ms),SUM(in_tokens),
		SUM(out_tokens) FROM gpu_jobs WHERE at>=? GROUP BY model,kind`, start)
	if err != nil {
		return out, err
	}
	wait, audioMS := map[string]int64{}, map[string]int64{}
	for rows.Next() {
		var model, kind string
		var n, w, audio, in, outTok int64
		if err = rows.Scan(&model, &kind, &n, &w, &audio, &in, &outTok); err != nil {
			rows.Close()
			return out, err
		}
		m := get(model)
		m.JobsByKind[kind] = int(n)
		m.Jobs += int(n)
		m.InTokens += in
		m.OutTokens += outTok
		wait[model] += w
		audioMS[model] += audio
	}
	err = rows.Err()
	rows.Close()
	if err != nil {
		return out, err
	}
	for model, m := range byModel {
		if m.Jobs > 0 {
			m.AvgWaitMS = wait[model] / int64(m.Jobs)
		}
		if totalLoaded > 0 {
			m.SharePct = m.LoadedSec / totalLoaded * 100
		}
		m.AudioMinutes = float64(audioMS[model]) / 60000
		m.CloudUSD = prices.cloudUSD(model, audioMS[model], m.InTokens, m.OutTokens)
		m.PowerUSD = prices.powerUSD(energy[model])
		m.SavedUSD = m.CloudUSD - m.PowerUSD
		m.KWh = float64(energy[model]) / mjPerKWh
		out.Totals.CloudUSD += m.CloudUSD
		out.Totals.PowerUSD += m.PowerUSD
		out.Totals.KWh += m.KWh
		out.Models = append(out.Models, *m)
	}
	out.Totals.SavedUSD = out.Totals.CloudUSD - out.Totals.PowerUSD
	sort.Slice(out.Models, func(i, j int) bool {
		if out.Models[i].LoadedSec != out.Models[j].LoadedSec {
			return out.Models[i].LoadedSec > out.Models[j].LoadedSec
		}
		return out.Models[i].Model < out.Models[j].Model
	})
	return out, nil
}

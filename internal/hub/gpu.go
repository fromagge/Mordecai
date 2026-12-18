package hub

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"os/exec"
	"strings"
	"sync"
	"time"
)

// The hub's GPU is a 4 GB card: one model is loaded at a time. Jobs queue by priority; the
// scheduler stops the loaded model's systemd unit, starts the one the next job needs, waits for
// it to answer, runs the job, and unloads the model after it has been idle for a while. A job
// that is running is never preempted. With [gpu] off nothing is controlled and jobs just run.

// GPU models, the names jobs ask for.
const (
	gpuWhisper = "whisper"
	gpuJeff    = "jeff"
	gpuQwen    = "qwen"
)

// Queue priorities; lower runs first.
const (
	prioVoice = iota
	prioWorkRoute
	prioPersonalRoute
	prioBackground
)

// Scheduler states.
const (
	gpuOff     = "off"     // nothing loaded
	gpuLoading = "loading" // a model is starting (or the other one stopping)
	gpuBusy    = "busy"    // a job runs
	gpuIdle    = "idle"    // a model is loaded and nothing runs
)

const (
	defaultGPUIdle        = 60 * time.Second
	defaultGPULoadTimeout = 60 * time.Second
	gpuHealthPoll         = 250 * time.Millisecond
	gpuStopTimeout        = 30 * time.Second
)

// errGPUBusy is what TryRun returns when the GPU is not free right now.
var errGPUBusy = errors.New("gpu is busy")

// GPUConfig is hub.toml's [gpu]. Everything is optional; without enabled = true no unit is ever
// controlled.
type GPUConfig struct {
	Enabled     bool      `toml:"enabled"`
	Idle        string    `toml:"idle"`
	LoadTimeout string    `toml:"load_timeout"`
	Units       GPUUnits  `toml:"units"`
	Prices      GPUPrices `toml:"prices"`
}

// GPUUnits are the systemd unit of each model.
type GPUUnits struct {
	Whisper string `toml:"whisper"`
	Jeff    string `toml:"jeff"`
	Qwen    string `toml:"qwen"`
}

// GPUPrices is what the dashboard prices a local job at: the cloud API it would otherwise have
// used, and the electricity the card drew. Zero or missing values take the defaults.
type GPUPrices struct {
	WhisperPerMinuteUSD   float64 `toml:"whisper_per_minute_usd" json:"whisper_per_minute_usd"`
	RouteInputPerMTokUSD  float64 `toml:"route_input_per_mtok_usd" json:"route_input_per_mtok_usd"`
	RouteOutputPerMTokUSD float64 `toml:"route_output_per_mtok_usd" json:"route_output_per_mtok_usd"`
	KWhUSD                float64 `toml:"kwh_usd" json:"kwh_usd"`
}

// withDefaults fills the unset prices: OpenAI Whisper (whisper-1), Claude Haiku 5.5 and 0.20 $/kWh.
func (p GPUPrices) withDefaults() GPUPrices {
	set := func(v *float64, def float64) {
		if *v <= 0 {
			*v = def
		}
	}
	set(&p.WhisperPerMinuteUSD, 0.006)
	set(&p.RouteInputPerMTokUSD, 0.10)
	set(&p.RouteOutputPerMTokUSD, 0.50)
	set(&p.KWhUSD, 0.20)
	return p
}

// QwenConfig is hub.toml's [qwen]: the local routing model for Personal chats.
type QwenConfig struct {
	URL     string `toml:"url"`
	Timeout string `toml:"timeout"`
}

func parseDur(s string, def time.Duration) time.Duration {
	if d, err := time.ParseDuration(s); err == nil && d > 0 {
		return d
	}
	return def
}

func (c GPUConfig) unit(model string) string {
	u := map[string]string{
		gpuWhisper: firstNonEmptyString(c.Units.Whisper, "whisper-server.service"),
		gpuJeff:    firstNonEmptyString(c.Units.Jeff, "jeff.service"),
		gpuQwen:    firstNonEmptyString(c.Units.Qwen, "qwen.service"),
	}
	return u[model]
}

// gpuUnitControl starts and stops a model's service.
type gpuUnitControl interface {
	Start(ctx context.Context, unit string) error
	Stop(ctx context.Context, unit string) error
}

// systemctlUnits is the real unit control: systemctl through polkit, no shell.
type systemctlUnits struct{}

func (systemctlUnits) run(ctx context.Context, verb, unit string) error {
	out, err := exec.CommandContext(ctx, "systemctl", verb, unit).CombinedOutput()
	if err != nil {
		return fmt.Errorf("systemctl %s %s: %v: %s", verb, unit, err,
			clip(strings.TrimSpace(string(out)), 200))
	}
	return nil
}

func (s systemctlUnits) Start(ctx context.Context, unit string) error {
	return s.run(ctx, "start", unit)
}

func (s systemctlUnits) Stop(ctx context.Context, unit string) error {
	return s.run(ctx, "stop", unit)
}

// GPUJob is a running or queued job as the status shows it.
type GPUJob struct {
	Kind      string `json:"kind"` // transcribe | route | background
	Model     string `json:"model"`
	Priority  int    `json:"priority"`
	SessionID string `json:"session_id,omitempty"`
	// Position is the 1-based place in the queue; 0 for the running job.
	Position int `json:"position"`
	// QueuedAt is when the job asked for the GPU (RFC 3339).
	QueuedAt string `json:"queued_at"`
}

// GPUSnapshot is the scheduler's state, pushed to the UI next to the AI health.
type GPUSnapshot struct {
	Enabled bool              `json:"enabled"`
	Loaded  string            `json:"loaded"` // model name, "" when off
	State   string            `json:"state"`  // off | loading | busy | idle
	Running *GPUJob           `json:"running,omitempty"`
	Queue   []GPUJob          `json:"queue"`
	Errors  map[string]string `json:"errors,omitempty"` // last load error per model
	// Memory is the card's live memory and load; absent when the hub has no GPU to read.
	Memory *GPUMemory `json:"memory,omitempty"`
}

type gpuJob struct {
	model, session string
	prio           int
	seq            int
	queuedAt       time.Time
	grantedAt      time.Time
	granted        chan struct{}
	loading        bool
}

func (j *gpuJob) info(pos int) GPUJob {
	kind := "background"
	switch j.prio {
	case prioVoice:
		kind = "transcribe"
	case prioWorkRoute, prioPersonalRoute:
		kind = "route"
	}
	return GPUJob{
		Kind: kind, Model: j.model, Priority: j.prio, SessionID: j.session, Position: pos,
		QueuedAt: j.queuedAt.UTC().Format(time.RFC3339),
	}
}

// gpuScheduler serialises the GPU. Its zero value, and a nil pointer, run jobs directly.
type gpuScheduler struct {
	cfg    GPUConfig
	units  gpuUnitControl
	health func(ctx context.Context, model string) error // nil error: the model answers
	// afterFunc and clock are replaced in tests.
	afterFunc func(d time.Duration, f func()) (stop func())
	clock     func() time.Time
	onChange  func() // called without mu held

	// Usage recording; all optional. record gets each finished load session and recordJob each
	// finished job, both called without mu held.
	sampler   *gpuSampler
	record    func(gpuSession)
	recordJob func(gpuJobRow)
	tickEvery time.Duration // how often the UI is told to re-read the card while a model is loaded

	mu       sync.Mutex
	loaded   string
	running  *gpuJob
	queue    []*gpuJob
	stopping bool // the idle unload is running
	seq      int
	idleStop func()
	idleGen  int
	lastErr  map[string]string
	session  *gpuSession      // the open load session, nil when nothing is loaded
	tickStop chan struct{}    // ends the loaded-model ticker
	vramBy   map[string]int64 // last known VRAM per model
	idleUW   int64            // lowest card power seen while nothing was loaded, microwatts
}

func newGPUScheduler(cfg GPUConfig, units gpuUnitControl) *gpuScheduler {
	return &gpuScheduler{cfg: cfg, units: units}
}

func (s *gpuScheduler) enabled() bool { return s != nil && s.cfg.Enabled && s.units != nil }

func (s *gpuScheduler) now() time.Time {
	if s.clock != nil {
		return s.clock()
	}
	return time.Now()
}

func (s *gpuScheduler) after(d time.Duration, f func()) func() {
	if s.afterFunc != nil {
		return s.afterFunc(d, f)
	}
	t := time.AfterFunc(d, f)
	return func() { t.Stop() }
}

func (s *gpuScheduler) changed() {
	if s.onChange != nil {
		s.onChange()
	}
}

// Run queues a job for model and calls fn once the model is loaded and the job's turn has come.
// A job whose ctx ends while it waits is dropped. fn's error is returned.
func (s *gpuScheduler) Run(
	ctx context.Context, model string, prio int, sessionID string,
	fn func(context.Context) error,
) error {
	if !s.enabled() {
		return fn(ctx)
	}
	return s.run(ctx, model, prio, sessionID, false, fn)
}

// TryRun is Run, but only when nothing runs and nothing waits right now; otherwise it returns
// errGPUBusy at once. Loading the model when it is not loaded still counts as free.
func (s *gpuScheduler) TryRun(
	ctx context.Context, model, sessionID string, fn func(context.Context) error,
) error {
	if !s.enabled() {
		return fn(ctx)
	}
	return s.run(ctx, model, prioWorkRoute, sessionID, true, fn)
}

func (s *gpuScheduler) run(
	ctx context.Context, model string, prio int, sessionID string, try bool,
	fn func(context.Context) error,
) error {
	if s.cfg.unit(model) == "" {
		return fmt.Errorf("gpu: unknown model %q", model)
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	job := &gpuJob{
		model: model, session: sessionID, prio: prio, queuedAt: s.now(),
		granted: make(chan struct{}),
	}
	s.mu.Lock()
	if try && (s.running != nil || len(s.queue) > 0 || s.stopping) {
		s.mu.Unlock()
		return errGPUBusy
	}
	s.seq++
	job.seq = s.seq
	s.queue = append(s.queue, job)
	s.pump()
	s.mu.Unlock()
	s.changed()

	select {
	case <-job.granted:
	case <-ctx.Done():
		s.mu.Lock()
		granted := s.running == job
		if !granted {
			s.removeQueued(job)
		}
		s.mu.Unlock()
		if !granted {
			s.changed()
			return ctx.Err()
		}
		// The turn came at the same moment: give it back.
		s.release(job)
		return ctx.Err()
	}
	defer s.release(job)

	if err := s.ensureLoaded(ctx, job); err != nil {
		return err
	}
	// The job reports its audio length or tokens through ctx (gpuNoteTokens, gpuNoteAudio).
	usage := &gpuUsage{}
	if hint, _ := ctx.Value(gpuUsageKey{}).(*gpuUsage); hint != nil {
		usage.audioMS = hint.audioMS
	}
	started := s.now()
	err := fn(context.WithValue(ctx, gpuUsageKey{}, usage))
	s.noteJob(job, usage, started, s.now())
	return err
}

// pump grants the GPU to the best waiting job when it is free. Callers hold mu.
func (s *gpuScheduler) pump() {
	if s.running != nil || s.stopping || len(s.queue) == 0 {
		return
	}
	best := 0
	for i, j := range s.queue {
		if j.prio < s.queue[best].prio {
			best = i
		}
	}
	job := s.queue[best]
	s.queue = append(s.queue[:best], s.queue[best+1:]...)
	s.running = job
	job.grantedAt = s.now()
	s.cancelIdle()
	close(job.granted)
}

func (s *gpuScheduler) removeQueued(job *gpuJob) {
	for i, j := range s.queue {
		if j == job {
			s.queue = append(s.queue[:i], s.queue[i+1:]...)
			return
		}
	}
}

func (s *gpuScheduler) cancelIdle() {
	s.idleGen++
	if s.idleStop != nil {
		s.idleStop()
		s.idleStop = nil
	}
}

func (s *gpuScheduler) release(job *gpuJob) {
	s.mu.Lock()
	if s.running == job {
		s.running = nil
		s.pump()
		if s.running == nil && s.loaded != "" && !s.stopping {
			s.cancelIdle()
			gen := s.idleGen
			s.idleStop = s.after(parseDur(s.cfg.Idle, defaultGPUIdle), func() { s.idleUnload(gen) })
		}
	}
	s.mu.Unlock()
	s.changed()
}

// idleUnload stops the loaded model when nothing came since the timer was set.
func (s *gpuScheduler) idleUnload(gen int) {
	s.mu.Lock()
	if gen != s.idleGen || s.running != nil || len(s.queue) > 0 || s.loaded == "" || s.stopping {
		s.mu.Unlock()
		return
	}
	model := s.loaded
	s.stopping = true
	s.mu.Unlock()
	s.changed()

	ctx, cancel := context.WithTimeout(context.Background(), gpuStopTimeout)
	err := s.units.Stop(ctx, s.cfg.unit(model))
	cancel()

	s.mu.Lock()
	s.stopping = false
	var ended *gpuSession
	if err == nil {
		s.loaded = ""
		ended = s.endSession()
	} else {
		s.setErr(model, "Stopping failed: "+err.Error())
	}
	s.pump()
	s.mu.Unlock()
	s.emitSession(ended)
	s.changed()
}

func (s *gpuScheduler) setErr(model, msg string) {
	if s.lastErr == nil {
		s.lastErr = map[string]string{}
	}
	if msg == "" {
		delete(s.lastErr, model)
	} else {
		s.lastErr[model] = msg
	}
}

// ensureLoaded makes job's model the loaded one: stops the other, starts this, waits for health.
func (s *gpuScheduler) ensureLoaded(ctx context.Context, job *gpuJob) error {
	s.mu.Lock()
	cur := s.loaded
	s.mu.Unlock()
	if cur == job.model {
		return nil
	}
	s.mu.Lock()
	job.loading = true
	s.mu.Unlock()
	s.changed()
	defer func() {
		s.mu.Lock()
		job.loading = false
		s.mu.Unlock()
	}()

	// Stop and start use their own context: a caller that gives up must not leave a unit
	// half-switched.
	if cur != "" {
		sctx, cancel := context.WithTimeout(context.Background(), gpuStopTimeout)
		err := s.units.Stop(sctx, s.cfg.unit(cur))
		cancel()
		if err != nil {
			s.mu.Lock()
			s.setErr(cur, "Stopping failed: "+err.Error())
			s.mu.Unlock()
			return err
		}
		s.mu.Lock()
		s.loaded = ""
		ended := s.endSession()
		s.mu.Unlock()
		s.emitSession(ended)
		s.changed()
	}
	base, baseOK := s.sampler.sample()
	idleUW, idleOK := s.sampler.power()
	s.mu.Lock()
	s.noteIdlePower(idleUW, idleOK)
	s.mu.Unlock()
	t0 := s.now()
	loadTimeout := parseDur(s.cfg.LoadTimeout, defaultGPULoadTimeout)
	sctx, cancel := context.WithTimeout(context.Background(), loadTimeout)
	err := s.units.Start(sctx, s.cfg.unit(job.model))
	cancel()
	if err == nil {
		s.mu.Lock()
		s.loaded = job.model
		s.mu.Unlock()
		err = s.waitHealthy(ctx, job.model, loadTimeout)
	}
	s.mu.Lock()
	if err != nil {
		if ctx.Err() == nil {
			s.setErr(job.model, "Loading failed: "+err.Error())
		}
	} else {
		s.setErr(job.model, "")
		s.beginSession(job.model, t0, base, baseOK)
	}
	s.mu.Unlock()
	if err != nil {
		// Leave nothing half-started on the card.
		sctx, cancel := context.WithTimeout(context.Background(), gpuStopTimeout)
		_ = s.units.Stop(sctx, s.cfg.unit(job.model))
		cancel()
		s.mu.Lock()
		s.loaded = ""
		s.mu.Unlock()
	}
	s.changed()
	return err
}

func (s *gpuScheduler) waitHealthy(ctx context.Context, model string, limit time.Duration) error {
	if s.health == nil {
		return nil
	}
	ctx, cancel := context.WithTimeout(ctx, limit)
	defer cancel()
	var last error
	for {
		if last = s.health(ctx, model); last == nil {
			return nil
		}
		select {
		case <-ctx.Done():
			return fmt.Errorf("%s did not become healthy in %s: %v", model, limit, last)
		case <-time.After(gpuHealthPoll):
		}
	}
}

// Position is a session's 1-based place in the queue; 0 when it is not waiting.
func (s *gpuScheduler) Position(sessionID string) int {
	if s == nil || sessionID == "" {
		return 0
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	for i, j := range s.sortedQueue() {
		if j.session == sessionID {
			return i + 1
		}
	}
	return 0
}

// sortedQueue is the queue in the order it will run. Callers hold mu.
func (s *gpuScheduler) sortedQueue() []*gpuJob {
	q := append([]*gpuJob(nil), s.queue...)
	for i := 1; i < len(q); i++ { // insertion sort: short, and stable
		for k := i; k > 0 && (q[k].prio < q[k-1].prio ||
			q[k].prio == q[k-1].prio && q[k].seq < q[k-1].seq); k-- {
			q[k], q[k-1] = q[k-1], q[k]
		}
	}
	return q
}

// Snapshot is the state for the UI.
func (s *gpuScheduler) Snapshot() GPUSnapshot {
	if !s.enabled() {
		return GPUSnapshot{Enabled: false, State: gpuOff, Queue: []GPUJob{}}
	}
	mem := s.memory()
	s.mu.Lock()
	defer s.mu.Unlock()
	snap := GPUSnapshot{Enabled: true, Memory: mem, Loaded: s.loaded, State: gpuOff, Queue: []GPUJob{}}
	for i, j := range s.sortedQueue() {
		snap.Queue = append(snap.Queue, j.info(i+1))
	}
	if len(s.lastErr) > 0 {
		snap.Errors = map[string]string{}
		for k, v := range s.lastErr {
			snap.Errors[k] = v
		}
	}
	switch {
	case s.running != nil:
		r := s.running.info(0)
		snap.Running = &r
		snap.State = gpuBusy
		if s.running.loading {
			snap.State = gpuLoading
		}
	case s.stopping:
		snap.State = gpuLoading
	case s.loaded != "":
		snap.State = gpuIdle
	}
	return snap
}

// httpHealth is the model health probe: a GET that answers 200 once the server is up.
func httpHealth(ctx context.Context, url string) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return err
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		return err
	}
	res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return fmt.Errorf("health answered %s", res.Status)
	}
	return nil
}

// gpuHealthURL is where a model answers once it is up: llama-server has /health, whisper-server
// answers 200 on its root page.
func (h *Hub) gpuHealthURL(model string) string {
	origin := func(raw, def string) string {
		u, err := url.Parse(strings.TrimSpace(raw))
		if err != nil || u.Host == "" {
			return def
		}
		return u.Scheme + "://" + u.Host
	}
	switch model {
	case gpuWhisper:
		cfg, _ := h.transcribeConfig()
		return origin(cfg.URL, "http://127.0.0.1:8178") + "/"
	case gpuJeff:
		return origin(h.settings().Jeff.URL, defaultJeffURL) + "/health"
	case gpuQwen:
		return origin(h.Config.Qwen.URL, "http://127.0.0.1:8096") + "/health"
	}
	return ""
}

// initGPU builds the hub's scheduler from [gpu]. Without enabled = true it is a passthrough.
func (h *Hub) initGPU() {
	h.gpu = newGPUScheduler(h.Config.GPU, systemctlUnits{})
	h.gpu.health = func(ctx context.Context, model string) error {
		return httpHealth(ctx, h.gpuHealthURL(model))
	}
	h.gpu.onChange = func() { go h.pushAIHealth() }
	h.initGPUUsage()
	h.aiHealth.mu.Lock()
	h.aiHealth.onChange = func() { go h.pushAIHealth() }
	h.aiHealth.mu.Unlock()
}

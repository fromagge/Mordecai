package hub

import (
	"context"
	"errors"
	"log/slog"
	"net"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/example/switchboard/internal/proto"
)

// AI health watches the local AI services, Jeff (routing) and Whisper (voice notes), without
// adding load: every real call is a sample and nothing is probed, because a probe would load a
// model onto the GPU for nothing. Which model is loaded, running or queued comes from the GPU
// scheduler. A service that falls back to the CPU still answers, only slowly, so a slow answer is
// a state of its own. Nothing here is stored.

const (
	aiRing = 10 // samples kept per service

	jeffSlowMS     = 400 // slow when the median of the last aiJeffWindow samples is above this
	aiJeffWindow   = 5
	jeffDownErrors = 3 // down when this many samples in a row failed without a timeout

	whisperDownErrors = 2 // down when this many samples in a row failed

	routeWarnEvery = 10 * time.Minute // one "routing: no answer" warning per step in this time

	aiOK, aiSlow, aiDown, aiOff = "ok", "slow", "down", "off"
	aiJeff, aiWhisper           = "jeff", "whisper"
)

type aiSample struct {
	At      time.Time
	MS      int64
	Err     string
	Timeout bool
}

type aiService struct {
	samples []aiSample
	status  string
	since   time.Time
}

// AIHealth is one service's state as the API and the status bar show it.
type AIHealth struct {
	Service  string `json:"service"`
	Status   string `json:"status"`
	MedianMS int64  `json:"median_ms"`
	Error    string `json:"error,omitempty"`
	Since    string `json:"since,omitempty"`
	// LastAt is when the last call finished; empty before the first.
	LastAt string `json:"last_at,omitempty"`
	// State is the model on the GPU: off (not loaded), loading, busy, idle (loaded, nothing
	// running) or queued (waiting for its turn). Empty when the GPU queue is not in use.
	State string `json:"state,omitempty"`
	// Queued is how many of this service's jobs wait for the GPU.
	Queued int `json:"queued,omitempty"`
}

type aiHealthTracker struct {
	mu        sync.Mutex
	svc       map[string]*aiService
	routeWarn map[string]time.Time
	now       func() time.Time // tests replace it
	onChange  func()           // called without mu held after a status change
}

func (t *aiHealthTracker) clock() time.Time {
	if t.now != nil {
		return t.now()
	}
	return time.Now()
}

func isTimeoutErr(err error) bool {
	var ne net.Error
	if errors.Is(err, context.DeadlineExceeded) || errors.As(err, &ne) && ne.Timeout() {
		return true
	}
	// Jeff wraps the cause as text, which drops the chain.
	m := strings.ToLower(err.Error())
	return strings.Contains(m, "deadline exceeded") || strings.Contains(m, "timed out") ||
		strings.Contains(m, "timeout")
}

func (t *aiHealthTracker) recordJeff(d time.Duration, err error) {
	t.record(aiJeff, d, err)
}

// recordWhisper takes real calls only for errors; their length follows the audio, so it says
// nothing about speed.
func (t *aiHealthTracker) recordWhisper(d time.Duration, err error) {
	t.record(aiWhisper, d, err)
}

func (t *aiHealthTracker) record(name string, d time.Duration, err error) {
	s := aiSample{At: t.clock(), MS: d.Milliseconds()}
	if err != nil {
		s.Err = clip(err.Error(), 200)
		s.Timeout = isTimeoutErr(err)
	}
	t.mu.Lock()
	if t.svc == nil {
		t.svc = map[string]*aiService{}
	}
	sv := t.svc[name]
	if sv == nil {
		sv = &aiService{status: aiOK, since: s.At}
		t.svc[name] = sv
	}
	sv.samples = append(sv.samples, s)
	if len(sv.samples) > aiRing {
		sv.samples = sv.samples[len(sv.samples)-aiRing:]
	}
	view := aiView(name, sv)
	changed := view.Status != sv.status
	if changed {
		sv.status, sv.since = view.Status, s.At
		view.Since = s.At.UTC().Format(time.RFC3339)
	}
	notify := t.onChange
	t.mu.Unlock()
	if !changed {
		return
	}
	if view.Status == aiOK {
		slog.Info("ai service recovered", "service", name, "status", view.Status,
			"median_ms", view.MedianMS)
	} else {
		slog.Warn("ai service degraded", "service", name, "status", view.Status,
			"median_ms", view.MedianMS, "error", view.Error)
	}
	if notify != nil {
		notify()
	}
}

// aiView derives a service's status from its samples.
func aiView(name string, sv *aiService) AIHealth {
	v := AIHealth{Service: name, Status: aiOK}
	smp := sv.samples
	allFailed := func(n int) (string, bool) { // the last n samples all failed
		if len(smp) < n {
			return "", false
		}
		for _, s := range smp[len(smp)-n:] {
			if s.Err == "" {
				return "", false
			}
		}
		return smp[len(smp)-1].Err, true
	}
	if name == aiJeff {
		// A timeout counts as at least "slow": it enters the median above the threshold.
		var ms []int64
		for _, s := range smp[max(0, len(smp)-aiJeffWindow):] {
			switch {
			case s.Timeout:
				ms = append(ms, max(s.MS, jeffSlowMS+1))
			case s.Err == "":
				ms = append(ms, s.MS)
			}
		}
		v.MedianMS = median(ms)
		down := len(smp) >= jeffDownErrors
		for _, s := range smp[max(0, len(smp)-jeffDownErrors):] {
			down = down && s.Err != "" && !s.Timeout
		}
		switch {
		case down:
			v.Status, v.Error = aiDown, smp[len(smp)-1].Err
		case len(ms) > 0 && v.MedianMS > jeffSlowMS:
			v.Status = aiSlow
			for i := len(smp) - 1; i >= 0; i-- {
				if smp[i].Err != "" {
					v.Error = smp[i].Err
					break
				}
			}
		}
		return v
	}
	if e, ok := allFailed(whisperDownErrors); ok {
		v.Status, v.Error = aiDown, e
	}
	return v
}

func median(ms []int64) int64 {
	if len(ms) == 0 {
		return 0
	}
	c := append([]int64(nil), ms...)
	sort.Slice(c, func(i, j int) bool { return c[i] < c[j] })
	return c[len(c)/2]
}

// snapshot lists both services; off reports the ones that are not configured or switched off.
func (t *aiHealthTracker) snapshot(off func(name string) bool) []AIHealth {
	t.mu.Lock()
	defer t.mu.Unlock()
	out := make([]AIHealth, 0, 2)
	for _, name := range []string{aiJeff, aiWhisper} {
		v := AIHealth{Service: name, Status: aiOff}
		if !off(name) {
			v = AIHealth{Service: name, Status: aiOK}
			if sv := t.svc[name]; sv != nil {
				v = aiView(name, sv)
				if n := len(sv.samples); n > 0 {
					v.LastAt = sv.samples[n-1].At.UTC().Format(time.RFC3339)
				}
				v.Status = sv.status
				if !sv.since.IsZero() && sv.status != aiOK {
					v.Since = sv.since.UTC().Format(time.RFC3339)
				}
			}
		}
		out = append(out, v)
	}
	return out
}

// allowRouteWarn says whether the routing warning for step may be logged now.
func (t *aiHealthTracker) allowRouteWarn(step string) bool {
	t.mu.Lock()
	defer t.mu.Unlock()
	if t.routeWarn == nil {
		t.routeWarn = map[string]time.Time{}
	}
	now := t.clock()
	if last, ok := t.routeWarn[step]; ok && now.Sub(last) < routeWarnEvery {
		return false
	}
	t.routeWarn[step] = now
	return true
}

// observedJeff samples every real routing call.
type observedJeff struct {
	inner jeffChooser
	t     *aiHealthTracker
}

func (o observedJeff) Choose(
	ctx context.Context, state []JeffPair, ask string, opts []JeffOption,
) ([]JeffChoice, error) {
	started := time.Now()
	c, err := o.inner.Choose(ctx, state, ask, opts)
	// Bad input and a caller that gave up say nothing about the service.
	if err == nil || errors.Is(err, ErrJeffUnavailable) && !errors.Is(ctx.Err(), context.Canceled) {
		o.t.recordJeff(time.Since(started), err)
	}
	return c, err
}

// aiHealthOff is whether a service is not set up, or switched off in Settings.
func (h *Hub) aiHealthOff(name string) bool {
	if name == aiJeff {
		return h.jeffRaw() == nil
	}
	cfg, ok := h.transcribeConfig()
	return !ok || cfg.URL == ""
}

// aiHealthState is the services' health, each with the GPU state of its model.
func (h *Hub) aiHealthState() []AIHealth {
	list := h.aiHealth.snapshot(h.aiHealthOff)
	snap := h.gpu.Snapshot()
	if !snap.Enabled {
		return list
	}
	for i := range list {
		v := &list[i]
		if v.Status == aiOff {
			continue
		}
		v.State = gpuOff
		if snap.Loaded == v.Service {
			v.State = gpuIdle
			if snap.Running != nil && snap.Running.Model == v.Service {
				v.State = snap.State
			}
		}
		for _, j := range snap.Queue {
			if j.Model == v.Service {
				v.Queued++
			}
		}
		if v.State == gpuOff && v.Queued > 0 {
			v.State = "queued"
		}
		// A model that would not load is down, whatever the last calls said.
		if e := snap.Errors[v.Service]; e != "" {
			v.Status, v.Error = aiDown, e
		}
	}
	return list
}

// pushAIHealth tells the web clients the services' state and the GPU queue.
func (h *Hub) pushAIHealth() {
	list, snap := h.aiHealthState(), h.gpu.Snapshot()
	h.mu.Lock()
	defer h.mu.Unlock()
	if !h.closed {
		h.broadcast(proto.Message{
			Type: "ai_health.updated", AIHealth: proto.Raw(list), GPU: proto.Raw(snap),
		})
	}
}

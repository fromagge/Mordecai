package hub

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"sync"
	"time"
)

// PortalStatus is one row of the Portals page: is the app reachable, and what it says it is doing.
type PortalStatus struct {
	Name   string `json:"name"`
	Public bool   `json:"public"`
	Up     bool   `json:"up"`
	Ms     int64  `json:"ms"`
	Error  string `json:"error,omitempty"`
	// Title, Live, Summary and Detail come from the app's optional GET /api/status
	// ({"title": "DJ X", "live": true, "summary": "Playing …", "detail": "Song 2 of 6"}).
	Title   string `json:"title,omitempty"`
	Live    bool   `json:"live"`
	Summary string `json:"summary,omitempty"`
	Detail  string `json:"detail,omitempty"`
}

const portalProbeTimeout = 3 * time.Second

// portalsAPI serves GET /api/portals: every configured portal, probed in parallel.
func (h *Hub) portalsAPI(w http.ResponseWriter, r *http.Request) bool {
	if r.URL.Path != "/api/portals" || r.Method != "GET" {
		return false
	}
	targets := h.settings().Portals
	out := make([]PortalStatus, len(targets))
	var wg sync.WaitGroup
	for i, t := range targets {
		wg.Add(1)
		go func() {
			defer wg.Done()
			out[i] = probePortal(r.Context(), t)
		}()
	}
	wg.Wait()
	respond(w, 200, out)
	return true
}

// probePortal asks the app for /api/status. Any HTTP answer means the app (and its tunnel) is up;
// a JSON body with a summary adds what it is doing.
func probePortal(ctx context.Context, t PortalTargetSettings) PortalStatus {
	st := PortalStatus{Name: t.Name, Public: t.Public}
	ctx, cancel := context.WithTimeout(ctx, portalProbeTimeout)
	defer cancel()
	req, err := http.NewRequestWithContext(
		ctx,
		"GET",
		strings.TrimRight(t.URL, "/")+"/api/status",
		nil,
	)
	if err != nil {
		st.Error = "bad url"
		return st
	}
	start := time.Now()
	res, err := http.DefaultClient.Do(req)
	st.Ms = time.Since(start).Milliseconds()
	if err != nil {
		st.Error = "unreachable"
		if ctx.Err() != nil {
			st.Error = "timed out"
		}
		return st
	}
	defer res.Body.Close()
	st.Up = res.StatusCode < 500
	if !st.Up {
		st.Error = res.Status
		return st
	}
	if res.StatusCode == 200 &&
		strings.HasPrefix(res.Header.Get("Content-Type"), "application/json") {
		var body struct {
			Title   string `json:"title"`
			Live    bool   `json:"live"`
			Summary string `json:"summary"`
			Detail  string `json:"detail"`
		}
		if json.NewDecoder(io.LimitReader(res.Body, 64<<10)).Decode(&body) == nil {
			st.Title, st.Live = body.Title, body.Live
			st.Summary, st.Detail = body.Summary, body.Detail
		}
	}
	return st
}

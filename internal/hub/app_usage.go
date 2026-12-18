package hub

import (
	"database/sql"
	"errors"
	"net/http"
	"slices"
	"strconv"
	"time"
)

// How Mordecai gets used, kept on the hub only: which views are opened and for how long, which
// controls are used there, keyboard shortcuts, and which node calls each view makes. The browser
// records labels and view names, never what's on screen. The raw trail is kept usageRawKeep, then
// rolled up into daily counts kept usageDailyKeep. Diagnostic sessions (mint-session, "shell")
// are not recorded, so checks and scripts don't count as use.
const (
	usageRawKeep   = 30 * 24 * time.Hour
	usageDailyKeep = 365 * 24 * time.Hour
	usageBatchMax  = 500
)

var usageKinds = []string{"view", "action", "key", "call", "error"}
var usageDevices = []string{"phone", "tablet", "desktop"}

type usageEvent struct {
	At     int64  `json:"at"` // unix ms
	Device string `json:"device"`
	Kind   string `json:"kind"`
	View   string `json:"view"`
	Name   string `json:"name"`
	MS     int64  `json:"ms"`
}

// clean bounds what a browser sends: known kinds and devices, short labels, sane times.
func (e usageEvent) clean(now time.Time) (usageEvent, bool) {
	if !slices.Contains(usageKinds, e.Kind) || e.View == "" {
		return e, false
	}
	if !slices.Contains(usageDevices, e.Device) {
		e.Device = "desktop"
	}
	e.View, e.Name = clip(e.View, 64), clip(e.Name, 96)
	e.MS = min(max(e.MS, 0), int64(6*time.Hour/time.Millisecond))
	if t := time.UnixMilli(e.At); t.Before(now.Add(-48*time.Hour)) ||
		t.After(now.Add(5*time.Minute)) {
		e.At = now.UnixMilli()
	}
	return e, true
}

func (h *Hub) saveUsage(events []usageEvent) (int, error) {
	tx, err := h.db.Begin()
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()
	now, saved := time.Now(), 0
	for _, e := range events {
		e, ok := e.clean(now)
		if !ok {
			continue
		}
		if _, err = tx.Exec(
			"INSERT INTO usage_events(at,device,kind,view,name,ms) VALUES(?,?,?,?,?,?)",
			e.At,
			e.Device,
			e.Kind,
			e.View,
			e.Name,
			e.MS,
		); err != nil {
			return 0, err
		}
		saved++
	}
	return saved, tx.Commit()
}

type usageRow struct {
	Kind  string `json:"kind"`
	View  string `json:"view"`
	Name  string `json:"name"`
	Count int64  `json:"count"`
	MS    int64  `json:"ms"`
	Last  int64  `json:"last"`
}

type usageDay struct {
	Day     string `json:"day"`
	Views   int64  `json:"views"`
	Actions int64  `json:"actions"`
	MS      int64  `json:"ms"`
}

type usageSummary struct {
	Since   string           `json:"since"`
	Rows    []usageRow       `json:"rows"`
	Days    []usageDay       `json:"days"`
	Devices map[string]int64 `json:"devices"`
}

// usageAll is the trail and the daily counts as one set of rows; days already rolled up are no
// longer in the trail.
const usageAll = `WITH all_rows AS (
  SELECT strftime('%Y-%m-%d', at/1000, 'unixepoch') AS day, device, kind, view, name,
    1 AS count, ms, at AS last
  FROM usage_events
  UNION ALL SELECT day, device, kind, view, name, count, ms, last FROM usage_daily
) `

func (h *Hub) usageSummary(days int, device string) (usageSummary, error) {
	since := time.Now().UTC().AddDate(0, 0, -days+1).Format("2006-01-02")
	out := usageSummary{
		Since:   since,
		Rows:    []usageRow{},
		Days:    []usageDay{},
		Devices: map[string]int64{},
	}
	filter := "WHERE day >= ? AND (? = '' OR device = ?) "
	rows, err := h.db.Query(
		usageAll+
			"SELECT kind, view, name, SUM(count), SUM(ms), MAX(last) FROM all_rows "+
			filter+
			"GROUP BY kind, view, name ORDER BY SUM(count) DESC LIMIT 1000",
		since,
		device,
		device,
	)
	if err != nil {
		return out, err
	}
	for rows.Next() {
		var r usageRow
		if rows.Scan(&r.Kind, &r.View, &r.Name, &r.Count, &r.MS, &r.Last) == nil {
			out.Rows = append(out.Rows, r)
		}
	}
	rows.Close()
	rows, err = h.db.Query(
		usageAll+
			"SELECT day, SUM(CASE WHEN kind='view' THEN count END), "+
			"SUM(CASE WHEN kind IN ('action','key') THEN count END), SUM(ms) FROM all_rows "+
			filter+
			"GROUP BY day ORDER BY day",
		since,
		device,
		device,
	)
	if err != nil {
		return out, err
	}
	for rows.Next() {
		var d usageDay
		var views, actions, ms sql.NullInt64
		if rows.Scan(&d.Day, &views, &actions, &ms) == nil {
			d.Views, d.Actions, d.MS = views.Int64, actions.Int64, ms.Int64
			out.Days = append(out.Days, d)
		}
	}
	rows.Close()
	rows, err = h.db.Query(
		usageAll+"SELECT device, SUM(count) FROM all_rows WHERE day >= ? AND kind='view' GROUP BY device",
		since,
	)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	for rows.Next() {
		var d string
		var n int64
		if rows.Scan(&d, &n) == nil {
			out.Devices[d] = n
		}
	}
	return out, rows.Err()
}

func (h *Hub) usageTrail(limit int) ([]usageEvent, error) {
	rows, err := h.db.Query(
		"SELECT at, device, kind, view, name, ms FROM usage_events ORDER BY id DESC LIMIT ?",
		limit,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []usageEvent{}
	for rows.Next() {
		var e usageEvent
		if rows.Scan(&e.At, &e.Device, &e.Kind, &e.View, &e.Name, &e.MS) == nil {
			out = append(out, e)
		}
	}
	return out, rows.Err()
}

// pruneUsage rolls trail events past usageRawKeep into daily counts and drops days past
// usageDailyKeep.
func (h *Hub) pruneUsage() error {
	now := time.Now()
	cut := now.Add(-usageRawKeep).UnixMilli()
	tx, err := h.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err = tx.Exec(`INSERT INTO usage_daily(day, device, kind, view, name, count, ms, last)
  SELECT strftime('%Y-%m-%d', at/1000, 'unixepoch'), device, kind, view, name,
    COUNT(*), SUM(ms), MAX(at)
  FROM usage_events WHERE at < ? GROUP BY 1, 2, 3, 4, 5
  ON CONFLICT(day, device, kind, view, name) DO UPDATE SET
    count = count + excluded.count, ms = ms + excluded.ms, last = MAX(last, excluded.last)`,
		cut); err != nil {
		return err
	}
	if _, err = tx.Exec("DELETE FROM usage_events WHERE at < ?", cut); err != nil {
		return err
	}
	if _, err = tx.Exec(
		"DELETE FROM usage_daily WHERE day < ?",
		now.Add(-usageDailyKeep).UTC().Format("2006-01-02"),
	); err != nil {
		return err
	}
	return tx.Commit()
}

func (h *Hub) usageAPI(w http.ResponseWriter, r *http.Request) bool {
	switch {
	case r.URL.Path == "/api/usage" && r.Method == http.MethodPost:
		var body struct {
			Events []usageEvent `json:"events"`
		}
		if err := decode(w, r, &body); err != nil || len(body.Events) > usageBatchMax {
			fail(w, 400, errors.New("events: up to 500"))
			return true
		}
		if id, _ := r.Context().Value(identityKey{}).(identity); id.Method == "shell" {
			respond(w, 200, map[string]any{"saved": 0, "skipped": "diagnostic session"})
			return true
		}
		n, err := h.saveUsage(body.Events)
		if err != nil {
			fail(w, 500, err)
			return true
		}
		respond(w, 200, map[string]int{"saved": n})
	case r.URL.Path == "/api/usage" && r.Method == http.MethodGet:
		days, _ := strconv.Atoi(r.URL.Query().Get("days"))
		days = min(max(days, 1), 365)
		if r.URL.Query().Get("days") == "" {
			days = 30
		}
		device := r.URL.Query().Get("device")
		if device != "" && !slices.Contains(usageDevices, device) {
			fail(w, 400, errors.New("device: phone, tablet or desktop"))
			return true
		}
		out, err := h.usageSummary(days, device)
		if err != nil {
			fail(w, 500, err)
			return true
		}
		respond(w, 200, out)
	case r.URL.Path == "/api/usage/trail" && r.Method == http.MethodGet:
		limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
		out, err := h.usageTrail(min(max(limit, 1), 2000))
		if err != nil {
			fail(w, 500, err)
			return true
		}
		respond(w, 200, out)
	case r.URL.Path == "/api/usage" && r.Method == http.MethodDelete:
		if _, err := h.db.Exec("DELETE FROM usage_events; DELETE FROM usage_daily"); err != nil {
			fail(w, 500, err)
			return true
		}
		respond(w, 200, map[string]bool{"cleared": true})
	default:
		return false
	}
	return true
}

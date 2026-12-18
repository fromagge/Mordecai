package hub

import (
	"context"
	"crypto/sha1"
	"encoding/hex"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
)

// The error log keeps what went wrong, on the hub only: the hub's own warnings and errors
// (recovered panics with their stack, a frozen lock with every goroutine's), and errors in
// browsers (script errors with their stack, failed requests). Entries are grouped by fingerprint,
// the message with its numbers and ids masked, so one fault reads as one row with a count.
const (
	errorLogKeep   = 30 * 24 * time.Hour
	errorLogMax    = 20000
	errorBatchMax  = 50
	errorMsgMax    = 500
	errorDetailMax = 64 << 10
)

var errorSources = []string{"hub", "browser"}

type logEntry struct {
	At      int64  `json:"at"` // unix ms
	Source  string `json:"source"`
	Level   string `json:"level"`
	Message string `json:"message"`
	Detail  string `json:"detail,omitempty"`
	View    string `json:"view,omitempty"`
	Device  string `json:"device,omitempty"`
}

var fingerprintNoise = regexp.MustCompile(`0x[0-9a-fA-F]+|[0-9a-fA-F]{8,}|\d+`)

func fingerprint(source, message string) string {
	sum := sha1.Sum([]byte(source + "|" + fingerprintNoise.ReplaceAllString(message, "#")))
	return hex.EncodeToString(sum[:8])
}

func redactText(s string) string {
	for _, re := range chatSecretPatterns {
		s = re.ReplaceAllLiteralString(s, redacted)
	}
	return s
}

func (e logEntry) clean(now time.Time) logEntry {
	if e.Level != "warn" {
		e.Level = "error"
	}
	e.Message = clip(redactText(strings.TrimSpace(e.Message)), errorMsgMax)
	if e.Message == "" {
		e.Message = "(no message)"
	}
	e.Detail = clip(redactText(e.Detail), errorDetailMax)
	e.View, e.Device = clip(e.View, 64), clip(e.Device, 16)
	if t := time.UnixMilli(e.At); e.At == 0 || t.Before(now.Add(-48*time.Hour)) ||
		t.After(now.Add(5*time.Minute)) {
		e.At = now.UnixMilli()
	}
	return e
}

func (h *Hub) saveLogEntry(e logEntry) error {
	e = e.clean(time.Now())
	_, err := h.db.Exec(
		`INSERT INTO error_log(at,source,level,message,detail,view,device,fingerprint)
		VALUES(?,?,?,?,?,?,?,?)`,
		e.At,
		e.Source,
		e.Level,
		e.Message,
		e.Detail,
		e.View,
		e.Device,
		fingerprint(e.Source, e.Message),
	)
	return err
}

func (h *Hub) pruneErrorLog() error {
	_, err := h.db.Exec(
		`DELETE FROM error_log
		WHERE at < ?
		OR id <= (SELECT id FROM error_log ORDER BY id DESC LIMIT 1 OFFSET ?)`,
		time.Now().Add(-errorLogKeep).UnixMilli(),
		errorLogMax,
	)
	return err
}

// writeLog saves what the log handler queues, off the logging goroutine: a log call never waits on
// the database, and never on the hub lock.
func (h *Hub) writeLog(ctx context.Context) {
	for {
		select {
		case <-ctx.Done():
			return
		case e := <-h.logQueue:
			if err := h.saveLogEntry(e); err != nil {
				fmt.Fprintln(os.Stderr, "error log:", err)
			}
		}
	}
}

// LogHandler wraps the hub's log output so warnings and errors also go to the error log.
func (h *Hub) LogHandler(next slog.Handler) slog.Handler {
	return &logTee{next: next, queue: h.logQueue}
}

type logTee struct {
	next   slog.Handler
	queue  chan<- logEntry
	attrs  []slog.Attr
	prefix string
}

func (t *logTee) Enabled(ctx context.Context, l slog.Level) bool {
	return l >= slog.LevelWarn || t.next.Enabled(ctx, l)
}

func (t *logTee) Handle(ctx context.Context, r slog.Record) error {
	var err error
	if t.next.Enabled(ctx, r.Level) {
		err = t.next.Handle(ctx, r)
	}
	if r.Level < slog.LevelWarn {
		return err
	}
	e := logEntry{At: r.Time.UnixMilli(), Source: "hub", Level: "error", Message: r.Message}
	if r.Level < slog.LevelError {
		e.Level = "warn"
	}
	var b strings.Builder
	b.WriteString(r.Message)
	add := func(a slog.Attr) bool {
		if a.Key == "stack" {
			e.Detail = a.Value.String()
			return true
		}
		fmt.Fprintf(&b, " %s%s=%v", t.prefix, a.Key, a.Value)
		return true
	}
	for _, a := range t.attrs {
		add(a)
	}
	r.Attrs(add)
	e.Message = b.String()
	select {
	case t.queue <- e:
	default: // a flood: the log itself still has it
	}
	return err
}

func (t *logTee) WithAttrs(attrs []slog.Attr) slog.Handler {
	return &logTee{
		next:   t.next.WithAttrs(attrs),
		queue:  t.queue,
		attrs:  append(slices.Clone(t.attrs), attrs...),
		prefix: t.prefix,
	}
}

func (t *logTee) WithGroup(name string) slog.Handler {
	return &logTee{
		next:   t.next.WithGroup(name),
		queue:  t.queue,
		attrs:  t.attrs,
		prefix: t.prefix + name + ".",
	}
}

type errorGroup struct {
	Fingerprint string `json:"fingerprint"`
	Source      string `json:"source"`
	Level       string `json:"level"`
	Message     string `json:"message"`
	Count       int64  `json:"count"`
	First       int64  `json:"first"`
	Last        int64  `json:"last"`
	Views       string `json:"views"`
}

func (h *Hub) errorGroups(days int, source string) ([]errorGroup, error) {
	since := time.Now().AddDate(0, 0, -days).UnixMilli()
	rows, err := h.db.Query(
		`SELECT fingerprint, source, MAX(level),
		  (SELECT message FROM error_log l WHERE l.fingerprint=e.fingerprint ORDER BY id DESC LIMIT 1),
		  COUNT(*), MIN(at), MAX(at), COALESCE(GROUP_CONCAT(DISTINCT NULLIF(view,'')),'')
		FROM error_log e
		WHERE at >= ?
		AND (? = '' OR source = ?)
		GROUP BY fingerprint, source
		ORDER BY MAX(at) DESC
		LIMIT 500`,
		since,
		source,
		source,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []errorGroup{}
	for rows.Next() {
		var g errorGroup
		if err = rows.Scan(
			&g.Fingerprint,
			&g.Source,
			&g.Level,
			&g.Message,
			&g.Count,
			&g.First,
			&g.Last,
			&g.Views,
		); err != nil {
			return nil, err
		}
		out = append(out, g)
	}
	return out, rows.Err()
}

func (h *Hub) errorOccurrences(fp string) ([]logEntry, error) {
	rows, err := h.db.Query(
		`SELECT at, source, level, message, detail, view, device
		FROM error_log
		WHERE fingerprint=?
		ORDER BY id DESC
		LIMIT 50`,
		fp,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []logEntry{}
	for rows.Next() {
		var e logEntry
		if err = rows.Scan(
			&e.At,
			&e.Source,
			&e.Level,
			&e.Message,
			&e.Detail,
			&e.View,
			&e.Device,
		); err != nil {
			return nil, err
		}
		out = append(out, e)
	}
	return out, rows.Err()
}

func (h *Hub) errorLogAPI(w http.ResponseWriter, r *http.Request) bool {
	path := r.URL.Path
	switch {
	case path == "/api/errors" && r.Method == http.MethodPost:
		var body struct {
			Entries []logEntry `json:"entries"`
		}
		if err := decode(w, r, &body); err != nil || len(body.Entries) > errorBatchMax {
			fail(w, 400, errors.New("entries: up to 50"))
			return true
		}
		if id, _ := r.Context().Value(identityKey{}).(identity); id.Method == "shell" {
			respond(w, 200, map[string]any{"saved": 0, "skipped": "diagnostic session"})
			return true
		}
		saved := 0
		for _, e := range body.Entries {
			e.Source = "browser"
			if !slices.Contains(usageDevices, e.Device) {
				e.Device = ""
			}
			if err := h.saveLogEntry(e); err != nil {
				fail(w, 500, err)
				return true
			}
			saved++
		}
		respond(w, 200, map[string]int{"saved": saved})
	case path == "/api/errors" && r.Method == http.MethodGet:
		days, _ := strconv.Atoi(r.URL.Query().Get("days"))
		if days == 0 {
			days = 7
		}
		source := r.URL.Query().Get("source")
		if source != "" && !slices.Contains(errorSources, source) {
			fail(w, 400, errors.New("source: hub or browser"))
			return true
		}
		groups, err := h.errorGroups(min(max(days, 1), 30), source)
		if err != nil {
			fail(w, 500, err)
			return true
		}
		respond(w, 200, map[string]any{"groups": groups})
	case strings.HasPrefix(path, "/api/errors/") && r.Method == http.MethodGet:
		out, err := h.errorOccurrences(strings.TrimPrefix(path, "/api/errors/"))
		if err != nil {
			fail(w, 500, err)
			return true
		}
		respond(w, 200, out)
	case path == "/api/errors" && r.Method == http.MethodDelete:
		if _, err := h.db.Exec("DELETE FROM error_log"); err != nil {
			fail(w, 500, err)
			return true
		}
		respond(w, 200, map[string]bool{"cleared": true})
	default:
		return false
	}
	return true
}

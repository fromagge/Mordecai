package hub

import (
	"context"
	"fmt"
	"log/slog"
	"os"
	"runtime"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

// The hub lock guards the shared state every request and job goes through, so a holder that never
// lets go (a deadlock, a node call made under it) freezes all of Mordecai while the process looks
// healthy. hubMutex remembers since when it's held and where it was taken; the watchdog notes a
// slow hold in the error log, and on a stuck one records every goroutine's stack and exits so
// systemd restarts the hub.
var (
	lockSlow  = 5 * time.Second
	lockStuck = 30 * time.Second
	lockCheck = time.Second
)

type hubMutex struct {
	mu     sync.Mutex
	since  atomic.Int64   // unix nanoseconds the lock was taken; 0 while free
	holder atomic.Uintptr // pc of the Lock call
}

func (m *hubMutex) Lock() {
	m.mu.Lock()
	m.took()
}

func (m *hubMutex) TryLock() bool {
	if !m.mu.TryLock() {
		return false
	}
	m.took()
	return true
}

func (m *hubMutex) took() {
	pc, _, _, _ := runtime.Caller(2)
	m.holder.Store(pc)
	m.since.Store(time.Now().UnixNano())
}

func (m *hubMutex) Unlock() {
	m.since.Store(0)
	m.mu.Unlock()
}

// held says for how long the lock has been held and where it was taken ("" while free).
func (m *hubMutex) held() (time.Duration, string) {
	since := m.since.Load()
	if since == 0 {
		return 0, ""
	}
	where := "unknown"
	if f := runtime.FuncForPC(m.holder.Load()); f != nil {
		file, line := f.FileLine(m.holder.Load())
		where = fmt.Sprintf(
			"%s (%s:%d)",
			strings.TrimPrefix(f.Name(), "github.com/example/switchboard/internal/"),
			shortFile(file),
			line,
		)
	}
	return time.Since(time.Unix(0, since)), where
}

func shortFile(path string) string {
	if i := strings.LastIndex(path, "/internal/"); i >= 0 {
		return path[i+len("/internal/"):]
	}
	return path
}

// watchLock runs until ctx ends. exit is os.Exit outside tests.
func (h *Hub) watchLock(ctx context.Context, exit func(int)) {
	ticker := time.NewTicker(lockCheck)
	defer ticker.Stop()
	var noted int64 // the hold already noted as slow
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
		since := h.mu.since.Load()
		d, where := h.mu.held()
		switch {
		case d >= lockStuck:
			stacks := allStacks()
			msg := fmt.Sprintf(
				"Hub froze: its lock was held %s by %s; restarting",
				d.Round(time.Second),
				where,
			)
			// Written straight to the database (not through the log queue): the process exits next.
			h.saveLogEntry(logEntry{Source: "hub", Level: "error", Message: msg, Detail: stacks})
			slog.Error("hub lock stuck, restarting", "held", d.Round(time.Second), "by", where)
			os.Stderr.WriteString(stacks)
			exit(1)
			return
		case d >= lockSlow && since != noted:
			noted = since
			slog.Warn("hub lock held long", "held", d.Round(time.Second), "by", where)
		}
	}
}

func allStacks() string {
	buf := make([]byte, 1<<20)
	for {
		n := runtime.Stack(buf, true)
		if n < len(buf) || len(buf) >= 16<<20 {
			return string(buf[:n])
		}
		buf = make([]byte, 2*len(buf))
	}
}

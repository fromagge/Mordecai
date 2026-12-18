package hub

import (
	"context"
	"log/slog"
	"strings"
	"time"

	"github.com/example/switchboard/internal/proto"
)

const (
	urgentWakePrefix  = "[Switchboard] Urgent note from chat"
	urgentTargetEvery = 10 * time.Minute
	urgentAuthorHour  = 6
)

// urgentWakes tracks note wakes: chats whose current turn a note started, the
// last wake per target, and wake times per author.
type urgentWakes struct {
	woken  map[string]bool
	target map[string]time.Time
	author map[string][]time.Time
}

// noteWoke is called for every session.input: a note wake marks the chat, any
// other message clears the mark.
func (h *Hub) noteWoke(id, text string) {
	h.urgentMu.Lock()
	defer h.urgentMu.Unlock()
	if strings.HasPrefix(text, urgentWakePrefix) {
		if h.urgent.woken == nil {
			h.urgent.woken = map[string]bool{}
		}
		h.urgent.woken[id] = true
	} else {
		delete(h.urgent.woken, id)
	}
}

// wakeForNote starts a turn on the note's target. It returns whether it did,
// and a short reason when not.
func (h *Hub) wakeForNote(author *Session, n Note) (bool, string) {
	target, err := h.session(n.TargetSessionID)
	if err != nil || target.Archived || target.Status == "tui" {
		return false, "not woken: target chat is unavailable"
	}
	now := time.Now()
	h.urgentMu.Lock()
	if h.urgent.woken[author.ID] {
		h.urgentMu.Unlock()
		return false, "not woken: you were woken by a note"
	}
	if now.Sub(h.urgent.target[target.ID]) < urgentTargetEvery {
		h.urgentMu.Unlock()
		return false, "not woken: target was woken recently"
	}
	if h.urgent.target == nil {
		h.urgent.target, h.urgent.author = map[string]time.Time{}, map[string][]time.Time{}
	}
	recent := h.urgent.author[author.ID][:0:0]
	for _, t := range h.urgent.author[author.ID] {
		if now.Sub(t) < time.Hour {
			recent = append(recent, t)
		}
	}
	if len(recent) >= urgentAuthorHour {
		h.urgent.author[author.ID] = recent
		h.urgentMu.Unlock()
		return false, "not woken: rate limit"
	}
	h.urgent.target[target.ID] = now
	h.urgent.author[author.ID] = append(recent, now)
	h.urgentMu.Unlock()
	text := urgentWakePrefix + ` "` + author.Title + `" (shown above). ` +
		"Act on it if it is yours to do; reply with share_note only if they need an answer."
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
		defer cancel()
		if _, err := h.command(
			ctx,
			proto.Message{Type: "session.input", SessionID: target.ID, Text: text},
		); err != nil {
			slog.Warn("note wake failed", "chat", target.ID, "error", err)
		}
	}()
	return true, ""
}

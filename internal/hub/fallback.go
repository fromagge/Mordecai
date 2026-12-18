package hub

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"log/slog"
	"regexp"
	"strings"
	"time"

	"github.com/example/switchboard/internal/proto"
)

func (h *Hub) nodeHasAgent(node, agent string) bool {
	var raw string
	if h.db.QueryRow("SELECT agents FROM nodes WHERE id=?", node).Scan(&raw) != nil {
		return false
	}
	var agents []struct {
		Name string `json:"name"`
	}
	json.Unmarshal([]byte(raw), &agents)
	for _, a := range agents {
		if a.Name == agent {
			return true
		}
	}
	return false
}

// canAnalyze says whether an agent can run analysis (Claude and Copilot can; Codex can't).
func (h *Hub) canAnalyze(node, agent string) bool {
	k := h.agentKind(node, agent)
	return k == "claude" || k == "copilot"
}

// analysisAgent is the agent that analyzes a chat: its own when that can, otherwise the
// project's default (a Codex chat is read by Claude).
func (h *Hub) analysisAgent(node, agent, fallback string) string {
	if h.canAnalyze(node, agent) || !h.canAnalyze(node, fallback) {
		return agent
	}
	return fallback
}

func (h *Hub) agentKind(node, agent string) string { return agentKindOn(h.db, node, agent) }

// agentKindOn is agentKind on a given connection or transaction.
func agentKindOn(q interface {
	QueryRow(string, ...any) *sql.Row
}, node, agent string) string {
	var raw string
	q.QueryRow("SELECT agents FROM nodes WHERE id=?", node).Scan(&raw)
	var agents []struct {
		Name string `json:"name"`
		Kind string `json:"kind"`
	}
	json.Unmarshal([]byte(raw), &agents)
	for _, a := range agents {
		if a.Name == agent {
			return a.Kind
		}
	}
	return ""
}

func agentLabel(kind, name string) string {
	switch kind {
	case "claude":
		return "Claude"
	case "copilot":
		return "Copilot"
	case "codex":
		return "Codex"
	}
	return name
}

// Model names differ per CLI; Claude takes the family alias, the others use their own default.
func backupModel(model, kind string) string {
	if kind != "claude" {
		return ""
	}
	for _, family := range []string{"opus", "sonnet", "haiku"} {
		if strings.Contains(strings.ToLower(model), family) {
			return family
		}
	}
	return ""
}

func (h *Hub) pausedUntil(node, agent string) (time.Time, bool) {
	var retry string
	h.db.QueryRow("SELECT retry_at FROM usage_pauses WHERE node_id=? AND agent=?", node, agent).
		Scan(&retry)
	until, err := time.Parse(time.RFC3339, retry)
	return until, err == nil && until.After(time.Now())
}

func (h *Hub) pauseAgent(node, agent string, until time.Time, message string) {
	h.db.Exec(
		`INSERT INTO usage_pauses(node_id,agent,retry_at,message)
		VALUES(?,?,?,?)
		ON CONFLICT(node_id,agent) DO UPDATE
		SET retry_at=excluded.retry_at,message=excluded.message`,
		node,
		agent,
		until.UTC().Format(time.RFC3339),
		message,
	)
}

// backup picks the project's fallback agent while agent is out of quota.
func (h *Hub) backup(p Project, agent, model string) (string, string, time.Time, bool) {
	until, paused := h.pausedUntil(p.NodeID, agent)
	if !paused || p.FallbackAgent == "" || p.FallbackAgent == agent ||
		!h.nodeHasAgent(p.NodeID, p.FallbackAgent) {
		return agent, model, time.Time{}, false
	}
	if _, out := h.pausedUntil(p.NodeID, p.FallbackAgent); out {
		return agent, model, time.Time{}, false
	}
	return p.FallbackAgent, backupModel(model, h.agentKind(p.NodeID, p.FallbackAgent)), until, true
}

func (h *Hub) analysisBackup(node, agent string, raw json.RawMessage) (string, string, bool) {
	projects, err := h.projects()
	if err != nil {
		return "", "", false
	}
	var params struct {
		Model string `json:"model"`
	}
	json.Unmarshal(raw, &params)
	for _, p := range projects {
		if p.NodeID == node && p.DefaultAgent == agent {
			if backup, model, _, ok := h.backup(p, agent, params.Model); ok &&
				h.canAnalyze(node, backup) {
				return backup, model, true
			}
		}
	}
	return "", "", false
}

func (h *Hub) recentTranscript(id string, afterSeq int64, limit int) string {
	rows, err := h.db.Query(
		"SELECT json FROM session_events WHERE session_id=? AND seq>? ORDER BY seq",
		id,
		afterSeq,
	)
	if err != nil {
		return ""
	}
	defer rows.Close()
	var b strings.Builder
	for rows.Next() {
		var raw string
		if rows.Scan(&raw) == nil {
			b.WriteString(condensed(json.RawMessage(raw)))
		}
	}
	s := b.String()
	if len(s) > limit {
		s = "[… earlier conversation omitted …]\n" + s[len(s)-limit:]
	}
	return s
}

func (h *Hub) lastUserText(id string) string {
	rows, err := h.db.Query(
		"SELECT json FROM session_events WHERE session_id=? AND type='user' ORDER BY seq DESC LIMIT 50",
		id,
	)
	if err != nil {
		return ""
	}
	defer rows.Close()
	for rows.Next() {
		var raw string
		if rows.Scan(&raw) != nil {
			continue
		}
		var e struct {
			Message struct {
				Content json.RawMessage `json:"content"`
			} `json:"message"`
		}
		json.Unmarshal([]byte(raw), &e)
		var text string
		if json.Unmarshal(e.Message.Content, &text) == nil && strings.TrimSpace(text) != "" {
			return text
		}
		var blocks []struct {
			Type string `json:"type"`
			Text string `json:"text"`
		}
		json.Unmarshal(e.Message.Content, &blocks)
		parts := []string{}
		for _, b := range blocks {
			if b.Type == "text" && strings.TrimSpace(b.Text) != "" {
				parts = append(parts, b.Text)
			}
		}
		if len(parts) > 0 {
			return strings.Join(parts, "\n")
		}
	}
	return ""
}

func (h *Hub) maybeFallback(id string, event json.RawMessage) {
	defer recoverJob("maybeFallback")
	var r struct {
		Result  string `json:"result"`
		Agent   string `json:"agent"`
		IsError bool   `json:"is_error"`
	}
	json.Unmarshal(event, &r)
	if !r.IsError {
		h.agentRecovered(id)
		return
	}
	// Only a failed turn can be a usage limit; a normal reply may well mention rate limits.
	until, limited := usageRetry(r.Result, time.Now())
	if !r.IsError || !limited || r.Agent == "codex" {
		return
	}
	s, err := h.session(id)
	if err != nil {
		return
	}
	h.pauseAgent(s.NodeID, s.Agent, until, r.Result)
	var primary string
	h.db.QueryRow("SELECT primary_agent FROM sessions WHERE id=?", id).Scan(&primary)
	p, err := h.project(s.ProjectID)
	if err != nil || primary != "" || p.FallbackAgent == "" || p.FallbackAgent == s.Agent ||
		!h.nodeHasAgent(s.NodeID, p.FallbackAgent) {
		return
	}
	request := h.lastUserText(id)
	if strings.TrimSpace(request) == "" {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	defer cancel()
	h.call(ctx, s.NodeID, proto.Message{Type: "session.stop", SessionID: id})
	var seq int64
	h.db.QueryRow("SELECT COALESCE(MAX(seq),0) FROM session_events WHERE session_id=?", id).
		Scan(&seq)
	transcript := h.recentTranscript(id, 0, 24000)
	from := agentLabel(h.agentKind(s.NodeID, s.Agent), s.Agent)
	if _, err = h.execMetadata(
		false,
		id,
		`UPDATE sessions
		SET primary_agent=agent,primary_model=model,primary_cli_session_id=cli_session_id,
		agent=?,model=?,cli_session_id='',context_append='',fallback_until=?,fallback_seq=?,status='sleeping',background_tasks=0
		WHERE id=?`,
		p.FallbackAgent,
		backupModel(s.Model, h.agentKind(s.NodeID, p.FallbackAgent)),
		until.UTC().Format(time.RFC3339),
		seq,
		id,
	); err != nil {
		slog.Error("fallback switch", "session", id, "error", err)
		return
	}
	s, _ = h.session(id)
	s.SystemAppend = strings.TrimSpace(
		s.SystemAppend + "\n\n<handoff>\nYou are taking over this chat from " + from +
			", which hit its usage limit." +
			" Conversation so far (condensed):\n" + transcript + "\n</handoff>",
	)
	back := until.Local().Format("3:04 PM")
	if time.Until(until) > 24*time.Hour {
		back = until.Local().Format("Jan 2")
	}
	prompt := fmt.Sprintf(
		"↪ %s hit its usage limit (back %s). Continuing on %s.\n\n%s",
		from,
		back,
		agentLabel(h.agentKind(s.NodeID, p.FallbackAgent), p.FallbackAgent),
		request,
	)
	if err = h.startSession(ctx, s, prompt); err != nil {
		slog.Error("fallback start", "session", id, "error", err)
	}
}

// agentRecovered lifts a usage pause once its agent answers a turn again: the quota was renewed
// or reset earlier than guessed. Chats covered by the fallback go back on their next message.
func (h *Hub) agentRecovered(id string) {
	s, err := h.session(id)
	if err != nil {
		return
	}
	if _, paused := h.pausedUntil(s.NodeID, s.Agent); !paused {
		return
	}
	h.db.Exec("DELETE FROM usage_pauses WHERE node_id=? AND agent=?", s.NodeID, s.Agent)
	now := time.Now().UTC().Format(time.RFC3339)
	ids, _ := h.records(
		"SELECT id FROM sessions WHERE node_id=? AND primary_agent=? AND fallback_until>?",
		s.NodeID,
		s.Agent,
		now,
	)
	for _, row := range ids {
		h.execMetadata(
			false,
			row["id"].(string),
			"UPDATE sessions SET fallback_until=? WHERE id=?",
			now,
			row["id"],
		)
	}
	slog.Info("usage pause lifted", "node", s.NodeID, "agent", s.Agent, "chats", len(ids))
}

func (h *Hub) maybeReturnToPrimary(ctx context.Context, m *proto.Message) {
	var primary, until string
	var fromSeq int64
	if h.db.QueryRow(
		"SELECT primary_agent,fallback_until,fallback_seq FROM sessions WHERE id=?",
		m.SessionID,
	).
		Scan(&primary, &until, &fromSeq) !=
		nil ||
		primary == "" {
		return
	}
	if deadline, err := time.Parse(time.RFC3339, until); err == nil && time.Now().Before(deadline) {
		return
	}
	s, err := h.session(m.SessionID)
	if err != nil {
		return
	}
	work := h.recentTranscript(m.SessionID, fromSeq, 12000)
	h.call(ctx, s.NodeID, proto.Message{Type: "session.stop", SessionID: m.SessionID})
	if _, err = h.execMetadata(
		false,
		m.SessionID,
		`UPDATE sessions
		SET agent=primary_agent,
		model=CASE WHEN primary_model<>'' THEN primary_model ELSE model END,
		primary_model='',cli_session_id=primary_cli_session_id,context_append='',primary_agent='',
		primary_cli_session_id='',fallback_until='',fallback_seq=0,status='sleeping',background_tasks=0
		WHERE id=?`,
		m.SessionID,
	); err != nil {
		return
	}
	if strings.TrimSpace(work) != "" {
		m.Text = "<while-you-were-out>\nWhile you were rate-limited, " + s.Agent +
			" continued this chat:\n" + work + "\n</while-you-were-out>\n\n" + m.Text
	}
}

var handoffBlock = regexp.MustCompile(`(?s)\s*<handoff>.*?</handoff>`)

// switchAgent moves a chat to another agent on the same machine at the user's
// request. The new agent starts a fresh CLI session on the next message, with a
// condensed transcript so it carries on the same conversation. Any earlier
// handoff (from a fallback or a previous switch) is replaced, not stacked.
func (h *Hub) switchAgent(s Session, agent string, keepModel bool) error {
	from := agentLabel(h.agentKind(s.NodeID, s.Agent), s.Agent)
	transcript := h.recentTranscript(s.ID, 0, 16000)
	appendText := strings.TrimSpace(handoffBlock.ReplaceAllString(s.SystemAppend, ""))
	if strings.TrimSpace(transcript) != "" {
		appendText = strings.TrimSpace(
			appendText + "\n\n<handoff>\nYou are taking over this chat from " + from +
				"; the user switched agents." +
				" Conversation so far (condensed):\n" + transcript + "\n</handoff>",
		)
	}
	model := ""
	if keepModel {
		model = s.Model
	}
	_, err := h.db.Exec(
		`UPDATE sessions
		SET agent=?,model=?,cli_session_id='',context_append='',system_append=?,primary_agent='',primary_model='',
		primary_cli_session_id='',fallback_until='',fallback_seq=0,
		status=CASE WHEN status IN ('idle','exited') THEN 'sleeping' ELSE status END WHERE id=?`,
		agent,
		model,
		appendText,
		s.ID,
	)
	return err
}

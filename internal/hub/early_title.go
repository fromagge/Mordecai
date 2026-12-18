package hub

import (
	"context"
	_ "embed"
	"encoding/json"
	"log/slog"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/example/switchboard/internal/proto"
)

//go:embed prompts/title.md
var titlePrompt string

const (
	earlyTitleFirstAt  = 3
	earlyTitleSecondAt = 10
	earlyTitleMaxChars = 50
)

// earlyTitlePass says which pass is due: 1 at the 3rd user message, 2 at the 10th, 0 for none.
// done is the highest pass that already ran.
func earlyTitlePass(userMessages, done int) int {
	switch {
	case userMessages >= earlyTitleSecondAt && done < 2:
		return 2
	case userMessages >= earlyTitleFirstAt && done < 1:
		return 1
	}
	return 0
}

// userEventText is the typed text of a user event; tool results and empty events give "".
func userEventText(event json.RawMessage) string {
	var e struct {
		Message struct {
			Content json.RawMessage `json:"content"`
		} `json:"message"`
	}
	json.Unmarshal(event, &e)
	var text string
	if json.Unmarshal(e.Message.Content, &text) == nil {
		return strings.TrimSpace(text)
	}
	var blocks []struct {
		Type string `json:"type"`
		Text string `json:"text"`
	}
	json.Unmarshal(e.Message.Content, &blocks)
	var parts []string
	for _, b := range blocks {
		if b.Type == "text" && strings.TrimSpace(b.Text) != "" {
			parts = append(parts, strings.TrimSpace(b.Text))
		}
	}
	return strings.Join(parts, "\n")
}

// assistantEventText is the prose of an assistant event, without tool calls.
func assistantEventText(event json.RawMessage) string {
	var e struct {
		Message map[string]any `json:"message"`
	}
	json.Unmarshal(event, &e)
	return strings.TrimSpace(contentText(e.Message))
}

type titleExchange struct{ user, assistant string }

// earlyTitleExchanges reads the chat's user messages, each with the start of the assistant
// reply that followed, stopping after limit user messages. n counts them (capped at limit).
func (h *Hub) earlyTitleExchanges(id string, limit int) ([]titleExchange, error) {
	rows, err := h.db.Query(
		"SELECT type,json FROM session_events WHERE session_id=? AND type IN ('user','assistant') "+
			"ORDER BY seq",
		id,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []titleExchange
	for rows.Next() {
		var kind, raw string
		if err = rows.Scan(&kind, &raw); err != nil {
			return nil, err
		}
		if kind == "user" {
			text := userEventText(json.RawMessage(raw))
			if text == "" {
				continue
			}
			if len(out) == limit {
				break
			}
			out = append(out, titleExchange{user: text})
		} else if len(out) > 0 && out[len(out)-1].assistant == "" {
			out[len(out)-1].assistant = assistantEventText(json.RawMessage(raw))
		}
	}
	return out, rows.Err()
}

func clipRunes(s string, n int) string {
	s = strings.Join(strings.Fields(s), " ")
	if utf8.RuneCountInString(s) <= n {
		return s
	}
	return string([]rune(s)[:n]) + "..."
}

// earlyTitleInput is the small prompt body: trimmed text of the first exchanges only.
func earlyTitleInput(ex []titleExchange, pass int, current string) string {
	n := 3
	if pass >= 2 {
		n = earlyTitleSecondAt
	}
	var b strings.Builder
	if pass >= 2 && strings.TrimSpace(current) != "" {
		b.WriteString("Current title: " + clipRunes(current, 80) + "\n")
	}
	b.WriteString("Conversation start:\n")
	for i, e := range ex {
		if i == n {
			break
		}
		b.WriteString("User: " + clipRunes(e.user, 400) + "\n")
		if e.assistant != "" {
			b.WriteString("Assistant: " + clipRunes(e.assistant, 200) + "\n")
		}
	}
	return b.String()
}

// cleanTitle trims what a model tends to add and caps the length at 50 characters.
func cleanTitle(s string) string {
	s = strings.TrimSpace(strings.SplitN(strings.TrimSpace(s), "\n", 2)[0])
	s = strings.TrimSpace(strings.Trim(s, "\"'`“”‘’*#"))
	s = strings.TrimSpace(strings.TrimSuffix(s, "."))
	if utf8.RuneCountInString(s) > earlyTitleMaxChars {
		r := []rune(s)[:earlyTitleMaxChars]
		s = string(r)
		if i := strings.LastIndex(s, " "); i > earlyTitleMaxChars/2 {
			s = s[:i]
		}
		s = strings.TrimSpace(s)
	}
	return s
}

// maybeEarlyTitle runs after a turn's result event. It names the chat once after the 3rd user
// message and once more after the 10th. The model call runs without the hub lock.
func (h *Hub) maybeEarlyTitle(id string) {
	defer recoverJob("maybeEarlyTitle")
	if !h.settings().Chats.EarlyTitles {
		return
	}
	var done int
	var locked bool
	if h.db.QueryRow("SELECT early_title_pass,title_locked FROM sessions WHERE id=?", id).
		Scan(&done, &locked) != nil ||
		locked || done >= 2 {
		return
	}
	ex, err := h.earlyTitleExchanges(id, earlyTitleSecondAt)
	if err != nil {
		return
	}
	pass := earlyTitlePass(len(ex), done)
	if pass == 0 {
		return
	}
	// Claim the pass first so concurrent results cannot start a second call.
	res, err := h.execMetadata(
		false,
		id,
		"UPDATE sessions SET early_title_pass=? WHERE id=? AND early_title_pass<? AND title_locked=0",
		pass,
		id,
		pass,
	)
	if err != nil {
		return
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return
	}
	title, err := h.earlyTitle(id, ex, pass)
	if err == nil && title != "" {
		_, err = h.execMetadata(
			false,
			id,
			"UPDATE sessions SET title=? WHERE id=? AND title_locked=0",
			title,
			id,
		)
	}
	if err != nil {
		slog.Warn("early title failed", "session", id, "pass", pass, "error", err)
		h.titleFailed(id, pass)
		return
	}
	h.execMetadata(false, id, "UPDATE sessions SET early_title_fails=0 WHERE id=?", id)
}

// earlyTitleMaxFails is how many failed model calls one pass gets before it is given up.
const earlyTitleMaxFails = 3

// titleFailed counts a failed call. Until the cap the pass is given back so the next turn tries
// again; at the cap the pass stays claimed (this pass is skipped) and the count starts over.
func (h *Hub) titleFailed(id string, pass int) {
	h.execMetadata(
		false,
		id,
		`UPDATE sessions SET
			early_title_pass=CASE WHEN early_title_fails+1>=? THEN early_title_pass ELSE ? END,
			early_title_fails=CASE WHEN early_title_fails+1>=? THEN 0 ELSE early_title_fails+1 END
		WHERE id=? AND early_title_pass=?`,
		earlyTitleMaxFails, pass-1, earlyTitleMaxFails, id, pass,
	)
}

func (h *Hub) earlyTitle(id string, ex []titleExchange, pass int) (string, error) {
	s, err := h.session(id)
	if err != nil {
		return "", err
	}
	p, err := h.project(s.ProjectID)
	if err != nil {
		return "", err
	}
	input := earlyTitleInput(ex, pass, s.Title)
	if h.titleCall != nil {
		return h.titleCall(s, p, input)
	}
	return h.askTitle(s, p, input)
}

// askTitle runs the Haiku call through the same node and agent path the analysis job uses, and
// counts its spend in background_usage as kind "title".
func (h *Hub) askTitle(s Session, p Project, input string) (string, error) {
	agent := h.analysisAgent(s.NodeID, s.Agent, p.DefaultAgent)
	if h.agentKind(s.NodeID, agent) != "claude" {
		return "", nil // the pinned model id only exists on Claude profiles
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()
	raw, err := h.analyzeCall(
		withUsage(ctx, p.ID, "title"),
		s.NodeID,
		proto.Message{
			Type:   "rpc",
			Method: "analyze",
			Params: proto.Raw(map[string]any{
				"agent":  agent,
				"model":  h.settings().Chats.TitleModel,
				"system": titlePrompt,
				"input":  input,
				"json_schema": json.RawMessage(
					`{"type":"object","properties":{"title":{"type":"string"}},` +
						`"required":["title"],"additionalProperties":false}`,
				),
			}),
		},
	)
	if err != nil {
		return "", err
	}
	var reply struct {
		Result struct {
			Title string `json:"title"`
		} `json:"result"`
	}
	if err = json.Unmarshal(raw, &reply); err != nil {
		return "", err
	}
	return cleanTitle(reply.Result.Title), nil
}

package hub

import (
	"encoding/json"
	"log/slog"
	"regexp"
	"strings"
)

var prURL = regexp.MustCompile(`https://github\.com/[\w.-]+/[\w.-]+/pull/\d+`)

// eventPRs finds GitHub PR links in one transcript event. Links typed by the user or written by
// the agent count as mentions. A PR counts as created only when it appears in the short output
// of a tool call that creates PRs (created reports which tool_use ids did); other short output
// (gh pr view/edit, git push) is a mention, and longer output (searches, other chats, digests)
// is not about this chat's PRs.
func eventPRs(event json.RawMessage, created func(toolUseID string) bool) map[string]string {
	text := string(event)
	if !strings.Contains(text, "/pull/") {
		return nil
	}
	var e struct {
		Type    string `json:"type"`
		Message struct {
			Content []struct {
				Type      string          `json:"type"`
				ToolUseID string          `json:"tool_use_id"`
				Content   json.RawMessage `json:"content"`
			} `json:"content"`
		} `json:"message"`
	}
	found := map[string]string{}
	results := false
	if json.Unmarshal(event, &e) == nil && e.Type == "user" {
		for _, b := range e.Message.Content {
			if b.Type != "tool_result" {
				continue
			}
			results = true
			var s string
			if json.Unmarshal(b.Content, &s) != nil {
				s = string(b.Content)
			}
			if len(strings.TrimSpace(s)) >= 400 {
				continue
			}
			urls := prURL.FindAllString(s, -1)
			if len(urls) == 0 {
				continue
			}
			kind := "mentioned"
			if created != nil && created(b.ToolUseID) {
				kind = "created"
			}
			for _, u := range urls {
				if found[u] != "created" {
					found[u] = kind
				}
			}
		}
	}
	if !results {
		for _, u := range prURL.FindAllString(text, -1) {
			found[u] = "mentioned"
		}
	}
	if len(found) == 0 {
		return nil
	}
	return found
}

var prCreateCommand = regexp.MustCompile(`\bgh\s+pr\s+create\b`)

// toolCreatesPR reports whether a tool call input opens a pull request: `gh pr create` in a
// shell command, or a GitHub tool named like create_pull_request.
func toolCreatesPR(name string, input json.RawMessage) bool {
	n := strings.ToLower(name)
	if strings.Contains(n, "create_pull_request") || strings.Contains(n, "pr_create") {
		return true
	}
	var in struct {
		Command string `json:"command"`
	}
	return json.Unmarshal(input, &in) == nil && prCreateCommand.MatchString(in.Command)
}

// prToolCreates looks up the tool call behind a tool result in this chat and reports whether it
// opened a PR.
func (h *Hub) prToolCreates(session string, seq int64, id string) bool {
	if id == "" {
		return false
	}
	var raw string
	if h.db.QueryRow(
		`SELECT json FROM session_events WHERE session_id=? AND seq<? AND json LIKE ?
 ORDER BY seq DESC LIMIT 1`,
		session,
		seq,
		`%"tool_use"%"`+id+`"%`,
	).Scan(&raw) != nil {
		return false
	}
	var e struct {
		Message struct {
			Content []struct {
				Type  string          `json:"type"`
				ID    string          `json:"id"`
				Name  string          `json:"name"`
				Input json.RawMessage `json:"input"`
			} `json:"content"`
		} `json:"message"`
	}
	if json.Unmarshal([]byte(raw), &e) != nil {
		return false
	}
	for _, b := range e.Message.Content {
		if b.Type == "tool_use" && b.ID == id {
			return toolCreatesPR(b.Name, b.Input)
		}
	}
	return false
}

func (h *Hub) recordPRs(session string, seq int64, event json.RawMessage) bool {
	changed := false
	created := func(id string) bool { return h.prToolCreates(session, seq, id) }
	for u, kind := range eventPRs(event, created) {
		res, err := h.db.Exec(
			`INSERT INTO session_prs(session_id,url,kind,seq)
 VALUES(?,?,?,?)
 ON CONFLICT(session_id,url) DO UPDATE SET kind='created'
 WHERE excluded.kind='created' AND session_prs.kind<>'created'`,
			session,
			u,
			kind,
			seq,
		)
		if err != nil {
			slog.Warn("record PR", "session", session, "error", err)
			continue
		}
		if n, _ := res.RowsAffected(); n > 0 {
			changed = true
		}
	}
	return changed
}

// backfillPRs rebuilds PR links from stored transcripts once per version of the rules. v2 only
// counts PRs opened by a create call, so earlier "created" rows are demoted and re-derived.
func (h *Hub) backfillPRs() {
	var done string
	if h.db.QueryRow("SELECT value FROM settings WHERE key='prs_backfilled_v2'").
		Scan(&done) ==
		nil {
		return
	}
	h.db.Exec("UPDATE session_prs SET kind='mentioned' WHERE kind='created'")
	rows, err := h.db.Query(
		"SELECT session_id,seq,json FROM session_events WHERE json LIKE '%github.com/%/pull/%'",
	)
	if err != nil {
		return
	}
	type ev struct {
		id  string
		seq int64
		raw string
	}
	var evs []ev
	for rows.Next() {
		var e ev
		if rows.Scan(&e.id, &e.seq, &e.raw) == nil {
			evs = append(evs, e)
		}
	}
	rows.Close()
	for _, e := range evs {
		h.recordPRs(e.id, e.seq, json.RawMessage(e.raw))
	}
	h.db.Exec("INSERT OR REPLACE INTO settings(key,value) VALUES('prs_backfilled_v2','1')")
	slog.Info("PR backfill", "events", len(evs))
}

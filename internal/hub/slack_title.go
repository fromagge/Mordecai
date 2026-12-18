package hub

import (
	"context"
	"encoding/json"
	"log/slog"
	"regexp"
	"strings"
	"time"

	"github.com/example/switchboard/internal/proto"
)

var slackLinkRE = regexp.MustCompile(
	`https://[\w.-]+\.slack\.com/archives/[A-Z0-9]+/p(\d{10})(\d{6})(?:\?[\w=&.%-]*)?`)

// slackLinkIn is the first Slack message link in a prompt and the ts of the message it points
// at ("" when there is none).
func slackLinkIn(prompt string) (link, ts string) {
	m := slackLinkRE.FindStringSubmatch(prompt)
	if m == nil {
		return "", ""
	}
	return strings.TrimRight(m[0], ".%-"), m[1] + "." + m[2]
}

// slackChatTitle is a readable title for a chat started from a Slack message:
// "Slack · Christian: the start of the message".
func slackChatTitle(author, text string) string {
	text = clipRunes(text, earlyTitleMaxChars)
	if text == "" {
		return ""
	}
	if author != "" {
		return cleanTitle("Slack · " + author + ": " + text)
	}
	return cleanTitle("Slack · " + text)
}

// nameFromSlack replaces a title that is only a Slack link with the linked message. It runs
// beside the start and never blocks it; a failed read leaves the title as it was.
func (h *Hub) nameFromSlack(s Session, prompt string) {
	defer recoverJob("nameFromSlack")
	link, ts := slackLinkIn(prompt)
	if link == "" || !strings.Contains(s.Title, "slack.com/archives") {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	params, _ := json.Marshal(map[string]string{"permalink": link})
	raw, err := h.call(ctx, s.NodeID,
		proto.Message{Type: "rpc", Method: "slack.read", Params: params})
	if err != nil {
		slog.Debug("slack title read failed", "session", s.ID, "error", err)
		return
	}
	var res struct {
		Messages []struct {
			TS       string `json:"ts"`
			Text     string `json:"text"`
			UserName string `json:"user_name"`
			BotName  string `json:"bot_name"`
		} `json:"messages"`
	}
	if json.Unmarshal(raw, &res) != nil {
		return
	}
	for _, m := range res.Messages {
		if m.TS != ts {
			continue
		}
		if t := slackChatTitle(firstNonEmptyString(m.UserName, m.BotName), m.Text); t != "" {
			h.execMetadata(false, s.ID,
				"UPDATE sessions SET title=? WHERE id=? AND title_locked=0 AND title=?",
				t, s.ID, s.Title)
		}
		return
	}
}

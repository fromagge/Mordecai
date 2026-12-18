package node

import (
	"context"
	"encoding/json"
	"fmt"
	"net/url"
	"path/filepath"
	"strings"
	"time"
)

// Slack tools give chats the node's own Slack login (the one the Slack page
// uses), so they never go looking for raw tokens. Reads are pre-approved;
// slack_send_message goes through the normal approval card.
func slackTools() []any {
	str := func(description string) map[string]any {
		return map[string]any{"type": "string", "description": description}
	}
	num := func(description string) map[string]any {
		return map[string]any{
			"type":        "integer",
			"minimum":     1,
			"maximum":     200,
			"description": description,
		}
	}
	tool := func(name, description string, properties map[string]any, required ...string) any {
		if required == nil {
			required = []string{}
		}
		return map[string]any{
			"name":        name,
			"description": description,
			"inputSchema": map[string]any{
				"type":                 "object",
				"properties":           properties,
				"required":             required,
				"additionalProperties": false,
			},
		}
	}
	return []any{
		tool(
			"slack_read_thread",
			"Read a whole Slack thread (or a single message's thread) as the user. "+
				"Pass a Slack message link, or channel + ts.",
			map[string]any{
				"url":     str("Slack message link (https://<team>.slack.com/archives/C…/p…)"),
				"channel": str("Channel or DM ID"),
				"ts":      str("Message timestamp"),
			},
		),
		tool(
			"slack_read_channel",
			"Read recent messages in a Slack channel or DM, newest first.",
			map[string]any{
				"channel": str("Channel or DM ID (C…, D…, G…)"),
				"limit":   num("Messages to return (default 30)"),
				"before":  str("Only messages older than this ts"),
			},
			"channel",
		),
		tool(
			"slack_search",
			"Search Slack messages the user can see. "+
				"Supports Slack search syntax: from:@name, in:#channel, "+
				"before:/after:YYYY-MM-DD, \"exact phrase\".",
			map[string]any{
				"query": str("Slack search query"),
				"count": num("Results to return (default 20)"),
			},
			"query",
		),
		tool(
			"slack_find_user",
			"Look up Slack users by name, handle or user ID.",
			map[string]any{"name": str("Name, @handle or U… ID")},
			"name",
		),
		tool(
			"slack_download_files",
			"Download Slack files (screenshots, attachments) as the user: "+
				"pass their url_private links (https://files.slack.com/files-pri/…) "+
				"from slack_read_thread or slack_read_channel. "+
				"Plain curl on files.slack.com gets 403. "+
				"Saves them in this chat's attachments folder and returns the paths; "+
				"images also come back inline so you can look at them.",
			map[string]any{
				"urls": map[string]any{
					"type":        "array",
					"items":       map[string]any{"type": "string"},
					"minItems":    1,
					"maxItems":    10,
					"description": "files.slack.com links (url_private)",
				},
			},
			"urls",
		),
		tool(
			"slack_send_message",
			"Post a Slack message as the user. "+
				"Reply in a thread with reply_to (a message link) or channel + thread_ts. "+
				"The user approves each post.",
			map[string]any{
				"text":      str("Message text (Slack mrkdwn)"),
				"reply_to":  str("Slack message link to reply to in its thread"),
				"channel":   str("Channel or DM ID"),
				"thread_ts": str("Thread parent ts"),
			},
			"text",
		),
		tool(
			"slack_upload_files",
			"Upload files (screenshots, videos, logs, any file up to 100 MB) to Slack as the user, "+
				"all in one message. "+
				"Post to a channel/DM, or into a thread with reply_to (a message link) "+
				"or channel + thread_ts. "+
				"The user approves each upload.",
			map[string]any{
				"paths": map[string]any{
					"type":        "array",
					"items":       map[string]any{"type": "string"},
					"minItems":    1,
					"maxItems":    10,
					"description": "Files to upload, absolute or relative to your working directory",
				},
				"comment":   str("Message text to go with the files (Slack mrkdwn)"),
				"reply_to":  str("Slack message link to reply to in its thread"),
				"channel":   str("Channel or DM ID"),
				"thread_ts": str("Thread parent ts"),
			},
			"paths",
		),
	}
}

// sessionTools answers a chat's Switchboard tool calls: Slack runs here on the
// node with its own login, everything else goes to the hub.
func (n *Node) sessionTools(
	session string,
	p Profile,
) func(string, json.RawMessage) (any, error) {
	return func(method string, params json.RawMessage) (any, error) {
		switch {
		case method == "web_enabled":
			return p.Powers, nil
		case isWebTool(method):
			return n.webTool(session, p, method, params)
		case method == "slack_enabled":
			return n.Config.Slack != nil, nil
		case method == "slack_download_files":
			return n.slackDownload(session, params)
		case isSlackTool(method):
			return n.slackTool(method, params)
		case method == "share_media":
			return n.shareMedia(session, params)
		}
		return n.callHub(session, method, params)
	}
}

func isSlackTool(name string) bool {
	return strings.HasPrefix(name, "slack_")
}

// slackReadTools are allowed without asking.
func slackReadTools() []string {
	return []string{
		"slack_read_thread",
		"slack_read_channel",
		"slack_search",
		"slack_find_user",
		"slack_download_files",
	}
}

func (n *Node) slackTool(name string, raw json.RawMessage) (any, error) {
	if n.Config.Slack == nil {
		return nil, fmt.Errorf("Slack is not configured on this node; set it up on the Slack page")
	}
	var a struct {
		URL      string   `json:"url"`
		Channel  string   `json:"channel"`
		TS       string   `json:"ts"`
		Limit    int      `json:"limit"`
		Before   string   `json:"before"`
		Query    string   `json:"query"`
		Count    int      `json:"count"`
		Name     string   `json:"name"`
		Text     string   `json:"text"`
		ReplyTo  string   `json:"reply_to"`
		ThreadTS string   `json:"thread_ts"`
		Paths    []string `json:"paths"`
		Comment  string   `json:"comment"`
	}
	if len(raw) > 0 && json.Unmarshal(raw, &a) != nil {
		return nil, fmt.Errorf("invalid arguments")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 40*time.Second)
	defer cancel()
	rpc := func(method string, params map[string]any) (any, error) {
		b, _ := json.Marshal(params)
		return n.slackRPC(ctx, method, b)
	}
	switch name {
	case "slack_read_thread":
		if a.URL != "" {
			return rpc("slack.read", map[string]any{"permalink": a.URL})
		}
		return rpc("slack.thread", map[string]any{"channel": a.Channel, "ts": a.TS})
	case "slack_read_channel":
		limit := a.Limit
		if limit == 0 {
			limit = 30
		}
		return rpc(
			"slack.history",
			map[string]any{"channel": a.Channel, "limit": limit, "latest": a.Before},
		)
	case "slack_search":
		return rpc("slack.search", map[string]any{"query": a.Query, "count": a.Count})
	case "slack_find_user":
		return rpc("slack.user", map[string]any{"id_or_name": a.Name})
	case "slack_upload_files":
		channel, thread, err := slackTarget(a.Channel, a.ThreadTS, a.ReplyTo)
		if err != nil {
			return nil, err
		}
		for _, p := range a.Paths {
			if !filepath.IsAbs(p) {
				return nil, fmt.Errorf("paths must be absolute")
			}
		}
		upCtx, upCancel := context.WithTimeout(context.Background(), 5*time.Minute)
		defer upCancel()
		return n.Config.Slack.upload(upCtx, channel, thread, a.Comment, a.Paths)
	case "slack_send_message":
		channel, thread, err := slackTarget(a.Channel, a.ThreadTS, a.ReplyTo)
		if err != nil {
			return nil, err
		}
		posted, err := rpc(
			"slack.post",
			map[string]any{"channel": channel, "text": a.Text, "thread_ts": thread},
		)
		if err != nil {
			return nil, err
		}
		out := map[string]string{
			"channel":   posted.(map[string]string)["channel"],
			"ts":        posted.(map[string]string)["ts"],
			"thread_ts": thread,
		}
		if link, err := rpc(
			"slack.permalink",
			map[string]any{"channel": out["channel"], "ts": out["ts"]},
		); err == nil {
			out["permalink"] = threadPermalink(
				link.(map[string]string)["permalink"], out["channel"], thread,
			)
		}
		return out, nil
	}
	return nil, fmt.Errorf("unknown Slack tool %q", name)
}

// threadPermalink makes a reply's link name its thread, as Slack's own reply
// links do, so whatever opens it lands in the thread rather than the channel.
func threadPermalink(link, channel, thread string) string {
	if link == "" || thread == "" || strings.Contains(link, "thread_ts=") {
		return link
	}
	sep := "?"
	if strings.Contains(link, "?") {
		sep = "&"
	}
	return link + sep + url.Values{"thread_ts": {thread}, "cid": {channel}}.Encode()
}

// slackTarget picks where a post goes: a reply_to message link wins over
// channel + thread_ts.
func slackTarget(channel, thread, replyTo string) (string, string, error) {
	if replyTo == "" {
		return channel, thread, nil
	}
	m := slackPermalink.FindStringSubmatch(replyTo)
	if m == nil {
		return "", "", fmt.Errorf("reply_to is not a Slack message link")
	}
	channel, thread = m[1], m[2]+"."+m[3]
	if u, err := url.Parse(replyTo); err == nil && u.Query().Get("thread_ts") != "" {
		thread = u.Query().Get("thread_ts")
	}
	return channel, thread, nil
}

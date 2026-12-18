package node

import (
	"context"
	"net/url"
	"strconv"
	"sync"
)

// The item types Slack's web client asks for in its Activity inbox (captured from app.slack.com).
const slackActivityTypes = "at_user,at_user_group,at_channel,at_everyone,keyword," +
	"list_record_assigned,list_user_mentioned,list_todo_notification," +
	"list_approval_request,list_approval_reviewed,unjoined_channel_mention,thread_v2," +
	"message_reaction,bot_dm_bundle,dm,prejoin_dm_welcome_party_alert," +
	"internal_channel_invite,external_channel_invite,external_dm_invite," +
	"quietly_added_to_channel,channel,saved_reminder,list_record_edited"

type slackActivityItem struct {
	Key      string                 `json:"key"`
	Kind     string                 `json:"kind"`
	Type     string                 `json:"type"`
	Unread   bool                   `json:"unread,omitempty"`
	At       string                 `json:"at"`
	Channel  string                 `json:"channel"`
	ThreadTS string                 `json:"thread_ts,omitempty"`
	Message  *slackMessage          `json:"message,omitempty"`
	Reaction *slackActivityReaction `json:"reaction,omitempty"`
	Replies  int                    `json:"replies,omitempty"`
	Root     *slackMessage          `json:"root,omitempty"`
}

type slackActivityReaction struct {
	Name      string `json:"name"`
	UserName  string `json:"user_name"`
	UserImage string `json:"user_image,omitempty"`
}

// activity mirrors Slack's Activity tab via the web client's activity.feed
// (mentions, reactions to your messages, thread replies). Items only carry
// message refs, so each message is fetched by its ts. Workspaces where the
// feed is unavailable fall back to the mentions search.
func (c *SlackConfig) activity(ctx context.Context, limit int, cursor string) (any, error) {
	if limit <= 0 || limit > 50 {
		limit = 30
	}
	var feed struct {
		Items []struct {
			IsUnread bool   `json:"is_unread"`
			FeedTS   string `json:"feed_ts"`
			Key      string `json:"key"`
			Item     struct {
				Type    string `json:"type"`
				Message struct {
					TS       string `json:"ts"`
					Channel  string `json:"channel"`
					ThreadTS string `json:"thread_ts"`
				} `json:"message"`
				Reaction struct {
					User string `json:"user"`
					Name string `json:"name"`
				} `json:"reaction"`
				Bundle struct {
					Payload struct {
						// DMs (dm, bot_dm_bundle) carry their latest message here instead of in
						// item.message.
						Message struct {
							TS      string `json:"ts"`
							Channel string `json:"channel"`
						} `json:"message"`
						Thread struct {
							Channel  string `json:"channel_id"`
							LatestTS string `json:"latest_ts"`
							ThreadTS string `json:"thread_ts"`
							Unread   int    `json:"unread_msg_count"`
						} `json:"thread_entry"`
					} `json:"payload"`
				} `json:"bundle_info"`
			} `json:"item"`
		} `json:"items"`
		Meta struct {
			Next string `json:"next_cursor"`
		} `json:"response_metadata"`
	}
	// The same request Slack's web client makes for its Activity inbox; older modes now answer
	// invalid_arguments.
	params := url.Values{
		"limit": {strconv.Itoa(limit)},
		"types": {slackActivityTypes},
		"mode":  {"chrono_v1"},
		"archive_only": {
			"false",
		},
		"unread_only":              {"false"},
		"priority_only":            {"false"},
		"only_salesforce_channels": {"false"},
		"exclude_automations": {
			"false",
		},
		"automations_only":  {"false"},
		"is_activity_inbox": {"true"},
	}
	if cursor != "" {
		params.Set("cursor", cursor)
	}
	if err := c.callAt(ctx, true, "activity.feed", params, &feed); err != nil {
		return c.activityFromMentions(ctx, limit, err)
	}
	items := []slackActivityItem{}
	refs := []string{}
	for _, f := range feed.Items {
		it := slackActivityItem{
			Key:      f.Key,
			Type:     f.Item.Type,
			Unread:   f.IsUnread,
			At:       f.FeedTS,
			Channel:  f.Item.Message.Channel,
			ThreadTS: f.Item.Message.ThreadTS,
		}
		ts := f.Item.Message.TS
		switch f.Item.Type {
		case "message_reaction":
			it.Kind = "reaction"
			u := c.user(ctx, f.Item.Reaction.User)
			it.Reaction = &slackActivityReaction{
				f.Item.Reaction.Name,
				firstNonEmpty(u.RealName, f.Item.Reaction.User),
				u.Image48,
			}
		case "dm", "bot_dm_bundle":
			it.Kind = "dm"
			if m := f.Item.Bundle.Payload.Message; m.TS != "" {
				it.Channel, ts = m.Channel, m.TS
			}
		case "thread_v2", "thread_reply":
			it.Kind = "thread"
			if t := f.Item.Bundle.Payload.Thread; t.ThreadTS != "" {
				it.Channel, it.ThreadTS, it.Replies, ts = t.Channel, t.ThreadTS, t.Unread, firstNonEmpty(
					t.LatestTS,
					t.ThreadTS,
				)
			}
		default:
			it.Kind = "mention"
		}
		if it.Channel == "" || ts == "" {
			continue
		}
		items = append(items, it)
		refs = append(refs, ts)
	}
	var wg sync.WaitGroup
	sem := make(chan struct{}, 6)
	for i := range items {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			sem <- struct{}{}
			defer func() { <-sem }()
			// replies with a reply's ts returns just that message; with a root ts, the root first.
			var r struct {
				Messages []rawSlackMessage `json:"messages"`
			}
			if c.call(
				ctx,
				"conversations.replies",
				url.Values{
					"channel":   {items[i].Channel},
					"ts":        {refs[i]},
					"limit":     {"1"},
					"inclusive": {"true"},
				},
				&r,
			) != nil ||
				len(r.Messages) == 0 {
				return
			}
			m := c.normalize(ctx, r.Messages[:1])[0]
			items[i].Message = &m
			if items[i].ThreadTS == "" {
				items[i].ThreadTS = m.ThreadTS
			}
			// Activity cards say whose thread it is and what it's about, like Slack:
			// the root carries the participants and the opening line.
			if t := items[i].ThreadTS; t != "" && t != m.TS {
				var root struct {
					Messages []rawSlackMessage `json:"messages"`
				}
				if c.call(
					ctx,
					"conversations.replies",
					url.Values{
						"channel":   {items[i].Channel},
						"ts":        {t},
						"limit":     {"1"},
						"inclusive": {"true"},
					},
					&root,
				) == nil &&
					len(root.Messages) > 0 {
					rm := c.normalize(ctx, root.Messages[:1])[0]
					items[i].Root = &rm
				}
			}
		}(i)
	}
	wg.Wait()
	return map[string]any{"items": items, "next_cursor": feed.Meta.Next}, nil
}

func (c *SlackConfig) activityFromMentions(
	ctx context.Context,
	limit int,
	cause error,
) (any, error) {
	var me struct {
		UserID string `json:"user_id"`
	}
	if err := c.call(ctx, "auth.test", url.Values{}, &me); err != nil {
		return nil, cause
	}
	var r struct {
		Messages struct {
			Matches []rawSlackMessage `json:"matches"`
		} `json:"messages"`
	}
	query := url.Values{
		"query":    {"<@" + me.UserID + ">"},
		"count":    {strconv.Itoa(limit)},
		"sort":     {"timestamp"},
		"sort_dir": {"desc"},
	}
	if err := c.call(ctx, "search.messages", query, &r); err != nil {
		return nil, cause
	}
	items := []slackActivityItem{}
	for _, h := range c.searchHits(ctx, r.Messages.Matches) {
		m := h["message"].(slackMessage)
		items = append(
			items,
			slackActivityItem{
				Key:      h["permalink"].(string),
				Kind:     "mention",
				Type:     "at_user",
				At:       m.TS,
				Channel:  h["channel"].(string),
				ThreadTS: m.ThreadTS,
				Message:  &m,
			},
		)
	}
	// Say why: Slack's own refusal (e.g. "not_allowed_token_type"), shown with the fallback.
	return map[string]any{"items": items, "fallback": true, "fallback_reason": cause.Error()}, nil
}

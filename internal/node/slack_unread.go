package node

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"time"
)

// unread is the hub's cheap Slack heartbeat: one client.counts call that says,
// per conversation, whether it has unreads, how many mentions, and its latest
// message. The hub diffs consecutive answers to notify about new DMs,
// mentions and thread replies.
func (c *SlackConfig) unread(ctx context.Context) (any, error) {
	var counts struct {
		Channels []slackCount `json:"channels"`
		IMs      []slackCount `json:"ims"`
		MPIMs    []slackCount `json:"mpims"`
		Threads  struct {
			HasUnreads   bool `json:"has_unreads"`
			MentionCount int  `json:"mention_count"`
		} `json:"threads"`
	}
	if err := c.clientCounts(ctx, &counts); err != nil && err != errCountsRestricted {
		return nil, err
	}
	// Where Slack won't give counts at all, the heartbeat still answers (empty) instead of failing
	// every poll.
	me, _ := c.self(ctx)
	out := []map[string]any{}
	for kind, list := range map[string][]slackCount{
		"channel": counts.Channels,
		"im":      counts.IMs,
		"mpim":    counts.MPIMs,
	} {
		for _, x := range list {
			out = append(
				out,
				map[string]any{
					"id":       x.ID,
					"kind":     kind,
					"unread":   x.HasUnreads,
					"mentions": x.MentionCount,
					"latest":   x.Latest,
				},
			)
		}
	}
	return map[string]any{
		"user_id":       me,
		"conversations": out,
		"threads": map[string]any{
			"unread":   counts.Threads.HasUnreads,
			"mentions": counts.Threads.MentionCount,
		},
		"prefs": c.notifyPrefs(ctx),
	}, nil
}

// Slack users and group-DM members are looked up constantly (every message,
// sidebar and activity item) and rarely change, so they persist across node
// restarts. Users are refreshed after a week; group membership never changes.
const slackUserTTL = 7 * 24 * time.Hour

type slackDiskCache struct {
	Users   map[string]slackCachedUser `json:"users"`
	Groups  map[string][]string        `json:"groups"`
	Tagged  map[string]slackTag        `json:"tagged,omitempty"`
	SavedAt time.Time                  `json:"saved_at"`
}
type slackCachedUser struct {
	slackUser
	At time.Time `json:"at"`
}

func (c *SlackConfig) loadCache() {
	if c.cachePath == "" || c.cacheLoaded {
		return
	}
	c.cacheLoaded = true
	var d slackDiskCache
	b, err := os.ReadFile(c.cachePath)
	if err != nil || json.Unmarshal(b, &d) != nil {
		return
	}
	if c.users == nil {
		c.users = map[string]slackUser{}
	}
	if c.userAt == nil {
		c.userAt = map[string]time.Time{}
	}
	for id, u := range d.Users {
		if time.Since(u.At) < slackUserTTL {
			c.users[id], c.userAt[id] = u.slackUser, u.At
		}
	}
	if c.groups == nil {
		c.groups = map[string][]string{}
	}
	for id, m := range d.Groups {
		c.groups[id] = m
	}
	for id, t := range d.Tagged {
		if c.tagged == nil {
			c.tagged = map[string]slackTag{}
		}
		if cur := c.tagged[id]; cur.Count == 0 {
			c.tagged[id] = t
		}
	}
}

// saveCacheLocked writes the cache at most once a minute; callers hold c.mu.
func (c *SlackConfig) saveCacheLocked() {
	if c.cachePath == "" || time.Since(c.savedAt) < time.Minute {
		return
	}
	c.savedAt = time.Now()
	d := slackDiskCache{
		Users:   map[string]slackCachedUser{},
		Groups:  c.groups,
		Tagged:  c.tagged,
		SavedAt: c.savedAt,
	}
	for id, u := range c.users {
		d.Users[id] = slackCachedUser{u, c.userAt[id]}
	}
	b, err := json.Marshal(d)
	if err != nil {
		return
	}
	tmp := c.cachePath + ".tmp"
	if os.MkdirAll(filepath.Dir(c.cachePath), 0o700) == nil && os.WriteFile(tmp, b, 0o600) == nil {
		os.Rename(tmp, c.cachePath)
	}
}

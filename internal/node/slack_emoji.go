package node

import (
	"context"
	"encoding/json"
	"net/url"
	"os"
	"path/filepath"
	"time"
)

// slackEmojiTTL is how long the workspace's custom emoji list (big: 14k entries on large
// workspaces) is reused, in memory and on disk, before Slack is asked again.
const slackEmojiTTL = 7 * 24 * time.Hour

type slackEmojiDisk struct {
	Emoji map[string]string `json:"emoji"`
	At    time.Time         `json:"at"`
}

// emojiFile is the emoji list's file, beside the user cache (credentials file + ".emoji.json").
func (c *SlackConfig) emojiFile() string {
	if c.EnvFile == "" {
		return ""
	}
	return Expand(c.EnvFile) + ".emoji.json"
}

// emojiList is the custom emoji (name -> image URL or "alias:other"), from memory or disk while
// under a week old, else from Slack. If Slack fails, a stale copy is better than nothing. refresh
// (someone used an emoji the list lacks) skips the copy unless it was read in the last 5 minutes.
func (c *SlackConfig) emojiList(ctx context.Context, refresh bool) (map[string]string, error) {
	ttl := slackEmojiTTL
	if refresh {
		ttl = 5 * time.Minute
	}
	c.mu.Lock()
	if c.emoji != nil && time.Since(c.emojiAt) < ttl {
		e := c.emoji
		c.mu.Unlock()
		return e, nil
	}
	path := c.emojiFile()
	c.mu.Unlock()
	var disk slackEmojiDisk
	if path != "" {
		if b, err := os.ReadFile(path); err == nil && json.Unmarshal(b, &disk) == nil &&
			disk.Emoji != nil {
			if time.Since(disk.At) < ttl {
				c.mu.Lock()
				c.emoji, c.emojiAt = disk.Emoji, disk.At
				c.mu.Unlock()
				return disk.Emoji, nil
			}
		}
	}
	var r struct {
		Emoji map[string]string `json:"emoji"`
	}
	if err := c.call(ctx, "emoji.list", url.Values{}, &r); err != nil {
		if disk.Emoji != nil {
			return disk.Emoji, nil
		}
		return nil, err
	}
	if r.Emoji == nil {
		r.Emoji = map[string]string{}
	}
	now := time.Now()
	c.mu.Lock()
	c.emoji, c.emojiAt = r.Emoji, now
	c.mu.Unlock()
	if path != "" {
		if b, err := json.Marshal(slackEmojiDisk{Emoji: r.Emoji, At: now}); err == nil {
			tmp := path + ".tmp"
			if os.MkdirAll(filepath.Dir(path), 0o700) == nil &&
				os.WriteFile(tmp, b, 0o600) == nil {
				os.Rename(tmp, path)
			}
		}
	}
	return r.Emoji, nil
}

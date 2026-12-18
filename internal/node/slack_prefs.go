package node

import (
	"context"
	"encoding/json"
	"net/url"
	"strings"
	"sync"
	"time"
)

// Slack's own notification settings, so Mordecai notifies when Slack would: muted conversations
// and ones set to Nothing stay quiet, ones set to All new messages notify on every message,
// keywords count like mentions, and do not disturb (scheduled or snoozed) holds alerts back.
// They're the same two calls Slack's web client makes, asked again every slackPrefsEvery.
const slackPrefsEvery = 5 * time.Minute

type slackPrefs struct {
	Default string `json:"default"` // everything, mentions or nothing
	// conversation -> its own level (muted is nothing)
	Channels map[string]string `json:"channels,omitempty"`
	Keywords []string          `json:"keywords,omitempty"`
	Quiet    [][2]int64        `json:"quiet,omitempty"` // do-not-disturb windows, unix seconds
}

type slackPrefsCache struct {
	mu    sync.Mutex
	prefs slackPrefs
	at    time.Time
}

// notifyPrefs returns the settings, refreshed when older than slackPrefsEvery. A failed refresh
// keeps the last ones (or Slack's defaults), so notifications never stop over it.
func (c *SlackConfig) notifyPrefs(ctx context.Context) slackPrefs {
	c.prefsCache.mu.Lock()
	defer c.prefsCache.mu.Unlock()
	if time.Since(c.prefsCache.at) < slackPrefsEvery {
		return c.prefsCache.prefs
	}
	c.prefsCache.at = time.Now()
	var r struct {
		Prefs struct {
			Muted     string `json:"muted_channels"`
			All       string `json:"all_notifications_prefs"`
			Highlight string `json:"highlight_words"`
		} `json:"prefs"`
	}
	if err := c.call(ctx, "users.prefs.get", url.Values{}, &r); err != nil {
		if c.prefsCache.prefs.Default == "" {
			c.prefsCache.prefs.Default = "mentions"
		}
		return c.prefsCache.prefs
	}
	var dnd struct {
		DNDEnabled    bool  `json:"dnd_enabled"`
		Start         int64 `json:"next_dnd_start_ts"`
		End           int64 `json:"next_dnd_end_ts"`
		SnoozeEnabled bool  `json:"snooze_enabled"`
		SnoozeEnd     int64 `json:"snooze_endtime"`
	}
	quiet := [][2]int64{}
	if c.call(ctx, "dnd.info", url.Values{}, &dnd) == nil {
		if dnd.SnoozeEnabled && dnd.SnoozeEnd > 0 {
			quiet = append(quiet, [2]int64{time.Now().Unix(), dnd.SnoozeEnd})
		}
		if dnd.DNDEnabled && dnd.End > dnd.Start {
			quiet = append(quiet, [2]int64{dnd.Start, dnd.End})
		}
	}
	c.prefsCache.prefs = parseSlackPrefs(r.Prefs.Muted, r.Prefs.All, r.Prefs.Highlight, quiet)
	return c.prefsCache.prefs
}

func parseSlackPrefs(muted, all, highlight string, quiet [][2]int64) slackPrefs {
	var a struct {
		Global struct {
			Desktop string `json:"global_desktop"`
		} `json:"global"`
		Channels map[string]struct {
			Desktop string `json:"desktop"`
			Muted   bool   `json:"muted"`
		} `json:"channels"`
	}
	json.Unmarshal([]byte(all), &a)
	p := slackPrefs{
		Default:  slackLevel(a.Global.Desktop),
		Channels: map[string]string{},
		Quiet:    quiet,
	}
	if p.Default == "" {
		p.Default = "mentions"
	}
	for id, ch := range a.Channels {
		if ch.Muted {
			p.Channels[id] = "nothing"
		} else if l := slackLevel(ch.Desktop); l != "" {
			p.Channels[id] = l
		}
	}
	for _, id := range strings.Split(muted, ",") {
		if id = strings.TrimSpace(id); id != "" {
			p.Channels[id] = "nothing"
		}
	}
	for _, w := range strings.Split(highlight, ",") {
		if w = strings.TrimSpace(w); w != "" {
			p.Keywords = append(p.Keywords, w)
		}
	}
	return p
}

// slackLevel names Slack's notification levels; "" is "use the default".
func slackLevel(s string) string {
	switch s {
	case "everything", "all":
		return "everything"
	case "mention", "mentions", "mentions_dms":
		return "mentions"
	case "nothing", "none":
		return "nothing"
	}
	return ""
}

// matchesKeyword says whether a message has one of the keywords, as Slack matches them: whole
// words, any case.
func matchesKeyword(text string, keywords []string) bool {
	if len(keywords) == 0 || text == "" {
		return false
	}
	lower := strings.ToLower(text)
	for _, k := range keywords {
		k = strings.ToLower(k)
		for i := 0; ; {
			j := strings.Index(lower[i:], k)
			if j < 0 {
				break
			}
			start, end := i+j, i+j+len(k)
			if (start == 0 || !isWordByte(lower[start-1])) &&
				(end == len(lower) || !isWordByte(lower[end])) {
				return true
			}
			i = start + 1
		}
	}
	return false
}

func isWordByte(b byte) bool {
	return b == '_' || b >= '0' && b <= '9' || b >= 'a' && b <= 'z' || b >= 0x80
}

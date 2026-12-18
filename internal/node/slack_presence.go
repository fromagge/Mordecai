package node

import (
	"context"
	"net/url"
	"sync"
	"time"
)

const (
	presenceTTL   = 60 * time.Second
	presenceMax   = 50 // ids looked at per call
	presenceLimit = 8  // lookups at once
)

type slackPresence struct {
	state string // "active" or "away"
	at    time.Time
}

// presenceOf says "active" or "away" for each user (up to 50), asking Slack for those not
// looked up in the last minute. Anyone Slack can't answer for is left out.
func (c *SlackConfig) presenceOf(ctx context.Context, ids []string) map[string]string {
	if len(ids) > presenceMax {
		ids = ids[:presenceMax]
	}
	out := map[string]string{}
	var stale []string
	c.mu.Lock()
	for _, id := range ids {
		if id == "" {
			continue
		}
		if got, ok := c.presence[id]; ok && time.Since(got.at) < presenceTTL {
			out[id] = got.state
		} else {
			stale = append(stale, id)
		}
	}
	c.mu.Unlock()
	var wg sync.WaitGroup
	var outMu sync.Mutex
	gate := make(chan struct{}, presenceLimit)
	for _, id := range stale {
		wg.Add(1)
		gate <- struct{}{}
		go func() {
			defer wg.Done()
			defer func() { <-gate }()
			var r struct {
				Presence string `json:"presence"`
			}
			if c.call(ctx, "users.getPresence", url.Values{"user": {id}}, &r) != nil ||
				r.Presence == "" {
				return
			}
			c.mu.Lock()
			if c.presence == nil {
				c.presence = map[string]slackPresence{}
			}
			c.presence[id] = slackPresence{state: r.Presence, at: time.Now()}
			c.mu.Unlock()
			outMu.Lock()
			out[id] = r.Presence
			outMu.Unlock()
		}()
	}
	wg.Wait()
	return out
}

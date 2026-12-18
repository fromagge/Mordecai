package node

import (
	"context"
	"errors"
	"net/url"
	"strconv"
	"time"
)

// slackChannelPages caps how many users.conversations pages a sidebar load reads (1,000 each).
const slackChannelPages = 20

// slackRecentDMs is how many of the newest DMs and group DMs a sidebar load names; unread and
// starred ones always come too. The web shows the 20 newest, like Slack's default.
const slackRecentDMs = 40

// dirTTL is how long the people directory is reused before it's read again.
const dirTTL = 24 * time.Hour

// dirLoadTimeout bounds one whole crawl of the directory; it runs on its own, not in a request.
var dirLoadTimeout = 5 * time.Minute

// dirRetryAfter is how long after a failed crawl the next one waits.
var dirRetryAfter = 30 * time.Second

var errDirLoading = errors.New("still loading the Slack people list, try again in a moment")

type dirUser struct {
	slackUser
	display string
}

func slackTSNum(ts string) float64 {
	f, _ := strconv.ParseFloat(ts, 64)
	return f
}

// directory is everyone in the workspace who isn't deleted. One background crawl reads them
// page by page (big workspaces have tens of thousands of people), shared by every caller and
// detached from any request. Only a complete crawl is kept, for a day; once that's up the old
// list is still served while a fresh one loads. The bool says whether the list is complete: on
// a cold start a caller whose ctx ends first gets the pages read so far.
func (c *SlackConfig) directory(ctx context.Context) ([]dirUser, bool, error) {
	c.mu.Lock()
	if c.dir != nil {
		if time.Since(c.dirAt) >= dirTTL {
			c.startDirLoadLocked()
		}
		d := c.dir
		c.mu.Unlock()
		return d, true, nil
	}
	c.startDirLoadLocked()
	done := c.dirLoad
	c.mu.Unlock()
	if done != nil {
		select {
		case <-done:
		case <-ctx.Done():
		}
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.dir != nil {
		return c.dir, true, nil
	}
	if len(c.dirPartial) > 0 {
		return c.dirPartial, false, nil
	}
	if c.dirLoad != nil || ctx.Err() != nil {
		return nil, false, errDirLoading
	}
	return nil, false, c.dirErr
}

// startDirLoadLocked starts the background crawl unless one is running or one just failed.
func (c *SlackConfig) startDirLoadLocked() {
	if c.dirLoad != nil || (!c.dirFailAt.IsZero() && time.Since(c.dirFailAt) < dirRetryAfter) {
		return
	}
	done := make(chan struct{})
	c.dirLoad, c.dirPartial = done, nil
	go func() {
		ctx, stop := context.WithTimeout(context.Background(), dirLoadTimeout)
		defer stop()
		out, err := c.crawlDirectory(ctx)
		c.mu.Lock()
		if err == nil {
			c.dir, c.dirAt, c.dirPartial, c.dirErr, c.dirFailAt = out, time.Now(), nil, nil, time.Time{}
		} else {
			// Not complete, so not kept as the directory; the pages read so far stay for searching
			// until the next try.
			c.dirErr, c.dirFailAt = err, time.Now()
		}
		c.dirLoad = nil
		c.mu.Unlock()
		close(done)
	}()
}

// warmDirectory starts reading the people in the background (e.g. at node start).
func (c *SlackConfig) warmDirectory() {
	c.mu.Lock()
	if c.dir == nil {
		c.startDirLoadLocked()
	}
	c.mu.Unlock()
}

// crawlDirectory reads every users.list page. While the directory is still empty, the pages
// read so far are published in dirPartial.
func (c *SlackConfig) crawlDirectory(ctx context.Context) ([]dirUser, error) {
	var out []dirUser
	cursor := ""
	for page := 0; page < 100; page++ {
		var r struct {
			Members []struct {
				ID      string `json:"id"`
				Name    string `json:"name"`
				Deleted bool   `json:"deleted"`
				Profile struct {
					Image48     string `json:"image_48"`
					DisplayName string `json:"display_name"`
					RealName    string `json:"real_name"`
				} `json:"profile"`
			} `json:"members"`
			Meta struct {
				Next string `json:"next_cursor"`
			} `json:"response_metadata"`
		}
		params := url.Values{"limit": {"1000"}}
		if cursor != "" {
			params.Set("cursor", cursor)
		}
		if err := c.call(ctx, "users.list", params, &r); err != nil {
			return nil, err
		}
		for _, m := range r.Members {
			if m.Deleted {
				continue
			}
			out = append(
				out,
				dirUser{
					slackUser: slackUser{
						ID:       m.ID,
						Name:     m.Name,
						RealName: firstNonEmpty(m.Profile.DisplayName, m.Profile.RealName, m.Name),
						Image48:  m.Profile.Image48,
					},
					display: m.Profile.RealName,
				},
			)
		}
		if r.Meta.Next == "" {
			break
		}
		cursor = r.Meta.Next
		c.mu.Lock()
		if c.dir == nil {
			c.dirPartial = out
		}
		c.mu.Unlock()
	}
	return out, nil
}

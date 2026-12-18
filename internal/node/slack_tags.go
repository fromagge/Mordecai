package node

import (
	"context"
	"regexp"
	"sort"
	"strings"
	"time"
)

// slackTag is how often, and when last, the user @mentioned one person in a message sent from
// here. It ranks the people autocomplete; it persists in the Slack cache file (slack_unread.go).
type slackTag struct {
	Count int       `json:"n"`
	At    time.Time `json:"at"`
}

// slackMaxTagged bounds how many people are remembered.
const slackMaxTagged = 500

var slackMentionToken = regexp.MustCompile(`<@([UW][A-Z0-9]+)(?:\|[^>]*)?>`)

// countTags adds one to each person @mentioned in an outgoing message and saves the cache now
// (a send is rare, so it isn't held to the once-a-minute limit).
func (c *SlackConfig) countTags(text string) {
	found := slackMentionToken.FindAllStringSubmatch(text, -1)
	if len(found) == 0 {
		return
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	c.loadCache()
	if c.tagged == nil {
		c.tagged = map[string]slackTag{}
	}
	now := time.Now()
	seen := map[string]bool{}
	for _, m := range found {
		if seen[m[1]] {
			continue
		}
		seen[m[1]] = true
		t := c.tagged[m[1]]
		c.tagged[m[1]] = slackTag{Count: t.Count + 1, At: now}
	}
	if len(c.tagged) > slackMaxTagged {
		ids := c.taggedIDsLocked()
		for _, id := range ids[slackMaxTagged:] {
			delete(c.tagged, id)
		}
	}
	c.savedAt = time.Time{}
	c.saveCacheLocked()
}

// taggedIDsLocked is every tagged person, most tagged first (most recent first among equals).
func (c *SlackConfig) taggedIDsLocked() []string {
	ids := make([]string, 0, len(c.tagged))
	for id := range c.tagged {
		ids = append(ids, id)
	}
	sort.Slice(ids, func(i, j int) bool {
		a, b := c.tagged[ids[i]], c.tagged[ids[j]]
		if a.Count != b.Count {
			return a.Count > b.Count
		}
		if !a.At.Equal(b.At) {
			return a.At.After(b.At)
		}
		return ids[i] < ids[j]
	})
	return ids
}

// topTagged is the n people the user mentions most, named from the directory when it's loaded
// and otherwise from the user cache or Slack.
func (c *SlackConfig) topTagged(ctx context.Context, n int) []slackUser {
	c.mu.Lock()
	c.loadCache()
	ids := c.taggedIDsLocked()
	if len(ids) > n {
		ids = ids[:n]
	}
	dir := c.dir
	c.mu.Unlock()
	byID := map[string]slackUser{}
	if len(dir) > 0 {
		want := map[string]bool{}
		for _, id := range ids {
			want[id] = true
		}
		for _, d := range dir {
			if want[d.ID] {
				byID[d.ID] = d.slackUser
			}
		}
	}
	out := []slackUser{}
	for _, id := range ids {
		u, ok := byID[id]
		if !ok {
			u = c.user(ctx, id)
		}
		out = append(out, u)
	}
	return out
}

var slackHandleSeparators = strings.NewReplacer(".", " ", "_", " ", "-", " ")

// searchPeople is who matches q: every word of it is part of the name, real name or handle (where
// "." "_" "-" count as spaces, so "sebastian montes" finds "sebastian.montes"). People the user
// mentions often come first, then those whose name starts with q, then the rest; at most 50.
func (c *SlackConfig) searchPeople(members []dirUser, q string) []slackUser {
	tokens := strings.Fields(strings.ToLower(q))
	if len(tokens) == 0 {
		return []slackUser{}
	}
	whole := strings.Join(tokens, " ")
	c.mu.Lock()
	c.loadCache()
	tags := make(map[string]slackTag, len(c.tagged))
	for id, t := range c.tagged {
		tags[id] = t
	}
	c.mu.Unlock()
	var tagged, prefix, rest []dirUser
	for _, m := range members {
		name := strings.ToLower(m.Name)
		fields := []string{
			name,
			slackHandleSeparators.Replace(name),
			strings.ToLower(m.RealName),
			strings.ToLower(m.display),
		}
		all := true
		for _, tok := range tokens {
			hit := false
			for _, f := range fields {
				if strings.Contains(f, tok) {
					hit = true
					break
				}
			}
			if !hit {
				all = false
				break
			}
		}
		if !all {
			continue
		}
		switch {
		case tags[m.ID].Count > 0:
			tagged = append(tagged, m)
		case hasAnyPrefix(fields, whole):
			if len(prefix) < 50 {
				prefix = append(prefix, m)
			}
		case len(rest) < 50:
			rest = append(rest, m)
		}
	}
	sort.SliceStable(tagged, func(i, j int) bool {
		a, b := tags[tagged[i].ID], tags[tagged[j].ID]
		if a.Count != b.Count {
			return a.Count > b.Count
		}
		return a.At.After(b.At)
	})
	out := []slackUser{}
	for _, list := range [][]dirUser{tagged, prefix, rest} {
		for _, m := range list {
			if len(out) >= 50 {
				return out
			}
			out = append(out, m.slackUser)
		}
	}
	return out
}

func hasAnyPrefix(fields []string, p string) bool {
	for _, f := range fields {
		if strings.HasPrefix(f, p) {
			return true
		}
	}
	return false
}

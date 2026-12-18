package node

import (
	"context"
	"net/url"
	"strings"
	"sync"
)

// withGroups names group DMs after their members (minus you) and attaches their
// avatars, the way Slack's sidebar does. Slack only gives group DMs handle-based
// names like "mpdm-ana--ben-1", so members are looked up once and cached: a
// group DM's membership never changes.
func (c *SlackConfig) withGroups(ctx context.Context, out []map[string]any) []map[string]any {
	me, _ := c.self(ctx)
	var wg sync.WaitGroup
	sem := make(chan struct{}, 6)
	for _, ch := range out {
		if ch["kind"] != "mpim" {
			continue
		}
		wg.Add(1)
		go func(ch map[string]any) {
			defer wg.Done()
			sem <- struct{}{}
			defer func() { <-sem }()
			ids := c.groupMembers(ctx, ch["id"].(string))
			if len(ids) == 0 {
				// Slack wouldn't list the members: take them from the handles in its name, as
				// known.
				if members := c.membersFromHandles(ch["name"].(string), me); len(members) > 0 {
					names := []string{}
					for _, m := range members {
						names = append(names, m.Name)
					}
					c.mu.Lock()
					ch["members"], ch["name"] = members, strings.Join(names, ", ")
					c.mu.Unlock()
				}
				return
			}
			members, names := []slackParticipant{}, []string{}
			for _, id := range ids {
				if id == me {
					continue
				}
				u := c.user(ctx, id)
				name := firstNonEmpty(u.RealName, u.Name, id)
				members = append(members, slackParticipant{ID: id, Name: name, Image48: u.Image48})
				names = append(names, name)
			}
			if len(members) == 0 {
				return
			}
			c.mu.Lock()
			ch["members"] = members
			ch["name"] = strings.Join(names, ", ")
			c.mu.Unlock()
		}(ch)
	}
	wg.Wait()
	return out
}

func (c *SlackConfig) groupMembers(ctx context.Context, id string) []string {
	c.mu.Lock()
	c.loadCache()
	ids, ok := c.groups[id]
	c.mu.Unlock()
	if ok {
		return ids
	}
	var r struct {
		Members []string `json:"members"`
	}
	// Some Enterprise Grid workspaces answer only along the web client's route.
	params := url.Values{"channel": {id}, "limit": {"100"}}
	if c.call(ctx, "conversations.members", params, &r) != nil || len(r.Members) == 0 {
		if c.callAt(ctx, true, "conversations.members", params, &r) != nil || len(r.Members) == 0 {
			return nil // not cached: asked again next time
		}
	}
	c.mu.Lock()
	if c.groups == nil {
		c.groups = map[string][]string{}
	}
	c.groups[id] = r.Members
	c.saveCacheLocked()
	c.mu.Unlock()
	return r.Members
}

// membersFromHandles turns "mpdm-ana.ruiz--ben--me-1" into its people (Ana Ruiz, Ben) using the
// users already known (others keep their handle), leaving me out.
func (c *SlackConfig) membersFromHandles(name, me string) []slackParticipant {
	if !strings.HasPrefix(name, "mpdm-") {
		return nil
	}
	handles := strings.Split(strings.TrimSuffix(strings.TrimPrefix(name, "mpdm-"), "-1"), "--")
	c.mu.Lock()
	defer c.mu.Unlock()
	byHandle := map[string]slackUser{}
	for _, u := range c.users {
		byHandle[u.Name] = u
	}
	members := []slackParticipant{}
	for _, h := range handles {
		u, ok := byHandle[h]
		switch {
		case ok && u.ID == me:
		case ok:
			members = append(
				members,
				slackParticipant{ID: u.ID, Name: firstNonEmpty(u.RealName, h), Image48: u.Image48},
			)
		default:
			members = append(members, slackParticipant{Name: h})
		}
	}
	return members
}

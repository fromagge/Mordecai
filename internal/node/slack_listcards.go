package node

import (
	"context"
	"regexp"
	"sync"
	"time"
)

// Slack Lists cards ("PROJ-23745 · Item in PR List") arrive with only a title
// and a link carrying the list and record ids; Slack's own client fetches the
// row. The node does the same: it reads the list once (cached briefly, every
// card in a channel shares it) and attaches the row's columns and values.

var slackListItem = regexp.MustCompile(
	`/lists/[A-Z0-9]+/(F[A-Z0-9]+)\?(?:.*&)?record_id=(Rec[A-Za-z0-9]+)`,
)

const (
	slackListTTL   = 2 * time.Minute
	slackListPages = 10
)

type slackListRecord struct {
	List    string              `json:"list"`
	Columns []map[string]string `json:"columns"`
	Values  map[string]any      `json:"values"`
}

type slackListSnapshot struct {
	at      time.Time
	title   string
	columns []map[string]string
	rows    map[string]map[string]any
}

var slackLists = struct {
	sync.Mutex
	byID map[string]*slackListSnapshot
}{byID: map[string]*slackListSnapshot{}}

func (c *SlackConfig) listCard(ctx context.Context, urls ...string) *slackListRecord {
	var listID, recordID string
	for _, u := range urls {
		if m := slackListItem.FindStringSubmatch(u); m != nil {
			listID, recordID = m[1], m[2]
			break
		}
	}
	if listID == "" {
		return nil
	}
	snap := c.listSnapshot(ctx, listID)
	if snap == nil {
		return nil
	}
	row, ok := snap.rows[recordID]
	if !ok {
		return nil
	}
	values, _ := row["values"].(map[string]any)
	return &slackListRecord{List: snap.title, Columns: snap.columns, Values: values}
}

func (c *SlackConfig) listSnapshot(ctx context.Context, listID string) *slackListSnapshot {
	slackLists.Lock()
	defer slackLists.Unlock()
	if s := slackLists.byID[listID]; s != nil && time.Since(s.at) < slackListTTL {
		return s
	}
	snap := &slackListSnapshot{at: time.Now(), rows: map[string]map[string]any{}}
	cursor := ""
	for i := 0; i < slackListPages; i++ {
		page, err := c.listPage(ctx, listID, cursor, 200)
		if err != nil {
			if old := slackLists.byID[listID]; old != nil {
				return old
			}
			return nil
		}
		snap.title, snap.columns = page.Title, page.Columns
		for _, r := range page.Rows {
			if id, _ := r["id"].(string); id != "" {
				snap.rows[id] = r
			}
		}
		if cursor = page.Next; cursor == "" {
			break
		}
	}
	slackLists.byID[listID] = snap
	return snap
}

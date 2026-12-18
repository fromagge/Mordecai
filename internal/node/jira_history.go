package node

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"slices"
	"strings"
)

type jiraHistoryItem struct {
	Field     string `json:"field"`
	FieldType string `json:"field_type"`
	From      string `json:"from"`
	To        string `json:"to"`
	ToMD      string `json:"to_md,omitempty"`
}
type jiraHistoryEntry struct {
	ID      string            `json:"id"`
	Author  string            `json:"author"`
	Created string            `json:"created"`
	Items   []jiraHistoryItem `json:"items"`
}
type jiraHistory struct {
	Total   int                `json:"total"`
	Entries []jiraHistoryEntry `json:"entries"`
}
type jiraChangelogPage struct {
	Total  int `json:"total"`
	Values []struct {
		ID     string `json:"id"`
		Author struct {
			Name string `json:"displayName"`
		} `json:"author"`
		Created string `json:"created"`
		Items   []struct {
			Field      string          `json:"field"`
			FieldType  string          `json:"fieldtype"`
			From       json.RawMessage `json:"from"`
			To         json.RawMessage `json:"to"`
			FromString *string         `json:"fromString"`
			ToString   *string         `json:"toString"`
		} `json:"items"`
	} `json:"values"`
}

func jiraChangeValue(raw json.RawMessage) string {
	var s string
	if json.Unmarshal(raw, &s) == nil {
		return s
	}
	if string(raw) == "null" {
		return ""
	}
	if len(raw) > 0 && raw[0] == '{' {
		return adfMarkdown(raw)
	}
	return string(raw)
}

func (c jiraClient) history(ctx context.Context, path string, start, max int) (jiraHistory, error) {
	result := jiraHistory{Entries: []jiraHistoryEntry{}}
	fetch := func(offset, limit int) (jiraChangelogPage, error) {
		var p jiraChangelogPage
		_, err := c.request(
			ctx,
			http.MethodGet,
			path+"/changelog",
			url.Values{"startAt": {fmt.Sprint(offset)}, "maxResults": {fmt.Sprint(limit)}},
			nil,
			&p,
		)
		return p, err
	}
	probe, err := fetch(0, 1)
	if err != nil {
		return result, err
	}
	result.Total = probe.Total
	end := result.Total - start
	if end <= 0 {
		return result, nil
	}
	begin := end - max
	if begin < 0 {
		begin = 0
	}
	for offset := begin; offset < end; {
		page, err := fetch(offset, end-offset)
		if err != nil {
			return result, err
		}
		if len(page.Values) == 0 {
			return result, fmt.Errorf("Jira changelog pagination made no progress")
		}
		for _, e := range page.Values {
			if offset >= end {
				break
			}
			offset++
			entry := jiraHistoryEntry{
				ID:      e.ID,
				Author:  e.Author.Name,
				Created: e.Created,
				Items:   []jiraHistoryItem{},
			}
			for _, item := range e.Items {
				from, to := jiraChangeValue(item.From), jiraChangeValue(item.To)
				if item.FromString != nil {
					from = *item.FromString
				}
				if item.ToString != nil {
					to = *item.ToString
				}
				out := jiraHistoryItem{
					Field:     item.Field,
					FieldType: item.FieldType,
					From:      from,
					To:        to,
				}
				rich := strings.EqualFold(item.Field, "description") ||
					(len(item.To) > 0 && item.To[0] == '{') ||
					(len(item.From) > 0 && item.From[0] == '{')
				if rich {
					out.From, out.To = "(text changed)", "(text changed)"
					text := []rune(to)
					if len(text) > 2000 {
						text = text[:2000]
					}
					out.ToMD = string(text)
				}
				entry.Items = append(entry.Items, out)
			}
			result.Entries = append(result.Entries, entry)
		}
	}
	slices.Reverse(result.Entries)
	return result, nil
}
func (c jiraClient) worklog(ctx context.Context, path string) (any, error) {
	entries := []map[string]string{}
	for offset := 0; ; {
		var p struct {
			Total    int `json:"total"`
			Worklogs []struct {
				Author struct {
					Name string `json:"displayName"`
				} `json:"author"`
				Started   string          `json:"started"`
				TimeSpent string          `json:"timeSpent"`
				Comment   json.RawMessage `json:"comment"`
			} `json:"worklogs"`
		}
		_, err := c.request(
			ctx,
			http.MethodGet,
			path+"/worklog",
			url.Values{"startAt": {fmt.Sprint(offset)}, "maxResults": {"100"}},
			nil,
			&p,
		)
		if err != nil {
			return nil, err
		}
		if p.Total > 500 || len(entries)+len(p.Worklogs) > 500 {
			return nil, fmt.Errorf("Jira work log exceeds bounded page limit")
		}
		for _, w := range p.Worklogs {
			entries = append(
				entries,
				map[string]string{
					"author":     w.Author.Name,
					"started":    w.Started,
					"time_spent": w.TimeSpent,
					"comment":    adfText(w.Comment),
				},
			)
		}
		offset += len(p.Worklogs)
		if offset >= p.Total {
			break
		}
		if len(p.Worklogs) == 0 || offset >= 500 {
			return nil, fmt.Errorf("Jira work log exceeds bounded page limit")
		}
	}
	return map[string]any{"entries": entries}, nil
}

package node

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"testing"
)

const changelogFixture = `{"id":"8","author":{"displayName":"Dana Rivers",
"avatarUrls":{"48x48":"https://private/avatar"}},"created":"2026-10-22T10:00:00Z","items":[
{"field":"status","fieldtype":"jira","from":"1","fromString":"To Do","to":"3",
"toString":"In Progress"},
{"field":"assignee","fieldtype":"jira","from":"private-id","fromString":"Dana",
"to":"other-id","toString":"Alex"},
{"field":"priority","fieldtype":"jira","fromString":"Medium","toString":"High"},
{"field":"labels","fieldtype":"jira","fromString":"triage backend","toString":"backend ready"},
{"field":"Sprint","fieldtype":"custom","fromString":"Sprint 23","toString":"Sprint 24"},
{"field":"description","fieldtype":"jira","fromString":"old text","toString":"new text"},
{"field":"Story Points","fieldtype":"custom","from":"3","to":"5"},
{"field":"resolution","fieldtype":"jira","from":"10000","fromString":null,"to":null,
"toString":null}]}`

func TestJiraHistoryNewestPaginationAndFields(t *testing.T) {
	n := jiraTestNode(t, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/rest/api/3/issue/TEST-1/changelog" {
			t.Errorf("unexpected path: %s", r.URL.Path)
		}
		start, _ := strconv.Atoi(r.URL.Query().Get("startAt"))
		max, _ := strconv.Atoi(r.URL.Query().Get("maxResults"))
		end := min(8, start+min(max, 2))
		values := []json.RawMessage{}
		for i := start; i < end; i++ {
			value := strings.Replace(changelogFixture, `"id":"8"`, fmt.Sprintf(`"id":"%d"`, i+1), 1)
			values = append(values, json.RawMessage(value))
		}
		json.NewEncoder(w).Encode(map[string]any{"total": 8, "values": values})
	})
	for _, test := range []struct {
		params string
		ids    string
	}{
		{`{"key":"TEST-1","max":3}`, "8,7,6"},
		{`{"key":"TEST-1","start_at":3,"max":3}`, "5,4,3"},
		{`{"key":"TEST-1","start_at":6,"max":3}`, "2,1"},
		{`{"key":"TEST-1","start_at":8}`, ""},
		{`{"key":"TEST-1","max":999}`, "8,7,6,5,4,3,2,1"},
	} {
		raw, err := n.jiraRPC(context.Background(), "jira.history", json.RawMessage(test.params))
		if err != nil {
			t.Fatal(err)
		}
		result := raw.(jiraHistory)
		ids := []string{}
		for _, e := range result.Entries {
			ids = append(ids, e.ID)
		}
		if result.Total != 8 || strings.Join(ids, ",") != test.ids {
			t.Fatalf("wrong page: %+v", result)
		}
		if len(result.Entries) == 0 {
			continue
		}
		items := result.Entries[0].Items
		if len(items) != 8 || items[0].From != "To Do" || items[1].To != "Alex" ||
			items[5].To != "(text changed)" ||
			items[5].ToMD != "new text" ||
			items[6].To != "5" ||
			items[7].From != "10000" ||
			items[7].To != "" {
			t.Fatalf("wrong fields: %+v", items)
		}
		data, _ := json.Marshal(result)
		if strings.Contains(string(data), "avatarUrls") ||
			strings.Contains(string(data), "private-id") {
			t.Fatal("forwarded private metadata")
		}
	}
	for _, params := range []string{
		`{"key":"bad"}`,
		`{"key":"TEST-1","start_at":-1}`,
		`{"key":"TEST-1","max":-1}`,
	} {
		_, err := n.jiraRPC(context.Background(), "jira.history", json.RawMessage(params))
		if err == nil {
			t.Errorf("accepted %s", params)
		}
	}
}
func TestJiraHistoryRichTextAndErrors(t *testing.T) {
	text := strings.Repeat("界", 2100)
	n := jiraTestNode(t, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/rest/api/3/issue/TEST-2/changelog" {
			w.WriteHeader(403)
			fmt.Fprint(w, "private token")
			return
		}
		json.NewEncoder(w).
			Encode(map[string]any{"total": 1, "values": []any{map[string]any{
				"id": "1",
				"items": []any{map[string]any{
					"field": "Rich custom field",
					"to":    plainADF(text),
				}},
			}}})
	})
	raw, err := n.jiraRPC(context.Background(), "jira.history", json.RawMessage(`{"key":"TEST-1"}`))
	if err != nil {
		t.Fatal(err)
	}
	item := raw.(jiraHistory).Entries[0].Items[0]
	if item.To != "(text changed)" || len([]rune(item.ToMD)) != 2000 {
		t.Fatalf("bad rich text: %v", item)
	}
	_, err = n.jiraRPC(context.Background(), "jira.history", json.RawMessage(`{"key":"TEST-2"}`))
	if err == nil || strings.Contains(err.Error(), "private") {
		t.Fatalf("unsafe error: %v", err)
	}
}
func TestJiraWorklog(t *testing.T) {
	n := jiraTestNode(t, func(w http.ResponseWriter, r *http.Request) {
		if !strings.HasSuffix(r.URL.Path, "/worklog") {
			t.Fatal(r.URL.Path)
		}
		fmt.Fprint(
			w,
			`{"total":1,"worklogs":[{"author":{"displayName":"Dana"},`+
				`"started":"2026-10-21T10:00:00Z","timeSpent":"2h",`+
				`"comment":{"type":"doc","content":[{"type":"paragraph",`+
				`"content":[{"type":"text","text":"Validated"}]}]}}]}`,
		)
	})
	raw, err := n.jiraRPC(context.Background(), "jira.worklog", json.RawMessage(`{"key":"TEST-1"}`))
	if err != nil {
		t.Fatal(err)
	}
	data, _ := json.Marshal(raw)
	if !strings.Contains(string(data), `"comment":"Validated"`) {
		t.Fatal(string(data))
	}
}

func TestJiraHistoryPageLimits(t *testing.T) {
	for _, tc := range []struct {
		params string
		count  int
	}{
		{`{"key":"TEST-1"}`, 100},
		{`{"key":"TEST-1","max":999}`, 500},
	} {
		t.Run(fmt.Sprint(tc.count), func(t *testing.T) {
			n := jiraTestNode(t, func(w http.ResponseWriter, r *http.Request) {
				start, _ := strconv.Atoi(r.URL.Query().Get("startAt"))
				limit, _ := strconv.Atoi(r.URL.Query().Get("maxResults"))
				if limit > tc.count {
					t.Errorf("requested %d entries", limit)
				}
				values := []map[string]any{}
				for i := start; i < min(600, start+limit); i++ {
					values = append(values, map[string]any{"id": fmt.Sprint(i), "items": []any{}})
				}
				json.NewEncoder(w).Encode(map[string]any{"total": 600, "values": values})
			})
			raw, err := n.jiraRPC(context.Background(), "jira.history", json.RawMessage(tc.params))
			if err != nil {
				t.Fatal(err)
			}
			result := raw.(jiraHistory)
			if len(result.Entries) != tc.count || result.Entries[0].ID != "599" {
				t.Fatalf("wrong window: %d entries", len(result.Entries))
			}
		})
	}
}
func TestJiraHistoryEmptyAndStalledPages(t *testing.T) {
	for _, total := range []int{0, 10} {
		n := jiraTestNode(
			t,
			func(w http.ResponseWriter, r *http.Request) {
				fmt.Fprintf(w, `{"total":%d,"values":[]}`, total)
			},
		)
		raw, err := n.jiraRPC(
			context.Background(),
			"jira.history",
			json.RawMessage(`{"key":"TEST-1"}`),
		)
		if total == 0 {
			if err != nil {
				t.Fatal(err)
			}
			data, _ := json.Marshal(raw)
			if string(data) != `{"total":0,"entries":[]}` {
				t.Fatal(string(data))
			}
		} else if err == nil {
			t.Fatal("accepted stalled pagination")
		}
	}
}

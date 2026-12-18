package node

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"testing"
)

const boardIssueFixture = `{"key":"MP-1","fields":{"summary":"Board item",
	"status":{"id":"3","name":"In Progress","statusCategory":{"key":"indeterminate"}},
	"issuetype":{"name":"Story"},"priority":{"name":"Medium"},
		"parent":{"key":"MP-9","fields":{"summary":"Construction Portal",
		"issuetype":{"name":"Epic"}}},"fixVersions":[{"name":"2026-Q4"}],
		"subtasks":[{"key":"MP-2"},{"key":"MP-3"}],
		"assignee":{"accountId":"acc-me","displayName":"Alex",
		"avatarUrls":{"48x48":"https://avatars/acc-me.png"}},
		"customfield_flag":[{"value":"Impediment"}],"customfield_pts":5}}`

func TestJiraKanbanBoard(t *testing.T) {
	var issueJQL string
	n := jiraTestNode(t, func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/rest/api/3/field":
			fmt.Fprint(
				w,
				`[{"id":"customfield_flag","name":"Flagged"},{"id":"customfield_pts","name":"Story Points"}]`,
			)
		case "/rest/agile/1.0/board/7":
			fmt.Fprint(
				w,
				`{"id":7,"name":"AID Board","type":"kanban","location":{"projectKey":"MP"}}`,
			)
		case "/rest/agile/1.0/board/7/configuration":
			fmt.Fprint(
				w,
				`{"columnConfig":{"columns":[{"name":"Backlog","statuses":[{"id":"1"}]},`+
					`{"name":"In Progress","max":4,"statuses":[{"id":"3"}]}]}}`,
			)
		case "/rest/agile/1.0/board/7/epic":
			fmt.Fprint(
				w,
				`{"isLast":true,"values":[{"key":"MP-9","name":"Construction Portal",`+
					`"color":{"key":"color_13"}}]}`,
			)
		case "/rest/agile/1.0/board/7/issue":
			issueJQL = r.URL.Query().Get("jql")
			fmt.Fprintf(w, `{"total":1,"issues":[%s]}`, boardIssueFixture)
		case "/rest/api/3/myself":
			fmt.Fprint(w, `{"accountId":"acc-me","displayName":"Alex"}`)
		default:
			t.Errorf("unexpected %s", r.URL.Path)
		}
	})
	v, err := n.jiraBoard(context.Background(), json.RawMessage(`{"board":7}`))
	if err != nil {
		t.Fatal(err)
	}
	b := v.(map[string]any)
	list := b["issues"].([]map[string]any)
	if b["type"] != "kanban" || b["project_key"] != "MP" || len(list) != 1 ||
		!strings.Contains(issueJQL, "statusCategory != Done") {
		t.Fatalf("board: %+v jql=%q", b, issueJQL)
	}
	if me := b["me"].(map[string]string); me["id"] != "acc-me" {
		t.Fatalf("me: %+v", me)
	}
	if cols := b["columns"].([]map[string]any); len(cols) != 2 || cols[1]["max"] != 4 {
		t.Fatalf("columns: %+v", cols)
	}
	i := list[0]
	epic := i["epic"].(jiraBoardEpic)
	if epic.Name != "Construction Portal" || epic.Color != "#6554c0" || i["flagged"] != true ||
		i["subtasks"] != 2 ||
		i["assignee_id"] != "acc-me" ||
		i["assignee_avatar"] != "https://avatars/acc-me.png" ||
		*i["points"].(*float64) != 5 {
		t.Fatalf("issue: %+v", i)
	}
	if vs := i["versions"].([]string); len(vs) != 1 || vs[0] != "2026-Q4" {
		t.Fatalf("versions: %+v", vs)
	}
}

func TestJiraScrumBoardSprintOrigin(t *testing.T) {
	n := jiraTestNode(t, func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/rest/api/3/field":
			fmt.Fprint(w, `[]`)
		case "/rest/agile/1.0/board/593":
			fmt.Fprint(w, `{"id":593,"name":"Pink Cadillacs - New Board","type":"scrum"}`)
		case "/rest/agile/1.0/board/12":
			fmt.Fprint(w, `{"id":12,"name":"Elvis Modernization"}`)
		case "/rest/agile/1.0/board/593/sprint":
			fmt.Fprint(
				w,
				`{"values":[{"id":94,"name":"Sprint 94","state":"active","originBoardId":12}]}`,
			)
		case "/rest/agile/1.0/board/593/sprint/94/issue", "/rest/agile/1.0/board/593/backlog":
			fmt.Fprintf(w, `{"total":1,"issues":[%s]}`, boardIssueFixture)
		case "/rest/agile/1.0/board/593/configuration",
			"/rest/agile/1.0/board/593/epic",
			"/rest/api/3/myself":
			fmt.Fprint(w, `{}`)
		default:
			t.Errorf("unexpected %s", r.URL.Path)
		}
	})
	v, err := n.jiraBoard(context.Background(), json.RawMessage(`{"board":593}`))
	if err != nil {
		t.Fatal(err)
	}
	b := v.(map[string]any)
	sprints := b["sprints"].([]map[string]any)
	if len(sprints) != 1 || sprints[0]["origin_board"] != "Elvis Modernization" ||
		len(b["backlog"].([]map[string]any)) != 1 {
		t.Fatalf("board: %+v", b)
	}
	issue := sprints[0]["issues"].([]map[string]any)[0]
	if epic := issue["epic"].(jiraBoardEpic); epic.Name != "Construction Portal" ||
		epic.Color != "" {
		t.Fatalf("epic without board color: %+v", epic)
	}
}

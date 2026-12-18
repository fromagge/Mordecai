package node

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"testing"
)

func TestJiraBoardsSuggestsFromMyTickets(t *testing.T) {
	n := jiraTestNode(t, func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/rest/api/3/search/jql":
			fmt.Fprint(w, `{"issues":[{"key":"MP-1"},{"key":"MP-2"},{"key":"OPS-9"}]}`)
		case "/rest/agile/1.0/board":
			switch r.URL.Query().Get("projectKeyOrId") + "|" + r.URL.Query().Get("name") {
			case "MP|":
				fmt.Fprint(
					w,
					`{"values":[{"id":7,"name":"MP board","type":"kanban","location":{"projectKey":"MP",`+
						`"projectName":"Marketplace"}}]}`,
				)
			case "OPS|":
				fmt.Fprint(
					w,
					`{"values":[{"id":9,"name":"Ops","type":"scrum","location":{"projectKey":"OPS"}}]}`,
				)
			case "|pink":
				fmt.Fprint(
					w,
					`{"values":[{"id":593,"name":"Pink Cadillacs","type":"scrum",`+
						`"location":{"projectKey":"PROJ"}}]}`,
				)
			default:
				t.Errorf("unexpected board query %s", r.URL.RawQuery)
			}
		default:
			http.NotFound(w, r)
		}
	})
	got, err := n.jiraRPC(context.Background(), "jira.boards", nil)
	if err != nil {
		t.Fatal(err)
	}
	b, _ := json.Marshal(got)
	wantBoards := `{"boards":[` +
		`{"id":7,"name":"MP board","type":"kanban","project_key":"MP","project_name":"Marketplace"},` +
		`{"id":9,"name":"Ops","type":"scrum","project_key":"OPS"}],` +
		`"projects":["MP","OPS"],"suggested":true}`
	if string(b) != wantBoards {
		t.Fatalf("suggested %s", b)
	}
	got, err = n.jiraRPC(context.Background(), "jira.boards", json.RawMessage(`{"name":"pink"}`))
	if b, _ = json.Marshal(got); err != nil ||
		string(
			b,
		) != `{"boards":[{"id":593,"name":"Pink Cadillacs","type":"scrum","project_key":"PROJ"}]}` {
		t.Fatalf("by name %s %v", b, err)
	}
	if _, err = n.jiraRPC(
		context.Background(),
		"jira.boards",
		json.RawMessage(`{"project":"bad key!"}`),
	); err == nil {
		t.Fatal("accepted a bad project key")
	}
}

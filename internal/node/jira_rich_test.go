package node

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"testing"

	"github.com/example/switchboard/internal/proto"
)

func TestADFMarkdownRichDocument(t *testing.T) {
	raw := json.RawMessage(`{"type":"doc","version":1,"content":[
 {"type":"heading","attrs":{"level":2},"content":[{"type":"text","text":"Release checklist"}]},
 {"type":"paragraph","content":[{"type":"text","text":"Review","marks":[{"type":"strong"}]},
 {"type":"text","text":" carefully","marks":[{"type":"em"}]},{"type":"text","text":" old",
 "marks":[{"type":"strike"}]},{"type":"hardBreak"},{"type":"text","text":"client()",
 "marks":[{"type":"code"}]},{"type":"mention","attrs":{"text":"Jane Doe"}},{"type":"emoji",
 "attrs":{"text":"✅"}},{"type":"text","text":"docs","marks":[{"type":"link",
 "attrs":{"href":"https://example.com"}}]}]},
 {"type":"bulletList","content":[{"type":"listItem","content":[{"type":"paragraph",
 "content":[{"type":"text","text":"Deploy"}]},{"type":"orderedList","attrs":{"order":3},
 "content":[{"type":"listItem","content":[{"type":"paragraph","content":[{"type":"text",
 "text":"Verify"}]}]}]}]}]},
 {"type":"codeBlock","attrs":{"language":"go"},"content":[{"type":"text","text":"run()"}]},
 {"type":"panel","attrs":{"panelType":"warning"},"content":[{"type":"paragraph",
 "content":[{"type":"text","text":"Stage first"}]}]},
 {"type":"blockquote","content":[{"type":"paragraph","content":[{"type":"text",
 "text":"A quote"}]}]},
 {"type":"rule"},
 {"type":"table","content":[{"type":"tableRow","content":[{"type":"tableHeader",
 "content":[{"type":"paragraph","content":[{"type":"text","text":"Name"}]}]},{"type":"tableHeader",
 "content":[{"type":"paragraph","content":[{"type":"text","text":"Result"}]}]}]},{"type":"tableRow",
 "content":[{"type":"tableCell","content":[{"type":"paragraph","content":[{"type":"text",
 "text":"CI"}]}]},{"type":"tableCell","content":[{"type":"paragraph","content":[{"type":"status",
 "attrs":{"text":"PASS"}}]}]}]}]},
 {"type":"mediaSingle","content":[{"type":"media","attrs":{"alt":"diagram.png"}}]},
 {"type":"paragraph","content":[{"type":"date","attrs":{"timestamp":"0"}},{"type":"inlineCard",
 "attrs":{"url":"https://example.com/card"}}]},
 {"type":"blockCard","attrs":{"url":"https://example.com/block"}},
 {"type":"futureNode","content":[{"type":"text","text":"Preserved"}]}
 ]}`)
	got := adfMarkdown(raw)
	for _, want := range []string{
		"## Release checklist", "**Review**", " *carefully*", " ~~old~~", "`client()`", "@Jane Doe",
		"✅", "[docs](https://example.com)", "- Deploy\n  \n  3. Verify", "```go\nrun()\n```",
		"> ⚠️ Stage first", "> A quote", "---", "| Name | Result |", "| --- | --- |",
		"| CI | [PASS] |", "📎 diagram.png", "1970-01-01",
		"[https://example.com/card](https://example.com/card)", "Preserved",
	} {
		if !strings.Contains(got, want) {
			t.Errorf("missing %q in:\n%s", want, got)
		}
	}
	for _, raw := range []string{"null", "{bad"} {
		if got := adfMarkdown(json.RawMessage(raw)); got != "" {
			t.Errorf("invalid: %q", got)
		}
	}
}

func TestMarkdownCommentADF(t *testing.T) {
	input := "Hello **team**, review `retry()` and [the design](https://example.com)." +
		"\n\n- Verify schema\n- Deploy safely\n\n```go\nrun()\n```"
	data, err := json.Marshal(markdownADF(input))
	if err != nil {
		t.Fatal(err)
	}
	var doc adfNode
	if err := json.Unmarshal(data, &doc); err != nil {
		t.Fatal(err)
	}
	if doc.Type != "doc" || doc.Content[2].Type != "bulletList" ||
		len(doc.Content[2].Content) != 2 ||
		doc.Content[4].Type != "codeBlock" {
		t.Fatalf("bad structure: %s", data)
	}
	for _, want := range []string{
		`"type":"strong"`, `"type":"code"`, `"type":"link"`, `"language":"go"`,
	} {
		if !strings.Contains(string(data), want) {
			t.Errorf("missing %s: %s", want, data)
		}
	}
	markdown := adfMarkdown(data)
	for _, want := range []string{
		"**team**", "`retry()`", "[the design](https://example.com)", "- Verify schema",
		"```go\nrun()\n```",
	} {
		if !strings.Contains(markdown, want) {
			t.Errorf("round trip missing %s: %s", want, markdown)
		}
	}
}

func TestJiraRichFieldsAndBoardTransition(t *testing.T) {
	fieldsCalls, transitions := 0, 0
	fixture := `{"key":"TEST-1","fields":{"summary":"Ready to ship","status":{"name":"In Progress",
 "statusCategory":{"key":"indeterminate"}},"issuetype":{"name":"Story"},"created":"2026-10-01",
 "duedate":"2026-10-30","labels":["release"],"reporter":{"displayName":"Dana"},
 "components":[{"name":"API"}],"fixVersions":[{"name":"v2"}],"customfield_1":[{"name":"Old",
 "state":"closed"},{"name":"Sprint 24","state":"active"},{"name":"Future","state":"future"}],
 "customfield_2":5,"parent":{"key":"TEST-9","fields":{"summary":"Epic",
 "issuetype":{"name":"Epic"}}},"subtasks":[{"key":"TEST-2","fields":{"summary":"Tests",
 "status":{"name":"Done","statusCategory":{"key":"done"}},"priority":{"name":"Low"},
 "assignee":{"displayName":"Me"}}}],"issuelinks":[{"type":{"name":"Blocks","inward":"is blocked by",
 "outward":"blocks"},"inwardIssue":{"key":"TEST-3","fields":{"summary":"Design",
 "issuetype":{"name":"Task"}}}}],"attachment":[{"filename":"design.pdf","size":2048,
 "created":"2026-10-02","author":{"displayName":"Dana"},"mimeType":"application/pdf",
 "content":"https://private/secret"}]}}`
	n := jiraTestNode(t, func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/rest/api/3/field":
			fieldsCalls++
			fmt.Fprint(
				w,
				`[{"id":"customfield_1","name":"Sprint"},{"id":"customfield_2","name":"Story point estimate"}]`,
			)
		case "/rest/api/3/search/jql":
			if !strings.Contains(r.URL.Query().Get("fields"), "customfield_1") {
				t.Error("sprint not requested")
			}
			fmt.Fprintf(w, `{"issues":[%s]}`, fixture)
		case "/rest/api/3/issue/TEST-1":
			if !strings.Contains(r.URL.Query().Get("fields"), "customfield_2") {
				t.Error("points not requested")
			}
			fmt.Fprint(w, fixture)
		case "/rest/api/3/issue/TEST-1/comment":
			fmt.Fprint(w, `{"comments":[]}`)
		case "/rest/api/3/issue/TEST-1/transitions":
			if r.Method == "POST" {
				transitions++
				var payload struct{ Transition struct{ ID string } }
				json.NewDecoder(r.Body).Decode(&payload)
				if payload.Transition.ID != "31" {
					t.Fatal("wrong transition")
				}
				w.WriteHeader(204)
			} else {
				fmt.Fprint(w, `{"transitions":[{"id":"31","name":"Complete work","to":{"name":"Done"}}]}`)
			}
		default:
			t.Errorf("unexpected %s", r.URL.Path)
		}
	})
	for _, method := range []string{"jira.search", "jira.issue", "jira.issue"} {
		result, err := n.rpc(
			context.Background(),
			method,
			proto.Raw(map[string]any{"key": "TEST-1", "fields_preset": "board"}),
		)
		if err != nil {
			t.Fatal(err)
		}
		data, _ := json.Marshal(result)
		for _, want := range []string{
			`"sprint":"Sprint 24"`, `"created":"2026-10-01"`, `"labels":["release"]`,
			`"parent_key":"TEST-9"`,
		} {
			if !strings.Contains(string(data), want) {
				t.Errorf("%s missing %s: %s", method, want, data)
			}
		}
		if method == "jira.issue" {
			for _, want := range []string{
				`"reporter":"Dana"`, `"story_points":5`, `"fix_versions":["v2"]`,
				`"label":"is blocked by"`, `"mime":"application/pdf"`, `"description_md"`,
			} {
				if !strings.Contains(string(data), want) {
					t.Errorf("missing %s: %s", want, data)
				}
			}
			if strings.Contains(string(data), "secret") {
				t.Error("attachment URL exposed")
			}
		}
	}
	if fieldsCalls != 1 {
		t.Fatalf("discovery called %d times", fieldsCalls)
	}
	result, err := n.rpc(
		context.Background(),
		"jira.transitions",
		proto.Raw(map[string]string{"key": "TEST-1"}),
	)
	if err != nil {
		t.Fatal(err)
	}
	data, _ := json.Marshal(result)
	var available struct{ Transitions []jiraTransition }
	json.Unmarshal(data, &available)
	for _, transition := range available.Transitions {
		if transition.To.Name == "Done" {
			args := proto.Raw(map[string]string{"key": "TEST-1", "id": transition.ID})
			if _, err := n.rpc(context.Background(), "jira.transition", args); err != nil {
				t.Fatal(err)
			}
		}
	}
	if transitions != 1 {
		t.Fatal("board transition was not applied")
	}
}

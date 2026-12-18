package node

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/example/switchboard/internal/proto"
)

const jiraFixture = `{"key":"TEST-1","fields":{"summary":"Fix it",` +
	`"status":{"name":"Open","statusCategory":{"key":"new"}},` +
	`"priority":{"name":"High"},"issuetype":{"name":"Bug"},"updated":"today",` +
	`"assignee":{"displayName":"Me"},` +
	`"description":{"type":"doc","content":[{"type":"paragraph","content":[` +
	`{"type":"text","text":"Description"}]}]}}}`

func jiraTestNode(t *testing.T, handler http.HandlerFunc) *Node {
	t.Helper()
	server := httptest.NewServer(handler)
	t.Cleanup(server.Close)
	token := filepath.Join(t.TempDir(), "credential")
	if err := os.WriteFile(token, []byte("test-credential\n"), 0600); err != nil {
		t.Fatal(err)
	}
	return New(
		Config{
			Jira: &JiraConfig{
				BaseURL:    server.URL,
				Email:      "me@example.com",
				TokenFile:  token,
				DefaultJQL: "configured query",
			},
		},
	)
}

func TestJiraRPC(t *testing.T) {
	calls := []string{}
	n := jiraTestNode(t, func(w http.ResponseWriter, r *http.Request) {
		calls = append(calls, r.Method+" "+r.URL.Path)
		user, password, ok := r.BasicAuth()
		if !ok || user != "me@example.com" || password != "test-credential" {
			t.Error("wrong authentication")
		}
		switch r.URL.Path {
		case "/rest/api/3/field":
			fmt.Fprint(w, `[]`)
		case "/rest/api/3/search/jql":
			if r.URL.Query().Get("jql") != "configured query" ||
				r.URL.Query().Get("maxResults") != "50" ||
				r.URL.Query().Get("fields") == "" {
				t.Error("wrong search params")
			}
			fmt.Fprintf(w, `{"issues":[%s]}`, jiraFixture)
		case "/rest/api/3/issue/TEST-1":
			fmt.Fprint(w, jiraFixture)
		case "/rest/api/3/issue/TEST-1/comment":
			if r.Method == "POST" {
				var body struct {
					Body json.RawMessage `json:"body"`
				}
				if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
					t.Error(err)
				}
				if adfText(body.Body) != "hello\nworld" {
					t.Errorf("body: %s", body.Body)
				}
				fmt.Fprint(
					w,
					`{"id":"11","body":{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text",`+
						`"text":"hello"}]}]}}`,
				)
			} else {
				if r.URL.Query().Get("maxResults") != "10" || r.URL.Query().Get("orderBy") != "-created" {
					t.Error("not requesting last ten comments")
				}
				fmt.Fprint(
					w,
					`{"comments":[{"id":"10","author":{"displayName":"Me"},"body":{"type":"doc",`+
						`"content":[{"type":"paragraph","content":[{"type":"text","text":"Latest"}]}]}}]}`,
				)
			}
		case "/rest/api/3/issue/TEST-1/transitions":
			if r.Method == "POST" {
				var body struct {
					Transition struct {
						ID string `json:"id"`
					} `json:"transition"`
				}
				if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
					t.Error(err)
				}
				if body.Transition.ID != "31" {
					t.Error("wrong transition")
				}
				w.WriteHeader(204)
			} else {
				fmt.Fprint(w, `{"transitions":[{"id":"31","name":"Done","to":{"name":"Done"}}]}`)
			}
		default:
			t.Errorf("unexpected path %s", r.URL.Path)
			w.WriteHeader(404)
		}
	})
	for _, tc := range []struct {
		method string
		params any
		want   string
	}{
		{"jira.search", map[string]any{}, `"status_category":"new"`},
		{"jira.issue", map[string]string{"key": "TEST-1"}, `"description":"Description"`},
		{"jira.comment", map[string]string{"key": "TEST-1", "body": "hello\nworld"}, `"body":"hello"`},
		{"jira.transitions", map[string]string{"key": "TEST-1"}, `"id":"31"`},
		{"jira.transition", map[string]string{"key": "TEST-1", "id": "31"}, `null`},
	} {
		result, err := n.rpc(context.Background(), tc.method, proto.Raw(tc.params))
		if err != nil {
			t.Fatalf("%s: %v", tc.method, err)
		}
		data, _ := json.Marshal(result)
		if !strings.Contains(string(data), tc.want) {
			t.Errorf("%s: %s", tc.method, data)
		}
		if strings.Contains(string(data), "test-credential") {
			t.Fatal("credential exposed")
		}
	}
	if len(calls) != 7 {
		t.Fatalf("calls: %v", calls)
	}
}

func TestJiraFallbackAndErrors(t *testing.T) {
	for _, status := range []int{404, 410, 401, 429, 500} {
		t.Run(fmt.Sprint(status), func(t *testing.T) {
			count := 0
			n := jiraTestNode(t, func(w http.ResponseWriter, r *http.Request) {
				if r.URL.Path == "/rest/api/3/field" {
					fmt.Fprint(w, `[]`)
					return
				}
				count++
				if r.URL.Path == "/rest/api/3/search" {
					fmt.Fprint(w, `{"issues":[]}`)
					return
				}
				if r.URL.Query().Get("jql") != "override" ||
					r.URL.Query().Get("maxResults") != "3" {
					t.Error("overrides lost")
				}
				w.WriteHeader(status)
				fmt.Fprint(w, "test-credential")
			})
			_, err := n.rpc(
				context.Background(),
				"jira.search",
				proto.Raw(map[string]any{"jql": "override", "max": 3}),
			)
			if status == 404 || status == 410 {
				if err != nil || count != 2 {
					t.Fatalf("fallback: %v (%d)", err, count)
				}
			} else if err == nil || strings.Contains(err.Error(), "test-credential") || count != 1 {
				t.Fatalf("error: %v (%d)", err, count)
			}
		})
	}
	n := jiraTestNode(
		t,
		func(w http.ResponseWriter, r *http.Request) { t.Error("unexpected HTTP request") },
	)
	for _, tc := range []struct {
		method string
		params string
	}{
		{"jira.search", `{"max":101}`}, {"jira.search", `{"max":-1}`}, {"jira.search", `{"max":"bad"}`},
		{"jira.issue", `{"key":"../x"}`},
		{"jira.comment", `{"key":"TEST-1","body":" "}`},
		{"jira.transition", `{"key":"TEST-1","id":"x"}`},
		{"jira.unknown", `{}`},
	} {
		if _, err := n.rpc(context.Background(), tc.method, json.RawMessage(tc.params)); err == nil {
			t.Errorf("accepted %s %s", tc.method, tc.params)
		}
	}
	if _, err := New(Config{}).rpc(context.Background(), "jira.search", nil); err == nil {
		t.Fatal("unconfigured Jira")
	}
}

func TestJiraCredentialValidation(t *testing.T) {
	n := jiraTestNode(
		t,
		func(w http.ResponseWriter, r *http.Request) { t.Error("unexpected HTTP request") },
	)
	c := n.Config.Jira
	if err := c.validate(); err != nil {
		t.Fatal(err)
	}
	for _, mode := range []os.FileMode{0644, 0400, 0660} {
		if err := os.Chmod(c.TokenFile, mode); err != nil {
			t.Fatal(err)
		}
		if err := c.validate(); err == nil {
			t.Errorf("accepted mode %o", mode)
		}
		if _, err := n.rpc(context.Background(), "jira.search", nil); err == nil {
			t.Errorf("used mode %o", mode)
		}
	}
	os.Chmod(c.TokenFile, 0600)
	os.WriteFile(c.TokenFile, nil, 0600)
	if err := c.validate(); err == nil {
		t.Fatal("empty credential accepted")
	}
	c.BaseURL = "https://user:password@example.com"
	if err := c.validate(); err == nil {
		t.Fatal("URL credentials accepted")
	}
}

func TestJiraRedirectAndCancellation(t *testing.T) {
	target := httptest.NewServer(
		http.HandlerFunc(
			func(w http.ResponseWriter, r *http.Request) { t.Error("redirect followed") },
		),
	)
	defer target.Close()
	n := jiraTestNode(
		t,
		func(w http.ResponseWriter, r *http.Request) { http.Redirect(w, r, target.URL, 302) },
	)
	if _, err := n.rpc(context.Background(), "jira.search", nil); err == nil {
		t.Fatal("redirect accepted")
	}
	ctx, cancel := context.WithTimeout(context.Background(), time.Nanosecond)
	defer cancel()
	if _, err := n.rpc(ctx, "jira.search", nil); err == nil {
		t.Fatal("cancellation ignored")
	}
}

func TestADFRendering(t *testing.T) {
	text := "first\n\nthird & <literal>"
	data, _ := json.Marshal(plainADF(text))
	if got := adfText(data); got != text {
		t.Fatalf("%q", got)
	}
	if got := adfText(json.RawMessage(`null`)); got != "" {
		t.Fatal(got)
	}
	if got := adfText(
		json.RawMessage(
			`{"type":"doc","content":[{"type":"heading","content":[{"type":"text","text":"Title"}]},` +
				`{"type":"bulletList","content":[{"type":"listItem","content":[{"type":"paragraph",` +
				`"content":[{"type":"text","text":"One"},{"type":"hardBreak"},{"type":"mention",` +
				`"attrs":{"text":"@Me"}}]}]}]}]}`,
		),
	); got != "Title\n- One\n@Me" {
		t.Fatal(got)
	}
}

func TestJiraConfigLoading(t *testing.T) {
	root := t.TempDir()
	t.Setenv("HOME", root)
	if err := os.WriteFile(filepath.Join(root, "credential"), []byte("local-only"), 0600); err != nil {
		t.Fatal(err)
	}
	config := filepath.Join(root, "node.toml")
	data := `hub_url = "ws://localhost/node"
node_id = "node"
token = "node-auth"
[jira]
base_url = "https://example.atlassian.net"
email = "me@example.com"
token_file = "~/credential"
default_jql = "project = TEST"
`
	if err := os.WriteFile(config, []byte(data), 0600); err != nil {
		t.Fatal(err)
	}
	c, err := LoadConfig(config)
	if err != nil {
		t.Fatal(err)
	}
	if c.Jira == nil || c.Jira.DefaultJQL != "project = TEST" {
		t.Fatalf("config not decoded: %+v", c)
	}
	os.Chmod(filepath.Join(root, "credential"), 0644)
	if _, err := LoadConfig(config); err == nil {
		t.Fatal("startup accepted unsafe credential mode")
	}
}

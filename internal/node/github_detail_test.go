package node

import (
	"context"
	"encoding/json"
	"os"
	"strings"
	"testing"
)

func TestPRDetailFixture(t *testing.T) {
	raw, err := os.ReadFile("testdata/pr_detail.json")
	if err != nil {
		t.Fatal(err)
	}
	p, err := parsePRDetail(raw)
	if err != nil {
		t.Fatal(err)
	}
	if !p.ReadyToMerge || !p.ViewerDidApprove || !p.ViewerCanMerge || p.Body != "**Description**" ||
		p.CommitCount != 1 ||
		len(p.MergeMethods) != 2 ||
		len(p.ChecksList) != 2 ||
		p.ChecksList[0].Duration != 60 ||
		!p.Threads[0].Resolved ||
		len(p.Reviews) != 1 ||
		len(p.Timeline) != 1 {
		t.Fatalf("bad details: %+v", p)
	}
	var fixture map[string]any
	json.Unmarshal(raw, &fixture)
	resource := fixture["data"].(map[string]any)["resource"].(map[string]any)
	resource["isDraft"] = true
	resource["reviewDecision"] = "REVIEW_REQUIRED"
	resource["mergeable"] = "CONFLICTING"
	resource["mergeStateStatus"] = "BLOCKED"
	threads := resource["reviewThreads"].(map[string]any)["nodes"].([]any)
	threads[0].(map[string]any)["isResolved"] = false
	raw, _ = json.Marshal(fixture)
	p, err = parsePRDetail(raw)
	if err != nil {
		t.Fatal(err)
	}
	blockers := strings.Join(p.Blockers, ";")
	for _, want := range []string{
		"Draft", "approval", "Merge conflicts", "1 unresolved conversations", "BLOCKED",
	} {
		if !strings.Contains(blockers, want) {
			t.Errorf("missing %q in %s", want, blockers)
		}
	}
	if p.ReadyToMerge {
		t.Fatal("blocked PR is ready")
	}
	if _, err := parsePRDetail([]byte(`{"data":{"resource":null}}`)); err == nil {
		t.Fatal("accepted missing PR")
	}
	if _, err := parsePRDetail([]byte(`{"errors":[{"message":"denied"}]}`)); err == nil {
		t.Fatal("accepted GraphQL errors")
	}
}
func TestPRActionValidation(t *testing.T) {
	url := "https://github.com/acme/app/pull/42"
	for _, p := range []prAction{
		{URL: url, Action: "approve"},
		{URL: url, Action: "comment", Body: "hello"},
		{URL: url, Action: "request_changes", Body: "fix"},
		{URL: url, Action: "merge", Method: "squash"},
		{URL: url, Action: "resolve_thread", ThreadID: "THREAD_1"},
		{URL: url, Action: "unresolve_thread", ThreadID: "THREAD_1"},
	} {
		if err := p.validate(); err != nil {
			t.Errorf("%+v: %v", p, err)
		}
	}
	for _, p := range []prAction{
		{URL: url, Action: "delete"},
		{URL: url, Action: "merge", Method: "force"},
		{URL: url, Action: "merge"},
		{URL: url, Action: "comment", Body: " "},
		{URL: url, Action: "approve", Body: strings.Repeat("x", 65537)},
		{URL: url, Action: "resolve_thread"},
		{URL: url, Action: "approve", Method: "merge"},
		{URL: url, Action: "approve", ThreadID: "other"},
	} {
		if p.validate() == nil {
			t.Errorf("accepted %+v", p)
		}
	}
	for _, bad := range []string{
		"http://github.com/acme/app/pull/42",
		"https://github.com.evil/acme/app/pull/42",
		"https://github.com/acme/app/issues/42",
		"https://github.com/acme/app/pull/42?x=1",
		"https://github.com/acme/app/pull/42/",
		"https://github.com/acme/app/pull/0",
		"https://github.com/acme/app/pull/42#comment",
	} {
		if (prAction{URL: bad, Action: "approve"}).validate() == nil {
			t.Errorf("accepted URL %s", bad)
		}
	}
}

func TestPRActionsUseGraphQLAndRefresh(t *testing.T) {
	dir := t.TempDir()
	fixture, err := os.ReadFile("testdata/pr_detail.json")
	if err != nil {
		t.Fatal(err)
	}
	ghScript := "#!/bin/sh\nprintf '%s\\n' \"$@\" >> \"$PR_TEST_LOG\"\n" +
		"case \"$*\" in *mutation*) printf '{\"data\":{}}';; *) cat \"$PR_TEST_FIXTURE\";; esac\n"
	for name, content := range map[string]string{"fixture.json": string(fixture), "gh": ghScript} {
		if err := os.WriteFile(dir+"/"+name, []byte(content), 0700); err != nil {
			t.Fatal(err)
		}
	}
	t.Setenv("PATH", dir+":"+os.Getenv("PATH"))
	t.Setenv("PR_TEST_LOG", dir+"/calls")
	t.Setenv("PR_TEST_FIXTURE", dir+"/fixture.json")
	url := "https://github.com/acme/app/pull/42"
	for _, tc := range []struct {
		action   prAction
		mutation string
	}{
		{prAction{URL: url, Action: "approve"}, "addPullRequestReview"},
		{prAction{URL: url, Action: "request_changes", Body: "Please fix"}, "event:REQUEST_CHANGES"},
		{prAction{URL: url, Action: "comment", Body: "$(touch should-not-execute)"}, "addComment"},
		{
			prAction{URL: url, Action: "merge", Method: "squash"},
			"expectedHeadOid:$head,mergeMethod:SQUASH",
		},
		{prAction{URL: url, Action: "resolve_thread", ThreadID: "THREAD_1"}, "resolveReviewThread"},
		{prAction{URL: url, Action: "unresolve_thread", ThreadID: "THREAD_1"}, "unresolveReviewThread"},
	} {
		os.Remove(dir + "/calls")
		raw, _ := json.Marshal(tc.action)
		result, err := runPRAction(context.Background(), raw)
		if err != nil {
			t.Fatal(err)
		}
		if result.(*prDetail).Number != 42 {
			t.Fatal("missing fresh detail")
		}
		log, _ := os.ReadFile(dir + "/calls")
		if !strings.Contains(string(log), tc.mutation) ||
			strings.Count(string(log), "query($u: URI!)") != 2 {
			t.Fatalf("bad calls: %s", log)
		}
	}
	for _, params := range []string{
		`{"url":"` + url + `","action":"approve","unknown":true}`,
		`{"url":"` + url + `","action":"resolve_thread","thread_id":"FOREIGN_THREAD"}`,
		`{"url":"` + url + `","action":"merge","method":"rebase"}`,
	} {
		os.Remove(dir + "/calls")
		if _, err := runPRAction(context.Background(), json.RawMessage(params)); err == nil {
			t.Fatalf("accepted %s", params)
		}
		log, _ := os.ReadFile(dir + "/calls")
		if strings.Contains(string(log), "mutation(") {
			t.Fatalf("invalid action mutated GitHub: %s", log)
		}
	}
}

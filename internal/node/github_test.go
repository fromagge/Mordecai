package node

import (
	"context"
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

func TestPRFlatReadyToMerge(t *testing.T) {
	raw := `{"number":3154,"title":"Venue sort",
	"url":"https://github.com/Delta-Co/delta-elvis-web-app/pull/3154",
	"isDraft":false,"state":"OPEN",
	"repository":{"nameWithOwner":"Delta-Co/delta-elvis-web-app"},
	"author":{"login":"gguardado-gamma","name":"Gera"},
	"reviewDecision":"APPROVED","mergeable":"MERGEABLE","mergeStateStatus":"CLEAN",
	"commits":{"nodes":[{"commit":{"statusCheckRollup":{"state":"SUCCESS"}}}]},
	"latestReviews":{"nodes":[
	{"state":"APPROVED","author":{"login":"amorgan-gamma"}},
	{"state":"COMMENTED","author":{"login":"x"}}]},
	"reviewRequests":{"nodes":[{"requestedReviewer":{"name":"elvis-devs"}}]}}`
	var r rawPR
	if err := json.Unmarshal([]byte(raw), &r); err != nil {
		t.Fatal(err)
	}
	p := r.flat()
	if !p.ReadyToMerge || p.Checks != "SUCCESS" || len(p.Approvals) != 1 ||
		p.Requested[0] != "@elvis-devs" ||
		p.AuthorName != "Gera" {
		t.Fatalf("flat = %+v", p)
	}
	r.Commits.Nodes[0].Commit.StatusCheckRollup.State = "FAILURE"
	if r.flat().ReadyToMerge {
		t.Fatal("failing checks counted as ready")
	}
	r.Commits.Nodes[0].Commit.StatusCheckRollup.State = "SUCCESS"
	r.IsDraft = true
	if r.flat().ReadyToMerge {
		t.Fatal("draft counted as ready")
	}
}

func TestGitHubRemoteSlug(t *testing.T) {
	for in, want := range map[string]string{
		"git@github.com:acmefashions/sample-tracker-svc.git":  "acmefashions/sample-tracker-svc",
		"https://github.com/Delta-Co/delta-elvis-web-app.git": "Delta-Co/delta-elvis-web-app",
		"https://github.com/acmefashions/store-portal-ui":     "acmefashions/store-portal-ui",
	} {
		m := ghRemote.FindStringSubmatch(in)
		if m == nil || m[1] != want {
			t.Fatalf("%s -> %v", in, m)
		}
	}
}

func TestGitHubRPCScopesSortingAndErrors(t *testing.T) {
	dir := t.TempDir()
	bin := filepath.Join(dir, "gh")
	script := `#!/bin/sh
printf '%s\n' "$@" > "$GH_TEST_ARGS"
cat "$GH_TEST_RESPONSE"
`
	if err := os.WriteFile(bin, []byte(script), 0700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", dir+":"+os.Getenv("PATH"))
	args := filepath.Join(dir, "args")
	fixture := filepath.Join(dir, "response")
	t.Setenv("GH_TEST_ARGS", args)
	t.Setenv("GH_TEST_RESPONSE", fixture)
	n := New(Config{AllowedRoots: []string{dir}})
	write := func(s string) {
		t.Helper()
		if err := os.WriteFile(fixture, []byte(s), 0600); err != nil {
			t.Fatal(err)
		}
	}
	write(
		`{"data":{"search":{"nodes":[
		{"number":1,"updatedAt":"2026-01-01"},
		{"number":0},
		{"number":2,"updatedAt":"2026-02-01"}]}}}`,
	)
	for scope, query := range map[string]string{
		"mine":   "author:@me",
		"review": "review-requested:@me",
	} {
		out, err := n.githubRPC(
			context.Background(),
			"github.prs",
			json.RawMessage(`{"scope":"`+scope+`"}`),
		)
		if err != nil {
			t.Fatal(err)
		}
		prs := out.(map[string]any)["prs"].([]PR)
		if len(prs) != 2 || prs[0].Number != 2 {
			t.Fatalf("sorted prs=%+v", prs)
		}
		got, _ := os.ReadFile(args)
		if !strings.Contains(string(got), query) {
			t.Fatalf("query=%s", got)
		}
	}
	out, err := n.githubRPC(
		context.Background(),
		"github.prs",
		json.RawMessage(`{"scope":"team","roots":[]}`),
	)
	if err != nil || len(out.(map[string]any)["prs"].([]PR)) != 0 {
		t.Fatalf("empty team=%v %v", out, err)
	}
	for _, tc := range []struct{ method, params string }{
		{"github.prs", `{"scope":"invalid"}`},
		{"github.pr", `{"url":"https://example.com/pull/1"}`},
		{"unknown", `{}`},
		{"github.prs", `{`},
		{"github.prs_created", `{"since":"last week"}`},
	} {
		params := json.RawMessage(tc.params)
		if _, err := n.githubRPC(context.Background(), tc.method, params); err == nil {
			t.Fatalf("accepted %s %s", tc.method, tc.params)
		}
	}
	write(`{"data":{"resource":null}}`)
	if _, err := n.githubRPC(
		context.Background(),
		"github.pr",
		json.RawMessage(`{"url":"https://github.com/o/r/pull/1"}`),
	); err == nil {
		t.Fatal("missing PR accepted")
	}
	write(`{"data":{"resource":{"number":7,"title":"found"}}}`)
	out, err = n.githubRPC(
		context.Background(),
		"github.pr",
		json.RawMessage(`{"url":"https://github.com/o/r/pull/7"}`),
	)
	if err != nil || out.(PR).Number != 7 {
		t.Fatalf("lookup=%v %v", out, err)
	}
	write(
		`{"data":{"search":{"pageInfo":{"hasNextPage":false},"nodes":[
		{"url":"https://github.com/o/r/pull/3","createdAt":"2026-11-10T01:02:03Z"},
		{}]}}}`,
	)
	out, err = n.githubRPC(
		context.Background(),
		"github.prs_created",
		json.RawMessage(`{"since":"2026-11-01"}`),
	)
	created, _ := out.(map[string]any)["prs"].([]createdPR)
	if err != nil || len(created) != 1 || created[0].URL != "https://github.com/o/r/pull/3" {
		t.Fatalf("created=%v %v", out, err)
	}
	if got, _ := os.ReadFile(args); !strings.Contains(string(got), "created:>=2026-11-01") ||
		strings.Contains(string(got), "is:open") {
		t.Fatalf("created query=%s", got)
	}
	failing := []byte("#!/bin/sh\necho 'Resource unavailable' >&2\nexit 1\n")
	if err := os.WriteFile(bin, failing, 0700); err != nil {
		t.Fatal(err)
	}
	if _, err := n.githubRPC(
		context.Background(),
		"github.pr",
		json.RawMessage(`{"url":"https://github.com/o/r/pull/7"}`),
	); err == nil ||
		!strings.Contains(err.Error(), "Resource unavailable") {
		t.Fatalf("CLI failure=%v", err)
	}
}

func TestRepoSlugsDeduplicatesGitHubRemotes(t *testing.T) {
	root := t.TempDir()
	for name, remote := range map[string]string{
		"a": "git@github.com:Acme/app.git", "b": "https://github.com/acme/app.git",
		"c": "https://github.com/Acme/other.git", "d": "https://gitlab.com/acme/private.git",
	} {
		dir := filepath.Join(root, name)
		for _, args := range [][]string{
			{"init", "-q", dir},
			{"-C", dir, "remote", "add", "origin", remote},
		} {
			if out, err := exec.Command("git", args...).CombinedOutput(); err != nil {
				t.Fatalf("git: %s %v", out, err)
			}
		}
	}
	n := New(Config{AllowedRoots: []string{root}})
	got := n.repoSlugs([]string{root})
	if len(got) != 2 || !strings.EqualFold(got[0], "acme/app") || got[1] != "Acme/other" {
		t.Fatalf("slugs=%v", got)
	}
	if got := n.repoSlugs([]string{t.TempDir()}); len(got) != 0 {
		t.Fatalf("outside roots=%v", got)
	}
}

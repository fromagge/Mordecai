package node

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"regexp"
	"strings"
	"time"
)

var prURL = regexp.MustCompile(
	`^https://github\.com/[A-Za-z0-9-]+/[A-Za-z0-9_.-]+/pull/[1-9][0-9]*$`,
)

const detailFields = `id body headRefOid viewerLatestReview { state }
 repository { viewerPermission mergeCommitAllowed squashMergeAllowed rebaseMergeAllowed }
 baseRef { branchProtectionRule { requiredApprovingReviewCount requiresConversationResolution } }
 commitDetails: commits(last: 100) { totalCount nodes { commit {
   oid messageHeadline url committedDate author { name avatarUrl(size: 40) user { login } }
   statusCheckRollup { state }
 } } }
 checkDetails: commits(last: 1) { nodes { commit { statusCheckRollup {
   contexts(first: 100) { totalCount nodes {
 ... on CheckRun {
   name status conclusion detailsUrl startedAt completedAt
   checkSuite { app { name } workflowRun { event workflow { name } } }
 }
 ... on StatusContext { context state targetUrl }
 } } } } } }
 files(first: 100) { totalCount nodes { path additions deletions changeType } }
 assignees(first: 10) { nodes { login } }
 reviews(last: 100) { nodes {
   author { login __typename avatarUrl(size: 80) } state body submittedAt url
 } }
 issueComments: comments(last: 100) { nodes {
   author { login __typename avatarUrl(size: 80) } body createdAt url
 } }
 reviewThreads(first: 100) { totalCount nodes {
   id isResolved isOutdated viewerCanResolve viewerCanUnresolve path line
   comments(first: 50) { totalCount nodes {
     author { login __typename avatarUrl(size: 80) } body createdAt url
   } }
 } }`

type prComment struct {
	Author struct {
		Login  string `json:"login"`
		Type   string `json:"__typename,omitempty"` // "Bot" for apps such as codacy-production
		Avatar string `json:"avatarUrl,omitempty"`
	} `json:"author"`
	Body      string `json:"body"`
	Created   string `json:"createdAt"`
	Submitted string `json:"submittedAt"`
	State     string `json:"state"`
	URL       string `json:"url"`
}
type prThread struct {
	ID           string `json:"id"`
	Resolved     bool   `json:"isResolved"`
	Outdated     bool   `json:"isOutdated"`
	CanResolve   bool   `json:"viewerCanResolve"`
	CanUnresolve bool   `json:"viewerCanUnresolve"`
	Path         string `json:"path"`
	Line         *int   `json:"line"`
	Comments     struct {
		Total int         `json:"totalCount"`
		Nodes []prComment `json:"nodes"`
	} `json:"comments"`
}
type prCheck struct {
	Name string `json:"name"`
	// workflow name, or the app (e.g. "Codacy Production") for app checks
	Suite    string  `json:"suite,omitempty"`
	Event    string  `json:"event,omitempty"` // "pull_request", shown as "on: pull_request"
	State    string  `json:"state"`
	URL      string  `json:"url"`
	Duration float64 `json:"duration"`
}
type prDetail struct {
	PR
	ID               string      `json:"id"`
	Body             string      `json:"body"`
	HeadOID          string      `json:"head_oid"`
	ViewerCanMerge   bool        `json:"viewer_can_merge"`
	ViewerDidApprove bool        `json:"viewer_did_approve"`
	MergeMethods     []string    `json:"merge_methods"`
	Blockers         []string    `json:"merge_blockers"`
	CommitCount      int         `json:"commits_count"`
	Commits          any         `json:"commits"`
	Files            any         `json:"files"`
	FilesCount       int         `json:"files_count"`
	ChecksList       []prCheck   `json:"check_runs"`
	Reviews          []prComment `json:"reviews"`
	Timeline         []prComment `json:"timeline"`
	Threads          []prThread  `json:"threads"`
	Assignees        []string    `json:"assignees"`
	Truncated        bool        `json:"truncated"`
}

func parsePRDetail(out []byte) (*prDetail, error) {
	var envelope struct {
		Data struct {
			Resource json.RawMessage
		}
		Errors []struct{ Message string }
	}
	if err := json.Unmarshal(out, &envelope); err != nil {
		return nil, err
	}
	if len(envelope.Errors) > 0 {
		return nil, fmt.Errorf("GitHub: %s", envelope.Errors[0].Message)
	}
	var base rawPR
	if err := json.Unmarshal(envelope.Data.Resource, &base); err != nil {
		return nil, err
	}
	if base.Number == 0 {
		return nil, fmt.Errorf("pull request not found")
	}
	var r struct {
		ID, Body, HeadRefOid string
		ViewerLatestReview   struct{ State string }
		Repository           struct {
			ViewerPermission                                           string
			MergeCommitAllowed, SquashMergeAllowed, RebaseMergeAllowed bool
		}
		BaseRef *struct {
			BranchProtectionRule *struct {
				RequiredApprovingReviewCount   int
				RequiresConversationResolution bool
			}
		}
		CommitDetails struct {
			TotalCount int
			Nodes      []json.RawMessage
		}
		Files struct {
			TotalCount int
			Nodes      []json.RawMessage
		}
		Assignees     struct{ Nodes []struct{ Login string } }
		Reviews       struct{ Nodes []prComment }
		IssueComments struct{ Nodes []prComment }
		ReviewThreads struct {
			TotalCount int
			Nodes      []prThread
		}
		CheckDetails struct {
			Nodes []struct {
				Commit struct {
					StatusCheckRollup *struct {
						Contexts struct {
							TotalCount int
							Nodes      []struct {
								Name, Context, Status, Conclusion, State      string
								DetailsURL, TargetURL, StartedAt, CompletedAt string
								CheckSuite                                    *struct {
									App         *struct{ Name string }
									WorkflowRun *struct {
										Event    string
										Workflow struct{ Name string }
									}
								}
							}
						}
					}
				}
			}
		}
	}
	if err := json.Unmarshal(envelope.Data.Resource, &r); err != nil {
		return nil, err
	}
	p := &prDetail{
		PR:           base.flat(),
		ID:           r.ID,
		Body:         r.Body,
		HeadOID:      r.HeadRefOid,
		MergeMethods: []string{},
		Blockers:     []string{},
		CommitCount:  r.CommitDetails.TotalCount,
		Commits:      r.CommitDetails.Nodes,
		Files:        r.Files.Nodes,
		FilesCount:   r.Files.TotalCount,
		ChecksList:   []prCheck{},
		Reviews:      r.Reviews.Nodes,
		Timeline:     r.IssueComments.Nodes,
		Threads:      r.ReviewThreads.Nodes,
	}
	p.Assignees = []string{}
	for _, a := range r.Assignees.Nodes {
		p.Assignees = append(p.Assignees, a.Login)
	}
	p.ViewerCanMerge = r.Repository.ViewerPermission == "ADMIN" ||
		r.Repository.ViewerPermission == "MAINTAIN" ||
		r.Repository.ViewerPermission == "WRITE"
	p.ViewerDidApprove = r.ViewerLatestReview.State == "APPROVED"
	if r.Repository.MergeCommitAllowed {
		p.MergeMethods = append(p.MergeMethods, "merge")
	}
	if r.Repository.SquashMergeAllowed {
		p.MergeMethods = append(p.MergeMethods, "squash")
	}
	if r.Repository.RebaseMergeAllowed {
		p.MergeMethods = append(p.MergeMethods, "rebase")
	}
	unresolved := 0
	for _, t := range p.Threads {
		if !t.Resolved {
			unresolved++
		}
		if t.Comments.Total > len(t.Comments.Nodes) {
			p.Truncated = true
		}
	}
	p.Truncated = p.Truncated || r.ReviewThreads.TotalCount > len(p.Threads) ||
		r.Files.TotalCount > len(r.Files.Nodes) ||
		p.CommitCount > len(r.CommitDetails.Nodes)
	if p.State != "OPEN" {
		p.Blockers = append(p.Blockers, "Pull request is "+strings.ToLower(p.State))
	}
	if p.Draft {
		p.Blockers = append(p.Blockers, "Draft")
	}
	if p.Review == "REVIEW_REQUIRED" {
		count := 1
		if r.BaseRef != nil && r.BaseRef.BranchProtectionRule != nil {
			count = r.BaseRef.BranchProtectionRule.RequiredApprovingReviewCount - len(p.Approvals)
			if count < 1 {
				count = 1
			}
		}
		p.Blockers = append(p.Blockers, fmt.Sprintf("%d approval(s) required", count))
	}
	if p.Review == "CHANGES_REQUESTED" {
		p.Blockers = append(p.Blockers, "Changes requested")
	}
	if unresolved > 0 {
		p.Blockers = append(p.Blockers, fmt.Sprintf("%d unresolved conversations", unresolved))
	}
	if p.Mergeable == "CONFLICTING" {
		p.Blockers = append(p.Blockers, "Merge conflicts")
	} else if p.Mergeable != "MERGEABLE" {
		p.Blockers = append(p.Blockers, "Mergeability pending")
	}
	for _, c := range r.CheckDetails.Nodes {
		if c.Commit.StatusCheckRollup == nil {
			continue
		}
		contexts := c.Commit.StatusCheckRollup.Contexts
		if contexts.TotalCount > len(contexts.Nodes) {
			p.Truncated = true
		}
		for _, c := range contexts.Nodes {
			check := prCheck{Name: c.Name, State: c.Conclusion, URL: c.DetailsURL}
			if cs := c.CheckSuite; cs != nil {
				if cs.WorkflowRun != nil {
					check.Suite, check.Event = cs.WorkflowRun.Workflow.Name, cs.WorkflowRun.Event
				} else if cs.App != nil {
					check.Suite = cs.App.Name
				}
			}
			if check.Name == "" {
				check.Name = c.Context
				check.State = c.State
				check.URL = c.TargetURL
			}
			if check.State == "" {
				check.State = c.Status
			}
			start, e1 := time.Parse(time.RFC3339, c.StartedAt)
			end, e2 := time.Parse(time.RFC3339, c.CompletedAt)
			if e1 == nil && e2 == nil {
				check.Duration = end.Sub(start).Seconds()
			}
			p.ChecksList = append(p.ChecksList, check)
			switch check.State {
			case "SUCCESS", "NEUTRAL", "SKIPPED":
			default:
				label := "Checks pending: "
				if check.State == "FAILURE" || check.State == "ERROR" ||
					check.State == "TIMED_OUT" ||
					check.State == "CANCELLED" ||
					check.State == "ACTION_REQUIRED" {
					label = "Checks failing: "
				}
				p.Blockers = append(p.Blockers, label+check.Name)
			}
		}
	}
	if p.MergeState != "CLEAN" && p.MergeState != "HAS_HOOKS" {
		p.Blockers = append(p.Blockers, "GitHub merge status: "+p.MergeState)
	}
	if p.Truncated {
		p.Blockers = append(p.Blockers, "Some details were truncated; review on GitHub")
	}
	if !p.ViewerCanMerge {
		p.Blockers = append(p.Blockers, "You do not have merge permission")
	}
	if len(p.MergeMethods) == 0 {
		p.Blockers = append(p.Blockers, "No merge methods available")
	}
	p.ReadyToMerge = len(p.Blockers) == 0
	return p, nil
}

func getPRDetail(ctx context.Context, url string) (*prDetail, error) {
	if !prURL.MatchString(url) {
		return nil, fmt.Errorf(
			"a canonical https://github.com/owner/repo/pull/number URL is required",
		)
	}
	out, err := ghGraphQL(
		ctx,
		`query($u: URI!) { resource(url: $u) { ... on PullRequest { `+prFields+detailFields+` } } }`,
		map[string]string{"u": url},
	)
	if err != nil {
		return nil, err
	}
	return parsePRDetail(out)
}

type prAction struct {
	URL      string `json:"url"`
	Action   string `json:"action"`
	Body     string `json:"body"`
	Method   string `json:"method"`
	ThreadID string `json:"thread_id"`
}

func (p prAction) validate() error {
	if !prURL.MatchString(p.URL) {
		return fmt.Errorf("invalid pull request URL")
	}
	if len(p.Body) > 65536 {
		return fmt.Errorf("body exceeds 65536 bytes")
	}
	switch p.Action {
	case "approve", "request_changes", "comment":
		if (p.Action != "approve") && strings.TrimSpace(p.Body) == "" {
			return fmt.Errorf("body is required")
		}
	case "merge":
		if p.Method != "merge" && p.Method != "squash" && p.Method != "rebase" {
			return fmt.Errorf("invalid merge method")
		}
	case "resolve_thread", "unresolve_thread":
		if p.ThreadID == "" || len(p.ThreadID) > 256 {
			return fmt.Errorf("thread_id is required")
		}
	default:
		return fmt.Errorf("invalid PR action")
	}
	if p.Action != "merge" && p.Method != "" {
		return fmt.Errorf("method is only valid for merge")
	}
	if p.Action != "resolve_thread" && p.Action != "unresolve_thread" && p.ThreadID != "" {
		return fmt.Errorf("thread_id is only valid for thread actions")
	}
	return nil
}
func runPRAction(ctx context.Context, raw json.RawMessage) (any, error) {
	var p prAction
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&p); err != nil {
		return nil, err
	}
	if err := p.validate(); err != nil {
		return nil, err
	}
	detail, err := getPRDetail(ctx, p.URL)
	if err != nil {
		return nil, err
	}
	vars := map[string]string{"id": detail.ID, "body": p.Body}
	query := ""
	switch p.Action {
	case "approve", "request_changes":
		event := map[string]string{"approve": "APPROVE", "request_changes": "REQUEST_CHANGES"}[p.Action]
		query = `mutation($id:ID!,$body:String!){ ` +
			`addPullRequestReview(input:{pullRequestId:$id,body:$body,event:` + event + `}) ` +
			`{ pullRequestReview { id } } }`
	case "comment":
		query = `mutation($id:ID!,$body:String!){ ` +
			`addComment(input:{subjectId:$id,body:$body}) { commentEdge { node { id } } } }`
	case "merge":
		if !detail.ReadyToMerge {
			return nil, fmt.Errorf("pull request is not ready to merge")
		}
		allowed := false
		for _, m := range detail.MergeMethods {
			allowed = allowed || m == p.Method
		}
		if !allowed {
			return nil, fmt.Errorf("merge method is disabled")
		}
		vars = map[string]string{"id": detail.ID, "head": detail.HeadOID}
		query = `mutation($id:ID!,$head:GitObjectID!){ ` +
			`mergePullRequest(input:{pullRequestId:$id,expectedHeadOid:$head,mergeMethod:` +
			strings.ToUpper(p.Method) + `}) { pullRequest { id } } }`
	case "resolve_thread", "unresolve_thread":
		found := false
		for _, t := range detail.Threads {
			if t.ID == p.ThreadID {
				found = true
			}
		}
		if !found {
			return nil, fmt.Errorf("thread does not belong to this pull request")
		}
		mutation := "resolveReviewThread"
		if p.Action == "unresolve_thread" {
			mutation = "unresolveReviewThread"
		}
		vars = map[string]string{"id": p.ThreadID}
		query = `mutation($id:ID!){ ` + mutation + `(input:{threadId:$id}) { thread { id } } }`
	}
	out, err := ghGraphQL(ctx, query, vars)
	if err != nil {
		return nil, err
	}
	var result struct{ Errors []struct{ Message string } }
	if err = json.Unmarshal(out, &result); err != nil {
		return nil, err
	}
	if len(result.Errors) > 0 {
		return nil, fmt.Errorf("GitHub: %s", result.Errors[0].Message)
	}
	return getPRDetail(ctx, p.URL)
}

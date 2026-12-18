package node

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"regexp"
	"sort"
	"strings"
	"time"
)

const prFields = `number title url isDraft state createdAt updatedAt mergedAt
  headRefName baseRefName
  repository { nameWithOwner }
  author { login ... on User { name } }
  reviewDecision mergeable mergeStateStatus additions deletions
  comments { totalCount }
  labels(first: 6) { nodes { name color } }
  commits(last: 1) { nodes { commit { statusCheckRollup { state } } } }
  latestReviews(first: 20) { nodes { state author { login } } }
  reviewRequests(first: 10) {
    nodes { requestedReviewer { ... on User { login } ... on Team { name } } }
  }`

func ghEnv() []string {
	env := os.Environ()
	lp := loginPath()
	for i, e := range env {
		if v, ok := strings.CutPrefix(e, "PATH="); ok {
			env[i] = "PATH=" + mergePath(v, lp)
			return env
		}
	}
	return append(env, "PATH="+lp)
}

func ghPath() string {
	for _, dir := range strings.Split(mergePath(os.Getenv("PATH"), loginPath()), ":") {
		if dir == "" {
			continue
		}
		if p := dir + "/gh"; isExecutable(p) {
			return p
		}
	}
	return ""
}

func isExecutable(p string) bool {
	st, err := os.Stat(p)
	return err == nil && !st.IsDir() && st.Mode()&0o111 != 0
}

func ghGraphQL(ctx context.Context, query string, vars map[string]string) (json.RawMessage, error) {
	args := []string{"api", "graphql", "-f", "query=" + query}
	for k, v := range vars {
		args = append(args, "-f", k+"="+v)
	}
	return ghRun(ctx, args...)
}

func ghRun(ctx context.Context, args ...string) (json.RawMessage, error) {
	bin := ghPath()
	if bin == "" {
		return nil, fmt.Errorf("gh CLI not found on this machine")
	}
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, bin, args...)
	cmd.Env = ghEnv()
	out, err := boundedOutput(cmd)
	if err != nil {
		var exit *exec.ExitError
		if ok := asExit(err, &exit); ok && len(exit.Stderr) > 0 {
			return nil, fmt.Errorf("gh: %s", strings.TrimSpace(lastLines(string(exit.Stderr), 3)))
		}
		return nil, fmt.Errorf("gh: %v", err)
	}
	return out, nil
}

func asExit(err error, target **exec.ExitError) bool {
	e, ok := err.(*exec.ExitError)
	if ok {
		*target = e
	}
	return ok
}

type PR struct {
	Number       int      `json:"number"`
	Title        string   `json:"title"`
	URL          string   `json:"url"`
	Repo         string   `json:"repo"`
	Author       string   `json:"author"`
	AuthorName   string   `json:"author_name,omitempty"`
	State        string   `json:"state"`
	Draft        bool     `json:"draft"`
	Branch       string   `json:"branch"`
	Base         string   `json:"base"`
	Created      string   `json:"created"`
	Updated      string   `json:"updated"`
	Review       string   `json:"review"`
	Checks       string   `json:"checks"`
	Mergeable    string   `json:"mergeable"`
	MergeState   string   `json:"merge_state"`
	Approvals    []string `json:"approvals"`
	ChangesBy    []string `json:"changes_requested_by"`
	Requested    []string `json:"requested"`
	ReadyToMerge bool     `json:"ready_to_merge"`
	Comments     int      `json:"comments"`
	Additions    int      `json:"additions"`
	Deletions    int      `json:"deletions"`
	Labels       []Label  `json:"labels"`
}

type Label struct {
	Name  string `json:"name"`
	Color string `json:"color"`
}

type rawPR struct {
	Number      int    `json:"number"`
	Title       string `json:"title"`
	URL         string `json:"url"`
	IsDraft     bool   `json:"isDraft"`
	State       string `json:"state"`
	CreatedAt   string `json:"createdAt"`
	UpdatedAt   string `json:"updatedAt"`
	HeadRefName string `json:"headRefName"`
	BaseRefName string `json:"baseRefName"`
	Repository  struct {
		NameWithOwner string `json:"nameWithOwner"`
	} `json:"repository"`
	Author struct {
		Login string `json:"login"`
		Name  string `json:"name"`
	} `json:"author"`
	ReviewDecision   string `json:"reviewDecision"`
	Mergeable        string `json:"mergeable"`
	MergeStateStatus string `json:"mergeStateStatus"`
	Additions        int    `json:"additions"`
	Deletions        int    `json:"deletions"`
	Comments         struct {
		TotalCount int `json:"totalCount"`
	} `json:"comments"`
	Labels struct {
		Nodes []Label `json:"nodes"`
	} `json:"labels"`
	Commits struct {
		Nodes []struct {
			Commit struct {
				StatusCheckRollup *struct {
					State string `json:"state"`
				} `json:"statusCheckRollup"`
			} `json:"commit"`
		} `json:"nodes"`
	} `json:"commits"`
	LatestReviews struct {
		Nodes []struct {
			State  string `json:"state"`
			Author struct {
				Login string `json:"login"`
			} `json:"author"`
		} `json:"nodes"`
	} `json:"latestReviews"`
	ReviewRequests struct {
		Nodes []struct {
			RequestedReviewer struct {
				Login string `json:"login"`
				Name  string `json:"name"`
			} `json:"requestedReviewer"`
		} `json:"nodes"`
	} `json:"reviewRequests"`
}

func (r rawPR) flat() PR {
	p := PR{
		Number:     r.Number,
		Title:      r.Title,
		URL:        r.URL,
		Repo:       r.Repository.NameWithOwner,
		Author:     r.Author.Login,
		AuthorName: r.Author.Name,
		State:      r.State,
		Draft:      r.IsDraft,
		Branch:     r.HeadRefName,
		Base:       r.BaseRefName,
		Created:    r.CreatedAt,
		Updated:    r.UpdatedAt,
		Review:     r.ReviewDecision,
		Mergeable:  r.Mergeable,
		MergeState: r.MergeStateStatus,
		Approvals:  []string{},
		ChangesBy:  []string{},
		Requested:  []string{},
		Comments:   r.Comments.TotalCount,
		Additions:  r.Additions,
		Deletions:  r.Deletions,
		Labels:     append([]Label{}, r.Labels.Nodes...),
	}
	if len(r.Commits.Nodes) > 0 && r.Commits.Nodes[0].Commit.StatusCheckRollup != nil {
		p.Checks = r.Commits.Nodes[0].Commit.StatusCheckRollup.State
	}
	for _, rv := range r.LatestReviews.Nodes {
		switch rv.State {
		case "APPROVED":
			p.Approvals = append(p.Approvals, rv.Author.Login)
		case "CHANGES_REQUESTED":
			p.ChangesBy = append(p.ChangesBy, rv.Author.Login)
		}
	}
	for _, rq := range r.ReviewRequests.Nodes {
		if who := rq.RequestedReviewer.Login; who != "" {
			p.Requested = append(p.Requested, who)
		} else if team := rq.RequestedReviewer.Name; team != "" {
			p.Requested = append(p.Requested, "@"+team)
		}
	}
	p.ReadyToMerge = p.State == "OPEN" && !p.Draft && p.Review == "APPROVED" &&
		p.Mergeable == "MERGEABLE" &&
		(p.Checks == "" || p.Checks == "SUCCESS")
	return p
}

var ghLogin = regexp.MustCompile(`^[A-Za-z0-9-]+$`)

var ghRemote = regexp.MustCompile(`github\.com[:/]([\w.-]+/[\w.-]+?)(?:\.git)?$`)

func (n *Node) repoSlugs(roots []string) []string {
	seen := map[string]bool{}
	out := []string{}
	for _, dir := range n.repoDirs(roots) {
		resolved, err := Resolve(dir, n.Config.AllowedRoots, false)
		if err != nil {
			continue
		}
		ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		b, err := boundedOutput(
			exec.CommandContext(
				ctx,
				"git",
				"--no-optional-locks",
				"-C",
				resolved,
				"remote",
				"get-url",
				"origin",
			),
		)
		cancel()
		if err != nil {
			continue
		}
		if m := ghRemote.FindStringSubmatch(strings.TrimSpace(string(b))); m != nil &&
			!seen[strings.ToLower(m[1])] {
			seen[strings.ToLower(m[1])] = true
			out = append(out, m[1])
		}
	}
	sort.Strings(out)
	return out
}

func (n *Node) githubRPC(ctx context.Context, method string, raw json.RawMessage) (any, error) {
	var p struct {
		Scope   string   `json:"scope"`
		Roots   []string `json:"roots"`
		Authors []string `json:"authors"`
		URL     string   `json:"url"`
		State   string   `json:"state"`
		Since   string   `json:"since"`
	}
	if len(raw) > 0 {
		if err := json.Unmarshal(raw, &p); err != nil {
			return nil, err
		}
	}
	switch method {
	case "github.prs_created":
		return prsCreatedSince(ctx, p.Since)
	case "github.pr_detail":
		return getPRDetail(ctx, p.URL)
	case "github.pr_action":
		return runPRAction(ctx, raw)
	case "github.pr_files":
		return getPRFiles(ctx, p.URL)
	case "github.prs":
		// GitHub's Open/Closed switch: closed lists recently closed and merged PRs.
		q := "is:pr is:open archived:false "
		if p.State == "closed" {
			q = "is:pr is:closed archived:false "
		}
		repos := []string{}
		switch p.Scope {
		case "mine":
			q += "author:@me"
		case "review":
			q += "review-requested:@me"
		case "team":
			repos = n.repoSlugs(p.Roots)
			if len(repos) == 0 {
				return map[string]any{"prs": []PR{}, "repos": repos}, nil
			}
			for _, r := range repos {
				q += " repo:" + r
			}
			for _, a := range p.Authors {
				if ghLogin.MatchString(a) {
					q += " author:" + a
				}
			}
		default:
			return nil, fmt.Errorf("scope must be mine, review or team")
		}
		q += " sort:updated-desc"
		var out json.RawMessage
		var err error
		for _, size := range []int{60, 25, 10} {
			out, err = ghGraphQL(
				ctx,
				fmt.Sprintf(
					`query($q: String!) { search(query: $q, type: ISSUE, first: %d) { `+
						`nodes { ... on PullRequest { `+prFields+` } } } }`,
					size,
				),
				map[string]string{"q": q},
			)
			if err == nil ||
				!(strings.Contains(err.Error(), "Resource limits") ||
					strings.Contains(err.Error(), "HTTP 502")) {
				break
			}
		}
		if err != nil {
			return nil, err
		}
		var r struct {
			Data struct {
				Search struct {
					Nodes []rawPR `json:"nodes"`
				} `json:"search"`
			} `json:"data"`
		}
		if err := json.Unmarshal(out, &r); err != nil {
			return nil, err
		}
		prs := []PR{}
		for _, x := range r.Data.Search.Nodes {
			if x.Number > 0 {
				prs = append(prs, x.flat())
			}
		}
		sort.SliceStable(prs, func(i, j int) bool { return prs[i].Updated > prs[j].Updated })
		return map[string]any{"prs": prs, "repos": repos}, nil
	case "github.pr":
		if !strings.HasPrefix(p.URL, "https://github.com/") {
			return nil, fmt.Errorf("a github.com pull request URL is required")
		}
		out, err := ghGraphQL(
			ctx,
			`query($u: URI!) { resource(url: $u) { ... on PullRequest { `+prFields+` } } }`,
			map[string]string{"u": p.URL},
		)
		if err != nil {
			return nil, err
		}
		var r struct {
			Data struct {
				Resource *rawPR `json:"resource"`
			} `json:"data"`
		}
		if err := json.Unmarshal(out, &r); err != nil {
			return nil, err
		}
		if r.Data.Resource == nil || r.Data.Resource.Number == 0 {
			return nil, fmt.Errorf("pull request not found")
		}
		return r.Data.Resource.flat(), nil
	}
	return nil, fmt.Errorf("unknown GitHub RPC")
}

type createdPR struct {
	URL     string `json:"url"`
	Created string `json:"created"`
}

var ghDate = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}$`)

// prsCreatedSince lists every PR the signed-in account opened on or after since (YYYY-MM-DD),
// in any state, for the Overview's "PRs created". GitHub search returns at most 1000 results.
func prsCreatedSince(ctx context.Context, since string) (any, error) {
	if !ghDate.MatchString(since) {
		return nil, fmt.Errorf("since must be YYYY-MM-DD")
	}
	prs := []createdPR{}
	after := ""
	for page := 0; page < 10; page++ {
		vars := map[string]string{"q": "is:pr author:@me created:>=" + since}
		params, args := "$q: String!", "query: $q"
		if after != "" {
			vars["after"] = after
			params, args = params+", $after: String", args+", after: $after"
		}
		query := `query(` + params + `) { search(` + args + `, type: ISSUE, first: 100) { ` +
			`pageInfo { hasNextPage endCursor } nodes { ... on PullRequest { url createdAt } } } }`
		out, err := ghGraphQL(ctx, query, vars)
		if err != nil {
			return nil, err
		}
		var r struct {
			Data struct {
				Search struct {
					PageInfo struct {
						HasNextPage bool   `json:"hasNextPage"`
						EndCursor   string `json:"endCursor"`
					} `json:"pageInfo"`
					Nodes []struct {
						URL       string `json:"url"`
						CreatedAt string `json:"createdAt"`
					} `json:"nodes"`
				} `json:"search"`
			} `json:"data"`
		}
		if err := json.Unmarshal(out, &r); err != nil {
			return nil, err
		}
		for _, x := range r.Data.Search.Nodes {
			if x.URL != "" {
				prs = append(prs, createdPR{URL: x.URL, Created: x.CreatedAt})
			}
		}
		if !r.Data.Search.PageInfo.HasNextPage {
			break
		}
		after = r.Data.Search.PageInfo.EndCursor
	}
	return map[string]any{"prs": prs}, nil
}

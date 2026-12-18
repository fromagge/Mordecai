package node

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"regexp"
	"sort"
	"strings"
	"time"
)

type jiraBoardRef struct {
	ID          int    `json:"id"`
	Name        string `json:"name"`
	Type        string `json:"type"`
	ProjectKey  string `json:"project_key,omitempty"`
	ProjectName string `json:"project_name,omitempty"`
}

var jiraProjectKey = regexp.MustCompile(`^[A-Z][A-Z0-9_]{0,19}$`)

// jiraBoards lists boards to pick from: by name, by project, or (with neither)
// the boards of the projects the user's own recent tickets live in.
func (n *Node) jiraBoards(ctx context.Context, raw json.RawMessage) (any, error) {
	var p struct {
		Name    string `json:"name"`
		Project string `json:"project"`
	}
	if len(raw) > 0 && json.Unmarshal(raw, &p) != nil {
		return nil, fmt.Errorf("invalid Jira params")
	}
	p.Name, p.Project = strings.TrimSpace(p.Name), strings.ToUpper(strings.TrimSpace(p.Project))
	if len(p.Name) > 100 || (p.Project != "" && !jiraProjectKey.MatchString(p.Project)) {
		return nil, fmt.Errorf("invalid board search")
	}
	email, token, err := n.Config.Jira.credentials()
	if err != nil {
		return nil, err
	}
	client := jiraClient{
		n.Config.Jira,
		email,
		token,
		&http.Client{
			Timeout:       20 * time.Second,
			CheckRedirect: func(_ *http.Request, _ []*http.Request) error { return http.ErrUseLastResponse },
		},
	}
	ctx, cancel := context.WithTimeout(ctx, 45*time.Second)
	defer cancel()

	list := func(q url.Values) ([]jiraBoardRef, error) {
		q.Set("maxResults", "50")
		var r struct {
			Values []struct {
				ID       int    `json:"id"`
				Name     string `json:"name"`
				Type     string `json:"type"`
				Location struct {
					ProjectKey  string `json:"projectKey"`
					ProjectName string `json:"projectName"`
				} `json:"location"`
			} `json:"values"`
		}
		if _, err := client.request(
			ctx,
			http.MethodGet,
			"/rest/agile/1.0/board",
			q,
			nil,
			&r,
		); err != nil {
			return nil, err
		}
		out := make([]jiraBoardRef, 0, len(r.Values))
		for _, b := range r.Values {
			out = append(
				out,
				jiraBoardRef{b.ID, b.Name, b.Type, b.Location.ProjectKey, b.Location.ProjectName},
			)
		}
		return out, nil
	}
	if p.Name != "" || p.Project != "" {
		q := url.Values{}
		if p.Name != "" {
			q.Set("name", p.Name)
		}
		if p.Project != "" {
			q.Set("projectKeyOrId", p.Project)
		}
		boards, err := list(q)
		return map[string]any{"boards": boards}, err
	}

	// No search: suggest boards from the projects of my recently updated tickets.
	var mine struct {
		Issues []struct {
			Key string `json:"key"`
		} `json:"issues"`
	}
	q := url.Values{
		"jql":        {"assignee = currentUser() ORDER BY updated DESC"},
		"fields":     {"summary"},
		"maxResults": {"50"},
	}
	if code, err := client.request(ctx, http.MethodGet, "search/jql", q, nil, &mine); err != nil &&
		code == http.StatusNotFound {
		client.request(ctx, http.MethodGet, "search", q, nil, &mine)
	}
	count := map[string]int{}
	for _, it := range mine.Issues {
		if i := strings.LastIndexByte(it.Key, '-'); i > 0 {
			count[it.Key[:i]]++
		}
	}
	keys := make([]string, 0, len(count))
	for k := range count {
		keys = append(keys, k)
	}
	sort.Slice(keys, func(i, j int) bool {
		return count[keys[i]] > count[keys[j]] ||
			(count[keys[i]] == count[keys[j]] && keys[i] < keys[j])
	})
	if len(keys) > 3 {
		keys = keys[:3]
	}
	boards := []jiraBoardRef{}
	for _, k := range keys {
		if !jiraProjectKey.MatchString(k) {
			continue
		}
		b, err := list(url.Values{"projectKeyOrId": {k}})
		if err != nil {
			return nil, err
		}
		boards = append(boards, b...)
	}
	return map[string]any{"boards": boards, "suggested": true, "projects": keys}, nil
}

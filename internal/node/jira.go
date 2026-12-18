package node

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"strings"
	"sync"
	"time"
)

const defaultJQL = "assignee = currentUser() AND statusCategory != Done ORDER BY updated DESC"

type JiraConfig struct {
	fieldsOnce    sync.Once
	gatewayMu     sync.Mutex
	gateway       string
	probed        bool
	sprintField   string
	pointsField   string
	flaggedField  string
	BaseURL       string `toml:"base_url"        json:"-"`
	APIURL        string `toml:"api_url"         json:"-"`
	Email         string `toml:"email"           json:"-"`
	TokenFile     string `toml:"token_file"      json:"-"`
	NetrcFile     string `toml:"netrc_file"      json:"-"`
	MCPConfigFile string `toml:"mcp_config_file" json:"-"`
	MCPServer     string `toml:"mcp_server"      json:"-"`
	DefaultJQL    string `toml:"default_jql"     json:"-"`
}

func (c *JiraConfig) validate() error {
	if c.MCPConfigFile != "" {
		if c.NetrcFile != "" || c.TokenFile != "" {
			return fmt.Errorf(
				"jira.mcp_config_file cannot be combined with token_file or netrc_file",
			)
		}
		site, _, _, err := c.mcpCredentials()
		if err != nil {
			return err
		}
		if c.BaseURL == "" {
			c.BaseURL = site
		}
	}
	u, err := url.Parse(c.BaseURL)
	if err != nil || u.Host == "" || (u.Scheme != "https" && u.Scheme != "http") || u.User != nil ||
		u.RawQuery != "" ||
		u.Fragment != "" {
		return fmt.Errorf(
			"jira.base_url must be an HTTP(S) URL without credentials, query or fragment",
		)
	}
	if c.APIURL != "" && !strings.HasPrefix(c.APIURL, "https://api.atlassian.com/ex/jira/") {
		return fmt.Errorf("jira.api_url must start with https://api.atlassian.com/ex/jira/")
	}
	if c.NetrcFile != "" && c.TokenFile != "" {
		return fmt.Errorf("jira.netrc_file cannot be combined with token_file")
	}
	if c.MCPConfigFile == "" && c.NetrcFile == "" && (c.Email == "" || c.TokenFile == "") {
		return fmt.Errorf("jira.email and jira.token_file are required")
	}
	_, _, err = c.credentials()
	return err
}

func readJiraCredential(path string) ([]byte, error) {
	f, err := os.Open(Expand(path))
	if err != nil {
		return nil, fmt.Errorf("cannot open Jira credential file")
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil || !info.Mode().IsRegular() || info.Mode().Perm() != 0600 ||
		info.Mode()&(os.ModeSetuid|os.ModeSetgid|os.ModeSticky) != 0 {
		return nil, fmt.Errorf("Jira credential file must be a regular file with mode 0600")
	}
	data, err := io.ReadAll(io.LimitReader(f, 1<<20+1))
	if err != nil || len(data) > 1<<20 || strings.TrimSpace(string(data)) == "" {
		return nil, fmt.Errorf("cannot read nonempty Jira credentials")
	}
	return data, nil
}

func (c *JiraConfig) mcpCredentials() (site, email, token string, err error) {
	data, err := readJiraCredential(c.MCPConfigFile)
	if err != nil {
		return "", "", "", err
	}
	var config struct {
		MCPServers map[string]struct {
			Env map[string]string `json:"env"`
		} `json:"mcpServers"`
	}
	if json.Unmarshal(data, &config) != nil {
		return "", "", "", fmt.Errorf("cannot parse Jira MCP config")
	}
	name := c.MCPServer
	if name == "" {
		name = "atlassian"
	}
	env := config.MCPServers[name].Env
	site, email, token = strings.TrimSpace(
		env["ATLASSIAN_SITE_NAME"],
	), strings.TrimSpace(
		env["ATLASSIAN_USER_EMAIL"],
	), strings.TrimSpace(
		env["ATLASSIAN_API_TOKEN"],
	)
	if site == "" || email == "" || token == "" {
		return "", "", "", fmt.Errorf(
			"MCP server %q lacks ATLASSIAN_SITE_NAME, ATLASSIAN_USER_EMAIL or ATLASSIAN_API_TOKEN",
			name,
		)
	}
	if !strings.Contains(site, "://") {
		if !strings.Contains(site, ".") {
			site += ".atlassian.net"
		}
		site = "https://" + site
	}
	return strings.TrimSuffix(site, "/"), email, token, nil
}

func (c *JiraConfig) credentials() (string, string, error) {
	if c.MCPConfigFile != "" {
		_, email, token, err := c.mcpCredentials()
		return email, token, err
	}
	path := c.TokenFile
	if c.NetrcFile != "" {
		path = c.NetrcFile
	}
	data, err := readJiraCredential(path)
	if err != nil {
		return "", "", err
	}
	if c.NetrcFile == "" {
		return c.Email, strings.TrimSpace(string(data)), nil
	}
	u, err := url.Parse(c.BaseURL)
	if err != nil || u.Hostname() == "" {
		return "", "", fmt.Errorf("invalid Jira base URL")
	}
	return parseNetrc(string(data), u.Hostname())
}

func parseNetrc(data, host string) (string, string, error) {
	var words []string
	for _, line := range strings.Split(data, "\n") {
		line, _, _ = strings.Cut(line, "#")
		words = append(words, strings.Fields(line)...)
	}
	type entry struct{ machine, login, password string }
	var entries []entry
	current := -1
	for i := 0; i < len(words); i++ {
		key := words[i]
		if key == "default" {
			entries = append(entries, entry{})
			current = len(entries) - 1
			continue
		}
		if key != "machine" && key != "login" && key != "password" {
			return "", "", fmt.Errorf("invalid Jira netrc syntax")
		}
		i++
		if i == len(words) {
			return "", "", fmt.Errorf("invalid Jira netrc syntax")
		}
		value := words[i]
		if key == "machine" {
			entries = append(entries, entry{machine: value})
			current = len(entries) - 1
			continue
		}
		if current < 0 {
			return "", "", fmt.Errorf("invalid Jira netrc syntax")
		}
		if key == "login" {
			entries[current].login = value
		} else {
			entries[current].password = value
		}
	}
	var fallback *entry
	for i := range entries {
		e := &entries[i]
		if strings.EqualFold(e.machine, host) {
			if e.login == "" || e.password == "" {
				return "", "", fmt.Errorf("incomplete Jira netrc machine")
			}
			return e.login, e.password, nil
		}
		if e.machine == "" {
			fallback = e
		}
	}
	if fallback != nil && fallback.login != "" && fallback.password != "" {
		return fallback.login, fallback.password, nil
	}
	return "", "", fmt.Errorf("no Jira credentials for base URL host")
}

type jiraClient struct {
	config *JiraConfig
	email  string
	token  string
	http   *http.Client
}

// Never return response bodies or transport errors: upstreams can echo credentials.
func (c jiraClient) request(
	ctx context.Context,
	method, path string,
	query url.Values,
	body, result any,
) (int, error) {
	var data []byte
	if body != nil {
		var err error
		if data, err = json.Marshal(body); err != nil {
			return 0, err
		}
	}
	c.probeGateway(ctx)
	return c.send(ctx, c.config.apiBase(), method, path, query, data, result)
}

// Scoped API tokens only work through the API gateway; the site URL treats them as anonymous.
func (c jiraClient) probeGateway(ctx context.Context) {
	if c.config.APIURL != "" || !c.config.atlassianCloud() {
		return
	}
	c.config.gatewayMu.Lock()
	done := c.config.probed
	c.config.probed = true
	c.config.gatewayMu.Unlock()
	if done {
		return
	}
	if status, _ := c.send(
		ctx,
		c.config.BaseURL,
		http.MethodGet,
		"myself",
		nil,
		nil,
		nil,
	); status == http.StatusUnauthorized {
		c.config.discoverGateway(ctx, c.http)
	}
}

func (c *JiraConfig) apiBase() string {
	if c.APIURL != "" {
		return c.APIURL
	}
	c.gatewayMu.Lock()
	defer c.gatewayMu.Unlock()
	if c.gateway != "" {
		return c.gateway
	}
	return c.BaseURL
}

var jiraCloudID = regexp.MustCompile(
	`^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`,
)

func (c *JiraConfig) atlassianCloud() bool {
	u, err := url.Parse(c.BaseURL)
	return err == nil && u.Scheme == "https" && strings.HasSuffix(u.Hostname(), ".atlassian.net")
}

func (c *JiraConfig) discoverGateway(ctx context.Context, client *http.Client) string {
	req, err := http.NewRequestWithContext(
		ctx,
		http.MethodGet,
		strings.TrimRight(c.BaseURL, "/")+"/_edge/tenant_info",
		nil,
	)
	if err != nil {
		return ""
	}
	resp, err := client.Do(req)
	if err != nil {
		return ""
	}
	defer resp.Body.Close()
	var info struct {
		CloudID string `json:"cloudId"`
	}
	if resp.StatusCode != http.StatusOK ||
		json.NewDecoder(io.LimitReader(resp.Body, 4096)).Decode(&info) != nil ||
		!jiraCloudID.MatchString(info.CloudID) {
		return ""
	}
	gateway := "https://api.atlassian.com/ex/jira/" + info.CloudID
	c.gatewayMu.Lock()
	c.gateway = gateway
	c.gatewayMu.Unlock()
	return gateway
}

func (c jiraClient) send(
	ctx context.Context,
	base, method, path string,
	query url.Values,
	data []byte,
	result any,
) (int, error) {
	var input io.Reader
	if data != nil {
		input = bytes.NewReader(data)
	}
	endpoint := strings.TrimRight(base, "/") + "/rest/api/3/" + path
	if strings.HasPrefix(path, "/rest/agile/") {
		endpoint = strings.TrimRight(base, "/") + path
	}
	if len(query) > 0 {
		endpoint += "?" + query.Encode()
	}
	req, err := http.NewRequestWithContext(ctx, method, endpoint, input)
	if err != nil {
		return 0, fmt.Errorf("invalid Jira request")
	}
	req.SetBasicAuth(c.email, c.token)
	req.Header.Set("Accept", "application/json")
	if data != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	resp, err := c.http.Do(req)
	if err != nil {
		return 0, fmt.Errorf("Jira request failed (network error or timeout)")
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return resp.StatusCode, fmt.Errorf("Jira request failed: HTTP %d", resp.StatusCode)
	}
	if result != nil {
		if err := json.NewDecoder(io.LimitReader(resp.Body, 8<<20)).Decode(result); err != nil {
			return resp.StatusCode, fmt.Errorf("invalid Jira JSON response")
		}
	}
	return resp.StatusCode, nil
}

type jiraIssue struct {
	RawFields map[string]json.RawMessage `json:"-"`
	Key       string                     `json:"key"`
	Fields    struct {
		Summary     string          `json:"summary"`
		Description json.RawMessage `json:"description"`
		Status      struct {
			ID       string `json:"id"`
			Name     string `json:"name"`
			Category struct {
				Key string `json:"key"`
			} `json:"statusCategory"`
		} `json:"status"`
		Priority struct {
			Name string `json:"name"`
		} `json:"priority"`
		Type struct {
			Name string `json:"name"`
		} `json:"issuetype"`
		Updated  string `json:"updated"`
		Assignee *struct {
			Name string `json:"displayName"`
		} `json:"assignee"`
	} `json:"fields"`
}

type jiraTransition struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	To   struct {
		ID   string `json:"id"`
		Name string `json:"name"`
	} `json:"to"`
}

type jiraSummary struct {
	Key            string   `json:"key"`
	Summary        string   `json:"summary"`
	Status         string   `json:"status"`
	StatusCategory string   `json:"status_category"`
	Priority       string   `json:"priority"`
	Type           string   `json:"type"`
	Updated        string   `json:"updated"`
	URL            string   `json:"url"`
	Assignee       string   `json:"assignee"`
	Created        string   `json:"created"`
	Labels         []string `json:"labels"`
	ParentKey      string   `json:"parent_key"`
	Sprint         string   `json:"sprint"`
}

func (i jiraIssue) summary(base string, sprintField ...string) jiraSummary {
	assignee := ""
	if i.Fields.Assignee != nil {
		assignee = i.Fields.Assignee.Name
	}
	r := jiraSummary{
		Key:            i.Key,
		Summary:        i.Fields.Summary,
		Status:         i.Fields.Status.Name,
		StatusCategory: i.Fields.Status.Category.Key,
		Priority:       i.Fields.Priority.Name,
		Type:           i.Fields.Type.Name,
		Updated:        i.Fields.Updated,
		URL:            strings.TrimRight(base, "/") + "/browse/" + url.PathEscape(i.Key),
		Assignee:       assignee,
		Labels:         []string{},
	}
	json.Unmarshal(i.RawFields["created"], &r.Created)
	json.Unmarshal(i.RawFields["labels"], &r.Labels)
	var parent struct{ Key string }
	json.Unmarshal(i.RawFields["parent"], &parent)
	r.ParentKey = parent.Key
	if len(sprintField) > 0 {
		r.Sprint = jiraSprint(i.RawFields[sprintField[0]])
	}
	return r
}

type jiraComment struct {
	ID      string `json:"id"`
	Author  string `json:"author"`
	Created string `json:"created"`
	Updated string `json:"updated"`
	Body    string `json:"body"`
	BodyMD  string `json:"body_md"`
}
type jiraWireComment struct {
	ID     string `json:"id"`
	Author struct {
		Name string `json:"displayName"`
	} `json:"author"`
	Created string          `json:"created"`
	Updated string          `json:"updated"`
	Body    json.RawMessage `json:"body"`
}

func (c jiraWireComment) plain() jiraComment {
	return jiraComment{
		c.ID,
		c.Author.Name,
		c.Created,
		c.Updated,
		adfText(c.Body),
		adfMarkdown(c.Body),
	}
}

var issueKey = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9_]*-[0-9]+$`)

func (n *Node) jiraRPC(ctx context.Context, method string, raw json.RawMessage) (any, error) {
	config := n.Config.Jira
	if config == nil {
		return nil, fmt.Errorf("Jira is not configured on this node")
	}
	var p struct {
		StartAt int    `json:"start_at"`
		JQL     string `json:"jql"`
		Max     int    `json:"max"`
		Key     string `json:"key"`
		Body    string `json:"body"`
		ID      string `json:"id"`
	}
	if len(raw) > 0 {
		if err := json.Unmarshal(raw, &p); err != nil {
			return nil, fmt.Errorf("invalid Jira params")
		}
	}
	switch method {
	case "jira.search",
		"jira.issue",
		"jira.comment",
		"jira.transitions",
		"jira.transition",
		"jira.history",
		"jira.worklog":
	case "jira.board":
		return n.jiraBoard(ctx, raw)
	case "jira.boards":
		return n.jiraBoards(ctx, raw)
	default:
		return nil, fmt.Errorf("unknown Jira RPC method")
	}
	if method != "jira.search" && !issueKey.MatchString(p.Key) {
		return nil, fmt.Errorf("invalid Jira issue key")
	}
	if p.StartAt < 0 {
		return nil, fmt.Errorf("Jira start_at must be nonnegative")
	}
	if method == "jira.history" {
		if p.Max == 0 {
			p.Max = 100
		}
		if p.Max > 500 {
			p.Max = 500
		}
	} else if p.Max > 100 {
		return nil, fmt.Errorf("Jira max must be between 1 and 100 (or omitted)")
	}
	if p.Max < 0 {
		return nil, fmt.Errorf("Jira max must be between 1 and 100 (or omitted)")
	}
	if method == "jira.comment" && strings.TrimSpace(p.Body) == "" {
		return nil, fmt.Errorf("Jira comment body is required")
	}
	if method == "jira.transition" && (p.ID == "" || strings.Trim(p.ID, "0123456789") != "") {
		return nil, fmt.Errorf("Jira transition id must be numeric")
	}
	email, token, err := config.credentials()
	if err != nil {
		return nil, err
	}
	client := jiraClient{
		config,
		email,
		token,
		&http.Client{
			Timeout:       15 * time.Second,
			CheckRedirect: func(_ *http.Request, _ []*http.Request) error { return http.ErrUseLastResponse },
		},
	}
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	if method == "jira.search" || method == "jira.issue" {
		client.discoverFields(ctx)
	}
	path := "issue/" + url.PathEscape(p.Key)
	switch method {
	case "jira.search":
		if p.JQL == "" {
			p.JQL = config.DefaultJQL
		}
		if p.JQL == "" {
			p.JQL = defaultJQL
		}
		if p.Max == 0 {
			p.Max = 50
		}
		query := url.Values{
			"jql":        {p.JQL},
			"maxResults": {fmt.Sprint(p.Max)},
			"fields": {
				jiraFieldNames(
					"summary,status,priority,issuetype,updated,created,labels,parent,assignee",
					config.sprintField,
				),
			},
		}
		var result struct {
			Issues []jiraIssue `json:"issues"`
		}
		code, err := client.request(ctx, http.MethodGet, "search/jql", query, nil, &result)
		if code == 404 || code == 410 {
			_, err = client.request(ctx, http.MethodGet, "search", query, nil, &result)
		}
		if err != nil {
			return nil, err
		}
		issues := []jiraSummary{}
		for _, issue := range result.Issues {
			if len(issues) >= p.Max {
				break
			}
			issues = append(issues, issue.summary(config.BaseURL, config.sprintField))
		}
		return map[string]any{"issues": issues}, nil
	case "jira.issue":
		var issue jiraIssue
		_, err := client.request(
			ctx,
			http.MethodGet,
			path,
			url.Values{
				"fields": {
					jiraFieldNames(
						"summary,description,status,priority,issuetype,updated,created,assignee,reporter,duedate,"+
							"labels,components,fixVersions,parent,subtasks,issuelinks,attachment",
						config.sprintField,
						config.pointsField,
					),
				},
			},
			nil,
			&issue,
		)
		if err != nil {
			return nil, err
		}
		var comments struct {
			Comments []jiraWireComment `json:"comments"`
		}
		_, err = client.request(
			ctx,
			http.MethodGet,
			path+"/comment",
			url.Values{"maxResults": {"10"}, "orderBy": {"-created"}},
			nil,
			&comments,
		)
		if err != nil {
			return nil, err
		}
		plain := []jiraComment{}
		for _, c := range comments.Comments {
			if len(plain) >= 10 {
				break
			}
			plain = append(plain, c.plain())
		}
		detail := issue.detail(config.BaseURL, config.sprintField, config.pointsField)
		detail["description"] = adfText(issue.Fields.Description)
		detail["description_md"] = adfMarkdown(issue.Fields.Description)
		detail["comments"] = plain
		return detail, nil
	case "jira.history":
		return client.history(ctx, path, p.StartAt, p.Max)
	case "jira.worklog":
		return client.worklog(ctx, path)
	case "jira.comment":
		var comment jiraWireComment
		_, err := client.request(
			ctx,
			http.MethodPost,
			path+"/comment",
			nil,
			map[string]any{"body": markdownADF(p.Body)},
			&comment,
		)
		if err != nil {
			return nil, err
		}
		return comment.plain(), nil
	case "jira.transitions":
		var result struct {
			Transitions []jiraTransition `json:"transitions"`
		}
		_, err := client.request(ctx, http.MethodGet, path+"/transitions", nil, nil, &result)
		if result.Transitions == nil {
			result.Transitions = []jiraTransition{}
		}
		return result, err
	case "jira.transition":
		_, err := client.request(
			ctx,
			http.MethodPost,
			path+"/transitions",
			nil,
			map[string]any{"transition": map[string]string{"id": p.ID}},
			nil,
		)
		return nil, err
	}
	return nil, fmt.Errorf("unknown Jira RPC method")
}

func plainADF(text string) any {
	paragraphs := []any{}
	for _, line := range strings.Split(strings.ReplaceAll(text, "\r\n", "\n"), "\n") {
		content := []any{}
		if line != "" {
			content = append(content, map[string]any{"type": "text", "text": line})
		}
		paragraphs = append(paragraphs, map[string]any{"type": "paragraph", "content": content})
	}
	return map[string]any{"type": "doc", "version": 1, "content": paragraphs}
}

func adfText(raw json.RawMessage) string {
	var value any
	if json.Unmarshal(raw, &value) != nil {
		return ""
	}
	var render func(any) string
	render = func(value any) string {
		if text, ok := value.(string); ok {
			return text
		}
		node, ok := value.(map[string]any)
		if !ok {
			return ""
		}
		kind, _ := node["type"].(string)
		if kind == "text" {
			text, _ := node["text"].(string)
			return text
		}
		if kind == "hardBreak" {
			return "\n"
		}
		attrs, _ := node["attrs"].(map[string]any)
		if kind == "mention" || kind == "emoji" {
			text, _ := attrs["text"].(string)
			if text == "" {
				text, _ = attrs["shortName"].(string)
			}
			return text
		}
		if kind == "inlineCard" {
			text, _ := attrs["url"].(string)
			return text
		}
		children, _ := node["content"].([]any)
		var b strings.Builder
		for _, child := range children {
			b.WriteString(render(child))
		}
		text := b.String()
		switch kind {
		case "paragraph", "heading", "codeBlock", "blockquote", "tableRow":
			return text + "\n"
		case "listItem":
			return "- " + strings.TrimSpace(text) + "\n"
		case "tableCell", "tableHeader":
			return strings.TrimSpace(text) + "\t"
		}
		return text
	}
	return strings.TrimSpace(render(value))
}

func (c jiraClient) discoverFields(ctx context.Context) {
	c.config.fieldsOnce.Do(func() {
		var fields []struct {
			ID   string `json:"id"`
			Name string `json:"name"`
		}
		if _, err := c.request(ctx, http.MethodGet, "field", nil, nil, &fields); err == nil {
			for _, f := range fields {
				switch strings.ToLower(f.Name) {
				case "sprint":
					c.config.sprintField = f.ID
				case "story points", "story point estimate":
					c.config.pointsField = f.ID
				case "flagged":
					c.config.flaggedField = f.ID
				}
			}
		}
	})
}

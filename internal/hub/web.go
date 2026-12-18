package hub

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"sync"
	"time"
)

// SearchConfig points web_search at a SearXNG instance the hub can reach,
// normally one on the hub itself bound to localhost (deploy/hub/searxng).
// Agents search through it instead of a hosted search tool.
type SearchConfig struct {
	URL string `toml:"url"` // default http://127.0.0.1:8888
}

type webResult struct {
	Title     string   `json:"title"`
	URL       string   `json:"url"`
	Snippet   string   `json:"snippet,omitempty"`
	Published string   `json:"published,omitempty"`
	Engines   []string `json:"engines,omitempty"`
}

var webCategories = map[string]bool{
	"general": true, "it": true, "news": true, "science": true, "videos": true,
}

// braveOrigin is where Brave's relative "/go/v1/..." result links live.
var braveOrigin = "https://search.brave.com"

var braveDestination = regexp.MustCompile(`class="destination[^"]*"[^>]*href="([^"]+)"`)

// Brave rate-limits the hub quickly, so lookups are gentle: at most
// maxBraveLookups per search, one at a time, answers cached, and a pause
// after Brave answers 429.
const (
	maxBraveLookups = 3
	braveCacheMax   = 500
	braveBackoff    = 10 * time.Minute
)

var brave struct {
	sync.Mutex
	cache      map[string]string // link -> destination ("" = unresolvable)
	pauseUntil time.Time
}

// resolveBraveLink turns a hostless Brave redirect link (SearXNG passes
// "/go/v1/<token>" through as "http:///go/v1/<token>") into the real target
// by reading Brave's "Check this link" page. Returns "" if it cannot.
// fetched reports whether it actually asked Brave (cache misses only).
func resolveBraveLink(ctx context.Context, raw string) (dest string, fetched bool) {
	u, err := url.Parse(raw)
	if err != nil || u.Host != "" || !strings.HasPrefix(u.Path, "/go/") {
		return "", false
	}
	brave.Lock()
	if d, ok := brave.cache[raw]; ok {
		brave.Unlock()
		return d, false
	}
	paused := time.Now().Before(brave.pauseUntil)
	brave.Unlock()
	if paused {
		return "", false
	}
	dest, status := fetchBraveDestination(ctx, u)
	brave.Lock()
	defer brave.Unlock()
	if status == http.StatusTooManyRequests {
		brave.pauseUntil = time.Now().Add(braveBackoff)
		return "", true
	}
	if status == http.StatusOK { // cache definite answers only
		if brave.cache == nil || len(brave.cache) >= braveCacheMax {
			brave.cache = map[string]string{}
		}
		brave.cache[raw] = dest
	}
	return dest, true
}

func fetchBraveDestination(ctx context.Context, u *url.URL) (string, int) {
	req, err := http.NewRequestWithContext(ctx, "GET", braveOrigin+u.RequestURI(), nil)
	if err != nil {
		return "", 0
	}
	req.Header.Set("User-Agent", "Mozilla/5.0 (X11; Linux x86_64; rv:128.0) Gecko/20100101 Firefox/128.0")
	resp, err := searchClient.Do(req)
	if err != nil {
		return "", 0
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return "", resp.StatusCode
	}
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	m := braveDestination.FindSubmatch(body)
	if m == nil {
		return "", 200
	}
	t, err := url.Parse(strings.ReplaceAll(string(m[1]), "&amp;", "&"))
	if err != nil || t.Host == "" || (t.Scheme != "http" && t.Scheme != "https") {
		return "", 200
	}
	return t.String(), 200
}

var searchClient = &http.Client{Timeout: 25 * time.Second}

func (h *Hub) webSearch(raw json.RawMessage) (any, error) {
	var a struct {
		Query    string `json:"query"`
		Category string `json:"category"`
		Language string `json:"language"`
		Page     int    `json:"page"`
		Limit    int    `json:"limit"`
	}
	if err := json.Unmarshal(raw, &a); err != nil {
		return nil, err
	}
	a.Query = strings.TrimSpace(a.Query)
	if a.Query == "" || len(a.Query) > 400 {
		return nil, fmt.Errorf("query is required (at most 400 characters)")
	}
	if a.Category == "" {
		a.Category = "general"
	}
	if !webCategories[a.Category] {
		return nil, fmt.Errorf("category must be general, it, news, science or videos")
	}
	a.Page = min(max(a.Page, 1), 5)
	if a.Limit <= 0 || a.Limit > 20 {
		a.Limit = 10
	}
	base := h.Config.Search.URL
	if base == "" {
		base = "http://127.0.0.1:8888"
	}
	q := url.Values{
		"q":          {a.Query},
		"format":     {"json"},
		"categories": {a.Category},
		"pageno":     {fmt.Sprint(a.Page)},
	}
	if a.Language != "" {
		q.Set("language", a.Language)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 25*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(
		ctx,
		"GET",
		strings.TrimRight(base, "/")+"/search?"+q.Encode(),
		nil,
	)
	if err != nil {
		return nil, err
	}
	// SearXNG's bot detection wants a client address even with the limiter off.
	req.Header.Set("X-Real-IP", "127.0.0.1")
	resp, err := searchClient.Do(req)
	if err != nil {
		return nil, fmt.Errorf("hub search is not reachable: %v", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return nil, fmt.Errorf("hub search answered %s", resp.Status)
	}
	var body struct {
		Results []struct {
			Title         string   `json:"title"`
			URL           string   `json:"url"`
			Content       string   `json:"content"`
			PublishedDate string   `json:"publishedDate"`
			Engines       []string `json:"engines"`
		} `json:"results"`
		Answers      []any      `json:"answers"`
		Suggestions  []string   `json:"suggestions"`
		Unresponsive [][]string `json:"unresponsive_engines"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 8<<20)).Decode(&body); err != nil {
		return nil, fmt.Errorf("hub search sent a bad reply: %v", err)
	}
	// Brave sometimes returns hostless redirect links: resolve the ones that
	// would be shown (gently, see resolveBraveLink) and drop the rest.
	out := []webResult{}
	lookups := 0
	for _, r := range body.Results {
		if len(out) == a.Limit {
			break
		}
		u, err := url.Parse(r.URL)
		if err != nil {
			continue
		}
		if u.Host == "" {
			if lookups >= maxBraveLookups {
				continue
			}
			rctx, rcancel := context.WithTimeout(ctx, 10*time.Second)
			dest, fetched := resolveBraveLink(rctx, r.URL)
			rcancel()
			if fetched {
				lookups++
			}
			if dest == "" {
				continue
			}
			r.URL = dest
		}
		snippet := r.Content
		if len(snippet) > 400 {
			snippet = snippet[:400] + "…"
		}
		out = append(out, webResult{r.Title, r.URL, snippet, r.PublishedDate, r.Engines})
	}
	failed := []string{}
	for _, u := range body.Unresponsive {
		if len(u) > 0 {
			failed = append(failed, strings.Join(u, ": "))
		}
	}
	reply := map[string]any{"query": a.Query, "page": a.Page, "results": out}
	if len(body.Suggestions) > 0 {
		reply["suggestions"] = body.Suggestions
	}
	if len(failed) > 0 {
		reply["engines_failed"] = failed
	}
	return reply, nil
}

package node

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"syscall"
	"time"

	"github.com/example/switchboard/internal/proto"
)

// "Powers" are shared extras for profiles with powers = true: web tools that
// search through the hub's own SearXNG (no hosted search tool) and fetch pages
// from this machine, plus the repo's skills and agents, which the hub serves as
// one zip and the node keeps verified in the profile's Claude config dir
// (skillsync.go).

func webTools() []any {
	str := func(d string) map[string]any { return map[string]any{"type": "string", "description": d} }
	num := func(d string) map[string]any { return map[string]any{"type": "integer", "description": d} }
	obj := func(props map[string]any, required ...string) map[string]any {
		return map[string]any{
			"type": "object", "properties": props, "required": required,
			"additionalProperties": false,
		}
	}
	return []any{
		map[string]any{
			"name": "web_search",
			"description": "Search the web through the Switchboard hub's own search " +
				"(self-hosted SearXNG; no hosted search provider). " +
				"Returns titles, URLs and snippets; read a page with web_fetch. " +
				"Use category \"it\" for code, packages and docs, \"news\" for recent events.",
			"inputSchema": obj(map[string]any{
				"query":    str("What to search for"),
				"category": str("general (default), it, news, science or videos"),
				"language": str("Optional language code such as en or es-CO"),
				"page":     num("Result page, 1-5"),
				"limit":    num("Results to return, 1-20 (default 10)"),
			}, "query"),
		},
		map[string]any{
			"name": "web_fetch",
			"description": "Open a public web page in the hub's shared browser (one real Chromium, " +
				"the same one for every chat) and return its rendered text. Pages load one at a " +
				"time with human pacing, so a call can take 15-60 s. Long pages come in chunks: " +
				"pass next_start back as start. LAN addresses and cart/checkout/account pages are " +
				"refused. If it reports a verification page, stop and ask the user to solve it in " +
				"Scout (/scout/ in Switchboard).",
			"inputSchema": obj(map[string]any{
				"url":       str("http or https URL"),
				"start":     num("Character offset to start from (default 0)"),
				"max_chars": num("Characters to return, 1000-40000 (default 12000)"),
			}, "url"),
		},
		map[string]any{
			"name": "market_search",
			"description": "Search MercadoLibre Colombia (prices in COP), Amazon.com (USD) " +
				"or Facebook Marketplace (logged out, by city; currency follows the city, e.g. COP in Colombia, CAD in Canada) in the shared " +
				"browser, like a person browsing: returns listing cards (title, current " +
				"price, image, rating, seller, shipping or location, link). Sponsored " +
				"results are skipped unless include_ads. Check finalists with market_item " +
				"before recommending: card prices can differ and fake deals are common. " +
				"Each search is remembered: running the same search again (same site, " +
				"location, query, prices, days) marks results new or prev_price and lists " +
				"what no longer shows, so \"what changed since yesterday\" is the same " +
				"call. For Facebook put the place in shipping and lead the note with what " +
				"changed (\"New\", \"Was 450k\"). " +
				"Show products to the user as a fenced block with language `products` " +
				"holding a JSON array of {title, name, specs, price, currency, url, image, " +
				"rating, reviews, seller, shipping, badge, note, warnings}: the chat renders it " +
				"as cards. name is the short model (\"Asus Vivobook 15 X1504VA\"), specs 2-4 " +
				"short facts ([\"Core 5 120U\", \"16 GB\", \"512 GB SSD\"]), badge plus note a " +
				"plain verdict (\"Best pick\" / \"newest chip in budget\"); only the first badge " +
				"is highlighted, so put the top pick first. Never show a listing market_item " +
				"flagged as fake or suspicious: drop it, and say in one plain line how many you " +
				"skipped and why. " +
				"Keep it to the 3-8 that matter.",
			"inputSchema": obj(map[string]any{
				"site":  str("mercadolibre, amazon or facebook"),
				"query": str("What to search for, as a shopper would type it"),
				"min_price": num("Optional minimum price (COP for mercadolibre and " +
					"facebook in Colombia, USD for amazon)"),
				"location": str("facebook only: Marketplace city name such as newyork, " +
					"toronto or bogota. Default newyork unless the user says otherwise"),
				"radius_km":         num("facebook only: km around the city's centre (default 50)"),
				"days_since_listed": num("facebook only: listed within 1, 7 or 30 days"),
				"newest": map[string]any{
					"type":        "boolean",
					"description": "facebook only: newest listings first",
				},
				"max_price": num("Optional maximum price"),
				"page":      num("Result page, 1-5"),
				"limit":     num("Cards to return, 1-48 (default 20)"),
				"include_ads": map[string]any{
					"type":        "boolean",
					"description": "Keep sponsored results",
				},
			}, "site", "query"),
		},
		map[string]any{
			"name": "market_item",
			"description": "Read one MercadoLibre Colombia, Amazon.com or Facebook " +
				"Marketplace product page in the shared browser: current price, condition, " +
				"seller and reputation, rating, shipping, returns, highlights and the spec " +
				"sheet (for Facebook: description, category, when listed and the year the " +
				"seller joined), plus warnings when the listing contradicts itself (generic " +
				"brand, impossible specs, anonymous international seller, brand-new " +
				"Facebook account, placeholder price). Read-only: it never adds to cart, " +
				"buys or messages a seller.",
			"inputSchema": obj(map[string]any{
				"url": str("The product page URL from market_search"),
			}, "url"),
		},
	}
}

func isWebTool(name string) bool {
	switch name {
	case "web_search", "web_fetch", "market_search", "market_item":
		return true
	}
	return false
}

// webTool answers the web tools for a chat; profiles without powers don't get them.
func (n *Node) webTool(session string, p Profile, method string, raw json.RawMessage) (any, error) {
	if !p.Powers {
		return nil, fmt.Errorf(
			"web tools are not enabled for this agent (powers = true in node.toml)",
		)
	}
	out, err := n.callHub(session, method, raw)
	// web_fetch goes through the hub's shared browser; an older hub or a stopped
	// browser falls back to a plain fetch from this machine.
	if method == "web_fetch" && err != nil &&
		(strings.Contains(err.Error(), "browser is not running") ||
			strings.Contains(err.Error(), "unknown method") || strings.Contains(err.Error(), "browser tab is unavailable")) {
		local, lerr := webFetch(raw)
		if lerr != nil {
			return nil, lerr
		}
		local.(map[string]any)["via"] = "plain fetch from this machine (shared browser unavailable)"
		return local, nil
	}
	return out, err
}

const (
	fetchMaxBytes = 6 << 20
	fetchTimeout  = 20 * time.Second
	userAgent     = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 " +
		"(KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36"
)

var errPrivateAddr = errors.New("refusing a private or local network address")

// publicOnly blocks the LAN, loopback and metadata addresses at connect time,
// after DNS, so a public name that resolves inward is refused too.
func publicOnly(address string) error {
	host, _, err := net.SplitHostPort(address)
	if err != nil {
		return err
	}
	ip := net.ParseIP(host)
	if ip == nil || ip.IsLoopback() || ip.IsPrivate() || ip.IsUnspecified() ||
		ip.IsLinkLocalUnicast() || ip.IsLinkLocalMulticast() || ip.IsMulticast() ||
		cgnat.Contains(ip) {
		return errPrivateAddr
	}
	return nil
}

var cgnat = &net.IPNet{IP: net.IPv4(100, 64, 0, 0), Mask: net.CIDRMask(10, 32)}

var fetchClient = &http.Client{
	Timeout: fetchTimeout,
	Transport: &http.Transport{
		Proxy: nil,
		DialContext: (&net.Dialer{
			Timeout: 10 * time.Second,
			Control: func(_, address string, _ syscall.RawConn) error {
				return publicOnly(address)
			},
		}).DialContext,
		TLSHandshakeTimeout:   10 * time.Second,
		ResponseHeaderTimeout: 15 * time.Second,
	},
	CheckRedirect: func(req *http.Request, via []*http.Request) error {
		if len(via) >= 5 {
			return errors.New("too many redirects")
		}
		if req.URL.Scheme != "http" && req.URL.Scheme != "https" {
			return errors.New("redirect to a non-web URL")
		}
		return nil
	},
}

func webFetch(raw json.RawMessage) (any, error) {
	var a struct {
		URL      string `json:"url"`
		Start    int    `json:"start"`
		MaxChars int    `json:"max_chars"`
	}
	if err := json.Unmarshal(raw, &a); err != nil {
		return nil, err
	}
	u, err := url.Parse(strings.TrimSpace(a.URL))
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" || u.User != nil {
		return nil, fmt.Errorf("url must be a plain http or https URL")
	}
	if a.MaxChars == 0 {
		a.MaxChars = 12000
	}
	a.MaxChars = min(max(a.MaxChars, 1000), 40000)
	a.Start = max(a.Start, 0)
	ctx, cancel := context.WithTimeout(context.Background(), fetchTimeout)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, "GET", u.String(), nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", userAgent)
	req.Header.Set(
		"Accept",
		"text/html,application/xhtml+xml,text/plain,application/json;q=0.9,*/*;q=0.5",
	)
	req.Header.Set("Accept-Language", "en-US,en;q=0.9,es;q=0.8")
	resp, err := fetchClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(io.LimitReader(resp.Body, fetchMaxBytes))
	if err != nil {
		return nil, err
	}
	ctype := resp.Header.Get("Content-Type")
	title, text := "", string(body)
	switch {
	case strings.Contains(ctype, "html") || ctype == "":
		title, text = htmlText(text)
	case strings.HasPrefix(ctype, "text/"), strings.Contains(ctype, "json"),
		strings.Contains(ctype, "xml"):
	default:
		return nil, fmt.Errorf("%s is not a text page (%s, %d bytes)", u, ctype, len(body))
	}
	runes := []rune(text)
	total := len(runes)
	start := min(a.Start, total)
	end := min(start+a.MaxChars, total)
	out := map[string]any{
		"url":          resp.Request.URL.String(),
		"status":       resp.StatusCode,
		"content_type": ctype,
		"total_chars":  total,
		"text":         string(runes[start:end]),
	}
	if title != "" {
		out["title"] = title
	}
	if end < total {
		out["next_start"] = end
	}
	return out, nil
}

var (
	reDrop = regexp.MustCompile(
		`(?is)<(script|style|noscript|svg|template|iframe|head)\b.*?</\s*(script|style|noscript|svg|template|iframe|head)\s*>`,
	)
	reTitle = regexp.MustCompile(`(?is)<title[^>]*>(.*?)</title>`)
	reBlock = regexp.MustCompile(
		`(?i)<\s*(br|/p|/div|/li|/h[1-6]|/tr|/section|/article|/header|/footer|li|h[1-6]|tr|p)\b[^>]*>`,
	)
	reCell  = regexp.MustCompile(`(?i)<\s*/(td|th)\s*>`)
	reTag   = regexp.MustCompile(`(?s)<!--.*?-->|<[^>]*>`)
	reSpace = regexp.MustCompile(`[ \t\f\v\x{00a0}]+`)
	reLines = regexp.MustCompile(`\n\s*\n+`)
)

// htmlText is a small readable-text pass: good enough for docs, articles and
// listings without pulling an HTML parser into the node.
func htmlText(s string) (string, string) {
	title := ""
	if m := reTitle.FindStringSubmatch(s); m != nil {
		title = strings.TrimSpace(html.UnescapeString(reTag.ReplaceAllString(m[1], "")))
	}
	s = reDrop.ReplaceAllString(s, " ")
	s = reBlock.ReplaceAllString(s, "\n")
	s = reCell.ReplaceAllString(s, " | ")
	s = reTag.ReplaceAllString(s, "")
	s = html.UnescapeString(s)
	s = reSpace.ReplaceAllString(s, " ")
	lines := strings.Split(s, "\n")
	for i, l := range lines {
		lines[i] = strings.TrimSpace(strings.TrimSuffix(strings.TrimSpace(l), "|"))
	}
	s = reLines.ReplaceAllString(strings.Join(lines, "\n"), "\n\n")
	return title, strings.TrimSpace(s)
}

func (n *Node) usesPowers() bool {
	for _, a := range n.Config.Agents {
		if a.Powers {
			return true
		}
	}
	return false
}

// withPowers returns the profile copy a session runs with: powered when the
// profile or the session's project says so, with its config dir's skills and
// agents verified against the repo bundle right before the run.
func (n *Node) withPowers(ctx context.Context, p Profile, m proto.Message) Profile {
	if m.Powers {
		p.Powers = true
	}
	if p.Powers {
		n.prepareSkills(ctx, p)
	}
	return p
}

func (n *Node) hubHTTP(path string) (string, error) {
	u, err := url.Parse(n.Config.HubURL)
	if err != nil {
		return "", err
	}
	switch u.Scheme {
	case "ws":
		u.Scheme = "http"
	case "wss":
		u.Scheme = "https"
	}
	u.Path, u.RawQuery = path, ""
	return u.String(), nil
}

var hubHTTPClient = &http.Client{Timeout: 2 * time.Minute}

func getJSON(ctx context.Context, src string, v any) error {
	req, err := http.NewRequestWithContext(ctx, "GET", src, nil)
	if err != nil {
		return err
	}
	resp, err := hubHTTPClient.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return fmt.Errorf("%s: %s", src, resp.Status)
	}
	return json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(v)
}

func downloadVerified(ctx context.Context, src, path, want string, size int64) error {
	req, err := http.NewRequestWithContext(ctx, "GET", src, nil)
	if err != nil {
		return err
	}
	resp, err := hubHTTPClient.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return fmt.Errorf("%s", resp.Status)
	}
	tmp, err := os.CreateTemp(filepath.Dir(path), ".plugin-*")
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name())
	hash := sha256.New()
	got, err := io.Copy(io.MultiWriter(tmp, hash), io.LimitReader(resp.Body, size+1))
	if cerr := tmp.Close(); err == nil {
		err = cerr
	}
	if err != nil {
		return err
	}
	if got != size || hex.EncodeToString(hash.Sum(nil)) != want {
		return fmt.Errorf("checksum mismatch")
	}
	return os.Rename(tmp.Name(), path)
}

func sha256File(path string) (string, error) {
	f, err := os.Open(path)
	if err != nil {
		return "", err
	}
	defer f.Close()
	hash := sha256.New()
	if _, err := io.Copy(hash, f); err != nil {
		return "", err
	}
	return hex.EncodeToString(hash.Sum(nil)), nil
}

package hub

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math/rand/v2"
	"net"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"sync"
	"time"

	"github.com/coder/websocket"
)

// The shared browser: one real (headful, Xvfb) Chromium on the hub with one
// persistent profile, driven over the DevTools protocol on 127.0.0.1. Every
// agent page read and marketplace search goes through its single agent tab,
// one at a time, paced like a person (7-15 s between page loads, uneven
// scrolling), so sites see one ordinary visitor. It only reads: no clicks,
// and cart/checkout/account URLs are refused. deploy/hub/scout sets it up.

type BrowserConfig struct {
	CDP       string `toml:"cdp"`        // DevTools HTTP endpoint; default http://127.0.0.1:9222
	NoVNC     string `toml:"novnc"`      // noVNC web files; default /usr/share/novnc
	VNCSocket string `toml:"vnc_socket"` // x11vnc unix socket; default /run/scout/vnc.sock
}

type scoutBrowser struct {
	mu      sync.Mutex // one page at a time
	lastNav time.Time
	tab     string // agent tab target id
	wsURL   string
	paused  map[string]time.Time // site -> resume time after a verification wall
}

var shared = &scoutBrowser{paused: map[string]time.Time{}}

var (
	browserGapMin = 7 * time.Second
	browserGapMax = 15 * time.Second
	sleep         = func(ctx context.Context, d time.Duration) error {
		t := time.NewTimer(d)
		defer t.Stop()
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-t.C:
			return nil
		}
	}
)

func jitter(lo, hi time.Duration) time.Duration {
	return lo + time.Duration(rand.Int64N(int64(hi-lo)+1))
}

func (h *Hub) cdpBase() string {
	if h.Config.Browser.CDP != "" {
		return strings.TrimRight(h.Config.Browser.CDP, "/")
	}
	return "http://127.0.0.1:9222"
}

var cdpHTTP = &http.Client{Timeout: 10 * time.Second}

// agentTab returns the agent tab's DevTools socket, opening the tab if needed.
func (b *scoutBrowser) agentTab(base string) (string, error) {
	resp, err := cdpHTTP.Get(base + "/json/list")
	if err != nil {
		return "", fmt.Errorf("the shared browser is not running: %v", err)
	}
	var tabs []struct {
		ID, Type, WebSocketDebuggerURL string
	}
	err = json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(&tabs)
	resp.Body.Close()
	if err != nil {
		return "", err
	}
	for _, t := range tabs {
		if t.ID == b.tab && t.Type == "page" {
			return t.WebSocketDebuggerURL, nil
		}
	}
	req, _ := http.NewRequest("PUT", base+"/json/new?about:blank", nil)
	resp, err = cdpHTTP.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	var t struct{ ID, WebSocketDebuggerURL string }
	if err := json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(&t); err != nil {
		return "", err
	}
	if t.WebSocketDebuggerURL == "" {
		return "", errors.New("the shared browser did not open a tab")
	}
	b.tab, b.wsURL = t.ID, t.WebSocketDebuggerURL
	return t.WebSocketDebuggerURL, nil
}

type cdpConn struct {
	c  *websocket.Conn
	id int
}

func (c *cdpConn) call(ctx context.Context, method string, params any, out any) error {
	c.id++
	msg, _ := json.Marshal(map[string]any{"id": c.id, "method": method, "params": params})
	if err := c.c.Write(ctx, websocket.MessageText, msg); err != nil {
		return err
	}
	for {
		_, data, err := c.c.Read(ctx)
		if err != nil {
			return err
		}
		var r struct {
			ID     int             `json:"id"`
			Result json.RawMessage `json:"result"`
			Error  *struct {
				Message string `json:"message"`
			} `json:"error"`
		}
		if json.Unmarshal(data, &r) != nil || r.ID != c.id {
			continue // an event
		}
		if r.Error != nil {
			return fmt.Errorf("%s: %s", method, r.Error.Message)
		}
		if out != nil {
			return json.Unmarshal(r.Result, out)
		}
		return nil
	}
}

// eval runs a JS expression and decodes its (JSON-able) value.
func (c *cdpConn) eval(ctx context.Context, js string, out any) error {
	var r struct {
		Result struct {
			Value json.RawMessage `json:"value"`
		} `json:"result"`
		ExceptionDetails *struct {
			Text string `json:"text"`
		} `json:"exceptionDetails"`
	}
	err := c.call(ctx, "Runtime.evaluate", map[string]any{
		"expression": js, "returnByValue": true, "awaitPromise": true,
	}, &r)
	if err != nil {
		return err
	}
	if r.ExceptionDetails != nil {
		return fmt.Errorf("page script failed: %s", r.ExceptionDetails.Text)
	}
	if out != nil && len(r.Result.Value) > 0 {
		return json.Unmarshal(r.Result.Value, out)
	}
	return nil
}

// Refused outright: buying, carts, payments and account pages.
var browserBlockedPath = regexp.MustCompile(
	`(?i)(^|/)(cart|checkout|buy|payments?|pay|orders?|wallet|gp/buy|gp/cart|gp/css|ap|` +
		`gz/cart|gz/checkout|myaccount|compras|comprar)(/|$)`,
)
var browserBlockedHost = regexp.MustCompile(
	`(?i)^(myaccount|checkout|pay|payments|mercadopago)\.|(^|\.)mercadopago\.`,
)

func publicAddr(ip net.IP) bool {
	cgnat := &net.IPNet{IP: net.IPv4(100, 64, 0, 0), Mask: net.CIDRMask(10, 32)}
	return !(ip == nil || ip.IsLoopback() || ip.IsPrivate() || ip.IsUnspecified() ||
		ip.IsLinkLocalUnicast() || ip.IsLinkLocalMulticast() || ip.IsMulticast() ||
		cgnat.Contains(ip))
}

// browserURL checks a URL before (and after) the browser goes there: public
// web only, so the hub's browser can't reach the LAN, the hub or DevTools.
func browserURL(ctx context.Context, raw string) (*url.URL, error) {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Hostname() == "" ||
		u.User != nil {
		return nil, fmt.Errorf("url must be a plain http or https URL")
	}
	if browserBlockedPath.MatchString(u.Path) || browserBlockedHost.MatchString(u.Hostname()) {
		return nil, fmt.Errorf("the shared browser only reads pages; carts, checkout, " +
			"payments and account pages are off limits")
	}
	ips, err := net.DefaultResolver.LookupIP(ctx, "ip", u.Hostname())
	if err != nil {
		return nil, fmt.Errorf("cannot resolve %s: %v", u.Hostname(), err)
	}
	for _, ip := range ips {
		if !publicAddr(ip) {
			return nil, fmt.Errorf("refusing a private or local network address")
		}
	}
	return u, nil
}

// A verification wall: stop, pause that site and hand it to the user.
var wallPattern = regexp.MustCompile(
	`(?i)account-verification|/captcha|validatecaptcha|robot check|` +
		`enter the characters you see|verifica que eres humano|are you a human|` +
		`just a moment\.\.\.|cf-chl|unusual traffic`,
)

var cfChallenge = regexp.MustCompile(`(?i)just a moment\.\.\.|verifying you are human`)

type pageState struct {
	Href  string `json:"href"`
	Title string `json:"title"`
	Head  string `json:"head"`
}

func siteKey(host string) string {
	host = strings.ToLower(host)
	for _, s := range []string{"mercadolibre", "amazon"} {
		if strings.Contains(host, s) {
			return s
		}
	}
	parts := strings.Split(host, ".")
	if len(parts) > 2 {
		return strings.Join(parts[len(parts)-2:], ".")
	}
	return host
}

// visit opens a URL in the agent tab like a person would: it waits its turn,
// keeps 7-15 s between page loads, lets the page settle, scrolls through it
// unevenly, then runs extract on the page.
func (h *Hub) visit(
	ctx context.Context,
	raw string,
	scrolls int,
	extract func(*cdpConn) error,
) error {
	u, err := browserURL(ctx, raw)
	if err != nil {
		return err
	}
	b := shared
	b.mu.Lock()
	defer b.mu.Unlock()
	site := siteKey(u.Hostname())
	if until, ok := b.paused[site]; ok && time.Now().Before(until) {
		return fmt.Errorf("%s asked for a human check; it is paused until %s. Ask the user to "+
			"open Scout in Switchboard (/scout/), solve it there, then try again",
			site, until.Format("15:04"))
	}
	if wait := time.Until(b.lastNav.Add(jitter(browserGapMin, browserGapMax))); wait > 0 {
		if err := sleep(ctx, wait); err != nil {
			return err
		}
	}
	ws, err := b.agentTab(h.cdpBase())
	if err != nil {
		return err
	}
	conn, _, err := websocket.Dial(ctx, ws, nil)
	if err != nil {
		b.tab = ""
		return fmt.Errorf("the shared browser tab is unavailable: %v", err)
	}
	defer conn.CloseNow()
	conn.SetReadLimit(32 << 20)
	c := &cdpConn{c: conn}
	b.lastNav = time.Now()
	if err := c.call(ctx, "Page.navigate", map[string]any{"url": u.String()}, nil); err != nil {
		return err
	}
	for i := 0; i < 40; i++ {
		var ready string
		if c.eval(ctx, "document.readyState", &ready) == nil && ready == "complete" {
			break
		}
		if err := sleep(ctx, 500*time.Millisecond); err != nil {
			return err
		}
	}
	if err := sleep(ctx, jitter(1500*time.Millisecond, 3*time.Second)); err != nil {
		return err
	}
	var st pageState
	if err := c.eval(ctx, `({href: location.href, title: document.title,
		head: (document.body ? document.body.innerText : "").slice(0, 600)})`, &st); err != nil {
		return err
	}
	final, err := url.Parse(st.Href)
	if err == nil && final.Hostname() != "" {
		if _, err := browserURL(ctx, st.Href); err != nil {
			c.call(ctx, "Page.navigate", map[string]any{"url": "about:blank"}, nil)
			return fmt.Errorf("the page redirected somewhere the browser won't read: %v", err)
		}
	}
	// A Cloudflare "Just a moment" check usually clears itself in a real
	// Chrome within a few seconds; give it that before calling it a wall.
	for i := 0; i < 8 && cfChallenge.MatchString(st.Title+" "+st.Head); i++ {
		if err := sleep(ctx, 2*time.Second); err != nil {
			return err
		}
		c.eval(ctx, `({href: location.href, title: document.title,
		head: (document.body ? document.body.innerText : "").slice(0, 600)})`, &st)
	}
	if wallPattern.MatchString(st.Href + " " + st.Title + " " + st.Head) {
		b.paused[site] = time.Now().Add(10 * time.Minute)
		return fmt.Errorf("%s showed a verification page (%s). Stopped and paused %s for 10 "+
			"minutes; ask the user to open Scout in Switchboard (/scout/) and solve it",
			site, st.Title, site)
	}
	for i := 0; i < scrolls; i++ {
		c.eval(ctx, fmt.Sprintf("window.scrollBy(0, %d)", 350+rand.IntN(550)), nil)
		if err := sleep(ctx, jitter(800*time.Millisecond, 2200*time.Millisecond)); err != nil {
			return err
		}
	}
	return extract(c)
}

func (h *Hub) browserFetch(raw json.RawMessage) (any, error) {
	var a struct {
		URL      string `json:"url"`
		Start    int    `json:"start"`
		MaxChars int    `json:"max_chars"`
	}
	if err := json.Unmarshal(raw, &a); err != nil {
		return nil, err
	}
	if a.MaxChars == 0 {
		a.MaxChars = 12000
	}
	a.MaxChars = min(max(a.MaxChars, 1000), 40000)
	a.Start = max(a.Start, 0)
	ctx, cancel := context.WithTimeout(context.Background(), 4*time.Minute)
	defer cancel()
	var page struct {
		Href  string `json:"href"`
		Title string `json:"title"`
		Text  string `json:"text"`
	}
	err := h.visit(ctx, a.URL, 1+rand.IntN(3), func(c *cdpConn) error {
		return c.eval(ctx, `({href: location.href, title: document.title,
			text: document.body ? document.body.innerText : ""})`, &page)
	})
	if err != nil {
		return nil, err
	}
	runes := []rune(strings.TrimSpace(page.Text))
	total := len(runes)
	start := min(a.Start, total)
	end := min(start+a.MaxChars, total)
	out := map[string]any{
		"url": page.Href, "title": page.Title, "total_chars": total,
		"text": string(runes[start:end]), "via": "shared browser",
	}
	if end < total {
		out["next_start"] = end
	}
	return out, nil
}

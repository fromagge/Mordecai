package node

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"runtime"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/coder/websocket"
	"github.com/example/switchboard/internal/proto"
)

// The live connection Slack's web client keeps open, opened the way the client opens it: the URL
// from client.getWebSocketURL, the client's query flags, the session cookie, and nothing sent but
// its ping every 10 seconds. Slack pushes new messages, reactions and read changes over it as they
// happen. The node uses it only to learn *that* something changed (channel and timestamps, never
// text) and whether it could notify (a DM, a mention of me, a reply in a thread I'm in), and tells
// the hub, which then asks the counts and the Activity feed *what*, at once instead of at its next
// poll. The hub turns it on per node (slack.live).

var (
	slackPingEvery  = 10 * time.Second // what the web client does
	slackQuietLimit = 45 * time.Second // no frame at all for this long: the connection is gone
)

// slackUserAgent is what Slack's web client sends from this kind of machine.
func slackUserAgent() string {
	switch runtime.GOOS {
	case "darwin":
		return "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) " +
			"AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36"
	case "windows":
		return "Mozilla/5.0 (Windows NT 10.0; Win64; x64) " +
			"AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36"
	}
	return "Mozilla/5.0 (X11; Linux x86_64) " +
		"AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36"
}

// slackLiveEvents are the socket events that can change what Mordecai shows or notifies.
var slackLiveEvents = map[string]bool{
	"message": true, "reaction_added": true, "reaction_removed": true, "desktop_notification": true,
	"channel_marked": true, "im_marked": true, "group_marked": true, "mpim_marked": true,
	"thread_marked": true, "update_thread_state": true, "im_close": true, "im_open": true,
	"channel_joined": true, "channel_left": true,
}

type slackLive struct {
	mu        sync.Mutex
	cancel    context.CancelFunc
	connected bool
	since     time.Time
	lastErr   string
	counts    map[string]int // events received, by type
}

func (l *slackLive) status() map[string]any {
	l.mu.Lock()
	defer l.mu.Unlock()
	out := map[string]any{
		"on":        l.cancel != nil,
		"connected": l.connected,
		"error":     l.lastErr,
		"events":    l.counts,
	}
	if !l.since.IsZero() {
		out["since"] = l.since.UTC().Format(time.RFC3339)
	}
	return out
}

// setLive starts or stops the live connection; changes go to the hub through send.
func (c *SlackConfig) setLive(on bool, send func(proto.Message)) {
	l := &c.live
	l.mu.Lock()
	defer l.mu.Unlock()
	if !on {
		if l.cancel != nil {
			l.cancel()
			l.cancel = nil
		}
		return
	}
	if l.cancel != nil {
		return
	}
	ctx, cancel := context.WithCancel(context.Background())
	l.cancel = cancel
	go c.liveLoop(ctx, send)
}

func (c *SlackConfig) liveLoop(ctx context.Context, send func(proto.Message)) {
	l := &c.live
	delay := time.Second
	for ctx.Err() == nil {
		began := time.Now()
		err := c.liveOnce(ctx, send)
		l.mu.Lock()
		l.connected = false
		if err != nil && ctx.Err() == nil {
			l.lastErr = err.Error()
		}
		l.mu.Unlock()
		send(
			proto.Message{Type: "slack.live", Event: proto.Raw(map[string]any{"connected": false})},
		)
		if time.Since(began) > time.Minute {
			delay = time.Second
		}
		select {
		case <-ctx.Done():
		case <-time.After(delay):
		}
		delay = min(delay*2, 5*time.Minute)
	}
}

// slackSocket is where to connect, from client.getWebSocketURL (valid for a week).
type slackSocket struct {
	url, fallback, gateway, enterprise, token, cookie string
	at                                                time.Time
	ttl                                               time.Duration
}

func (c *SlackConfig) socketURL(ctx context.Context) (slackSocket, error) {
	c.mu.Lock()
	s := c.socket
	c.mu.Unlock()
	if s.url != "" && time.Since(s.at) < s.ttl {
		return s, nil
	}
	creds, err := c.credentials()
	if err != nil {
		return s, err
	}
	var r struct {
		Primary  string `json:"primary_websocket_url"`
		Fallback string `json:"fallback_websocket_url"`
		Routing  string `json:"routing_context"`
		TTL      int    `json:"ttl_seconds"`
	}
	if err := c.callAt(ctx, true, "client.getWebSocketURL", url.Values{}, &r); err != nil {
		return s, err
	}
	if !strings.HasPrefix(r.Primary, "wss://") &&
		!(c.APIBase != "" && strings.HasPrefix(r.Primary, "ws://")) { // plain ws only in tests
		return s, fmt.Errorf("Slack gave no websocket URL")
	}
	var me struct {
		EnterpriseID string `json:"enterprise_id"`
	}
	c.call(ctx, "auth.test", url.Values{}, &me)
	s = slackSocket{
		url:        r.Primary,
		fallback:   r.Fallback,
		gateway:    r.Routing,
		enterprise: me.EnterpriseID,
		token:      creds.token,
		cookie:     creds.cookie,
		at:         time.Now(),
		ttl:        time.Duration(max(r.TTL, 3600)) * time.Second,
	}
	if creds.entToken != "" {
		// Enterprise Grid: the client connects org-wide, with the org session.
		s.token = creds.entToken
		if creds.entCookie != "" {
			s.cookie = creds.entCookie
		}
	}
	c.mu.Lock()
	c.socket = s
	c.mu.Unlock()
	return s, nil
}

func (s slackSocket) dialURL(base string) string {
	q := url.Values{}
	q.Set("token", s.token)
	q.Set("sync_desync", "1")
	q.Set("slack_client", "desktop")
	q.Set(
		"start_args",
		"?agent=client&org_wide_aware=true&eac_cache_ts=true&cache_ts=0&name_tagging=true"+
			"&only_self_subteams=true&connect_only=true&ms_latest=true",
	)
	q.Set("no_query_on_subscribe", "1")
	q.Set("flannel", "3")
	if s.gateway != "" {
		q.Set("gateway_server", s.gateway)
	}
	if s.enterprise != "" {
		q.Set("enterprise_id", s.enterprise)
	}
	q.Set("batch_presence_aware", "1")
	// Not lazy_channels: that makes Slack send only the channels the client subscribes to as they
	// scroll into view; Mordecai needs to hear about all of them.
	return strings.TrimSuffix(base, "/") + "/?" + q.Encode()
}

// liveOnce holds one connection until it drops.
func (c *SlackConfig) liveOnce(ctx context.Context, send func(proto.Message)) error {
	s, err := c.socketURL(ctx)
	if err != nil {
		return err
	}
	header := http.Header{"Origin": {"https://app.slack.com"}, "User-Agent": {slackUserAgent()}}
	if s.cookie != "" {
		header.Set("Cookie", "d="+s.cookie)
	}
	dctx, stop := context.WithTimeout(ctx, 20*time.Second)
	conn, resp, err := websocket.Dial(
		dctx,
		s.dialURL(s.url),
		&websocket.DialOptions{HTTPHeader: header},
	)
	if err != nil && s.fallback != "" {
		conn, resp, err = websocket.Dial(
			dctx,
			s.dialURL(s.fallback),
			&websocket.DialOptions{HTTPHeader: header},
		)
	}
	stop()
	if err != nil {
		if resp != nil && (resp.StatusCode == 401 || resp.StatusCode == 403) {
			c.mu.Lock()
			c.socket = slackSocket{} // ask for a new URL next time
			c.mu.Unlock()
		}
		// Never the dial error itself: it carries the URL, and the URL the token.
		if resp != nil {
			return fmt.Errorf("Slack live: connect failed (HTTP %d)", resp.StatusCode)
		}
		return fmt.Errorf("Slack live: connect failed")
	}
	me, _ := c.self(ctx)
	conn.SetReadLimit(8 << 20)
	defer conn.CloseNow()
	cctx, cancel := context.WithCancel(ctx)
	defer cancel()
	go func() {
		id := 0
		t := time.NewTicker(slackPingEvery)
		defer t.Stop()
		for {
			select {
			case <-cctx.Done():
				return
			case <-t.C:
				id++
				wctx, stop := context.WithTimeout(cctx, 10*time.Second)
				err := conn.Write(
					wctx,
					websocket.MessageText,
					[]byte(fmt.Sprintf(`{"type":"ping","id":%d}`, id)),
				)
				stop()
				if err != nil {
					cancel()
					return
				}
			}
		}
	}()
	for {
		rctx, stop := context.WithTimeout(cctx, slackQuietLimit)
		_, b, err := conn.Read(rctx)
		stop()
		if err != nil {
			return fmt.Errorf("Slack live: connection lost")
		}
		var ev struct {
			Type     string `json:"type"`
			Channel  any    `json:"channel"` // an ID, or an object on some events
			TS       string `json:"ts"`
			ThreadTS string `json:"thread_ts"`
			Subtype  string `json:"subtype"`
			User     string `json:"user"`
			Text     string `json:"text"`
			Item     struct {
				Channel string `json:"channel"`
			} `json:"item"`
			Message struct {
				ThreadTS   string   `json:"thread_ts"`
				ReplyUsers []string `json:"reply_users"`
			} `json:"message"`
		}
		if json.Unmarshal(b, &ev) != nil {
			continue
		}
		c.live.mu.Lock()
		if c.live.counts == nil {
			c.live.counts = map[string]int{}
		}
		c.live.counts[ev.Type]++
		c.live.mu.Unlock()
		switch {
		case ev.Type == "hello":
			c.live.mu.Lock()
			c.live.connected, c.live.since, c.live.lastErr = true, time.Now(), ""
			c.live.mu.Unlock()
			send(
				proto.Message{
					Type:  "slack.live",
					Event: proto.Raw(map[string]any{"connected": true}),
				},
			)
		case ev.Type == "goodbye":
			return fmt.Errorf("Slack live: server said goodbye")
		case slackLiveEvents[ev.Type]:
			channel, _ := ev.Channel.(string)
			if channel == "" {
				channel = ev.Item.Channel
			}
			thread := ev.ThreadTS
			if thread == "" {
				thread = ev.Message.ThreadTS
			}
			// A keyword in a conversation Slack wouldn't otherwise notify about is a notification
			// of its own.
			notify := slackMayNotify(ev.Type, channel, ev.User, ev.Text, ev.Message.ReplyUsers, me)
			keyword := !notify && ev.Type == "message" && ev.User != me && ev.Subtype == "" &&
				matchesKeyword(ev.Text, c.notifyPrefs(ctx).Keywords)
			send(
				proto.Message{
					Type: "slack.live",
					Event: proto.Raw(
						map[string]any{
							"kind":      ev.Type,
							"channel":   channel,
							"ts":        ev.TS,
							"thread_ts": thread,
							"notify":    notify || keyword,
							"keyword":   keyword,
							"mine":      me != "" && ev.User == me,
						},
					),
				},
			)
		}
	}
}

// slackMayNotify says whether an event may be something Slack notifies about: a message in a DM,
// one that mentions me (or @here, @channel, @everyone), a reply in a thread I'm in, or Slack's own
// desktop notification. My own messages never are.
func slackMayNotify(kind, channel, user, text string, replyUsers []string, me string) bool {
	switch {
	case kind == "desktop_notification":
		return true
	case kind != "message" || (me != "" && user == me):
		return false
	case strings.HasPrefix(channel, "D"):
		return true
	case me != "" && strings.Contains(text, "<@"+me+">"),
		strings.Contains(text, "<!here"),
		strings.Contains(text, "<!channel"),
		strings.Contains(text, "<!everyone"):
		return true
	}
	return me != "" && slices.Contains(replyUsers, me)
}

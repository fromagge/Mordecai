package node

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

type SlackConfig struct {
	EnvFile string `toml:"env_file" json:"-"`
	APIBase string `toml:"-"        json:"-"`

	mu     sync.Mutex
	users  map[string]slackUser
	selfID string
	// webRoute is the route web-client-only methods worked on (see callWeb).
	webRoute *slackRoute
	// countsVia is how client.counts works on this workspace: "" (plain), "web" (workspace route),
	// "team" (with team_id) or "none" (restricted everywhere, e.g. some Enterprise Grid orgs).
	countsVia string
	countsAt  time.Time // when countsVia was settled; a "none" verdict is re-checked after 10 minutes
	selfDM    string
	groups    map[string][]string
	// Persistent user/group cache (slack_unread.go).
	cachePath   string
	cacheLoaded bool
	userAt      map[string]time.Time
	savedAt     time.Time
	// Who the user @mentions most (slack_tags.go), persisted in the same cache file.
	tagged map[string]slackTag
	// The live connection (slack_live.go) and where it connects.
	live   slackLive
	socket slackSocket
	// Notification settings (slack_prefs.go).
	prefsCache slackPrefsCache
	// The workspace's people (slack_people.go), for finding someone to message.
	dir   []dirUser
	dirAt time.Time
	// The background crawl that fills dir: dirLoad is open while one runs, dirPartial holds the
	// pages read so far on a cold start, dirErr/dirFailAt the last failure.
	dirLoad    chan struct{}
	dirPartial []dirUser
	dirErr     error
	dirFailAt  time.Time
	// The custom emoji list (slack_emoji.go).
	emoji   map[string]string
	emojiAt time.Time
	// Who is online, per user (slack_presence.go).
	presence map[string]slackPresence
}

type slackUser struct {
	ID       string `json:"id"`
	Name     string `json:"name"`
	RealName string `json:"real_name"`
	Image48  string `json:"image_48,omitempty"`
}

type slackCreds struct{ token, cookie, host, team, entToken, entCookie string }

// Enterprise Grid sessions hold two tokens: the workspace's and the org's. These methods only
// answer
// to the org token (SLACK_ENTERPRISE_TOKEN); channel listing only to the workspace's (SLACK_TOKEN).
var slackEnterpriseMethods = map[string]bool{
	"activity.feed":              true,
	"client.counts":              true,
	"users.channelSections.list": true,
	"client.userBoot":            true,
	"client.getWebSocketURL":     true,
}

func (c *SlackConfig) validate() error {
	_, err := c.credentials()
	return err
}

func (c *SlackConfig) credentials() (slackCreds, error) {
	f, err := os.Open(Expand(c.EnvFile))
	if err != nil {
		return slackCreds{}, fmt.Errorf("cannot open Slack credential file")
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil || !info.Mode().IsRegular() || info.Mode().Perm() != 0600 {
		return slackCreds{}, fmt.Errorf(
			"Slack credential file must be a regular file with mode 0600",
		)
	}
	data, err := io.ReadAll(io.LimitReader(f, 1<<20))
	if err != nil {
		return slackCreds{}, fmt.Errorf("cannot read Slack credential file")
	}
	env := map[string]string{}
	for _, line := range strings.Split(string(data), "\n") {
		if strings.HasPrefix(strings.TrimSpace(line), "#") {
			continue
		}
		k, v, ok := strings.Cut(line, "=")
		if !ok {
			continue
		}
		env[strings.TrimSpace(k)] = strings.Trim(strings.TrimSpace(v), `"'`)
	}
	creds := slackCreds{
		token:     env["SLACK_TOKEN"],
		cookie:    env["SLACK_D_COOKIE"],
		host:      env["SLACK_HOST"],
		team:      env["SLACK_TEAM"],
		entToken:  env["SLACK_ENTERPRISE_TOKEN"],
		entCookie: env["SLACK_ENTERPRISE_D_COOKIE"],
	}
	if creds.token == "" {
		return slackCreds{}, fmt.Errorf("Slack credential file lacks SLACK_TOKEN")
	}
	return creds, nil
}

// slackFiles fetches files.slack.com: Slack may redirect within its own domains (Go drops the auth
// headers on any cross-site hop), never elsewhere.
var slackFiles = &http.Client{
	Timeout: 30 * time.Second,
	CheckRedirect: func(r *http.Request, via []*http.Request) error {
		if len(via) > 3 || !slackFileHost(r.URL) {
			return http.ErrUseLastResponse
		}
		return nil
	},
}

func slackFileHost(u *url.URL) bool {
	h := strings.ToLower(u.Hostname())
	return u.Scheme == "https" &&
		(h == "files.slack.com" ||
			strings.HasSuffix(h, ".slack-files.com") ||
			strings.HasSuffix(h, ".slack-edge.com"))
}

// slackImageTypes are the files slack.file hands back: images the browser renders, nothing that
// could run.
var slackImageTypes = map[string]bool{
	"image/png":  true,
	"image/jpeg": true,
	"image/gif":  true,
	"image/webp": true,
}

const slackFileMax = 12 << 20

// file fetches an image from files.slack.com with the session, for the hub to cache and serve.
func (c *SlackConfig) file(ctx context.Context, raw string) (any, error) {
	media, data, err := c.fetchFile(ctx, raw, slackFileMax)
	if err != nil {
		return nil, err
	}
	if !slackImageTypes[media] {
		return nil, fmt.Errorf("Slack file: not an image (%s)", media)
	}
	return map[string]any{"media_type": media, "data": data}, nil
}

// fetchFile downloads a files.slack.com file with the session.
func (c *SlackConfig) fetchFile(
	ctx context.Context,
	raw string,
	max int64,
) (string, []byte, error) {
	u, err := url.Parse(raw)
	if err == nil && strings.EqualFold(u.Hostname(), "files-origin.slack.com") {
		u.Host = "files.slack.com"
	}
	if err != nil || u.Scheme != "https" || strings.ToLower(u.Hostname()) != "files.slack.com" {
		return "", nil, fmt.Errorf("only files.slack.com URLs")
	}
	creds, err := c.credentials()
	if err != nil {
		return "", nil, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u.String(), nil)
	if err != nil {
		return "", nil, err
	}
	req.Header.Set("User-Agent", slackUserAgent())
	req.Header.Set("Authorization", "Bearer "+creds.token)
	if creds.cookie != "" {
		req.Header.Set("Cookie", "d="+creds.cookie)
	}
	resp, err := slackFiles.Do(req)
	if err != nil {
		return "", nil, fmt.Errorf("Slack file: request failed")
	}
	defer resp.Body.Close()
	media := strings.ToLower(
		strings.TrimSpace(strings.Split(resp.Header.Get("Content-Type"), ";")[0]),
	)
	if resp.StatusCode != http.StatusOK || media == "text/html" {
		// A login page (HTML) instead of the file means the session no longer opens files.
		return "", nil, fmt.Errorf("Slack file: HTTP %d %s", resp.StatusCode, media)
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, max+1))
	if err != nil {
		return "", nil, fmt.Errorf("Slack file: read failed")
	}
	if int64(len(data)) > max {
		return "", nil, fmt.Errorf("Slack file: larger than %d MB", max>>20)
	}
	return media, data, nil
}

var slackHTTP = &http.Client{
	Timeout:       15 * time.Second,
	CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
}

func (c *SlackConfig) call(ctx context.Context, method string, params url.Values, out any) error {
	return c.callAt(ctx, false, method, params, out)
}

func (c *SlackConfig) callAt(
	ctx context.Context,
	web bool,
	method string,
	params url.Values,
	out any,
) error {
	creds, err := c.credentials()
	if err != nil {
		return err
	}
	if slackEnterpriseMethods[method] && creds.entToken != "" {
		creds.token = creds.entToken
		if creds.entCookie != "" {
			creds.cookie = creds.entCookie
		}
	}
	if web {
		return c.callWeb(ctx, creds, method, params, out)
	}
	return c.do(ctx, creds, slackRoute{}, method, params, out)
}

// slackRoute is where a web-client-only method (activity.feed, sidebar sections) is sent: the
// workspace's host and the team (or Enterprise Grid org) Slack's web client routes it to.
type slackRoute struct{ host, team string }

// webRoutes lists where to try web-client-only methods: SLACK_HOST/SLACK_TEAM when the env file
// sets them, otherwise what auth.test says about the workspace (its URL, the Grid org, then the
// team), and
// last the plain API. Env files written without those two lines still get Activity and sections.
func (c *SlackConfig) webRoutes(ctx context.Context, creds slackCreds) []slackRoute {
	if creds.team != "" || creds.host != "" {
		return []slackRoute{{creds.host, creds.team}}
	}
	var me struct {
		URL          string `json:"url"`
		TeamID       string `json:"team_id"`
		EnterpriseID string `json:"enterprise_id"`
	}
	if c.do(ctx, creds, slackRoute{}, "auth.test", url.Values{}, &me) != nil {
		return []slackRoute{{}}
	}
	host := ""
	if u, err := url.Parse(me.URL); err == nil {
		host = u.Host
	}
	routes := []slackRoute{}
	for _, team := range []string{me.EnterpriseID, me.TeamID} {
		if team != "" {
			routes = append(routes, slackRoute{host, team})
		}
	}
	return append(routes, slackRoute{})
}

// callWeb sends a web-client-only method along the first route that works, remembering it.
func (c *SlackConfig) callWeb(
	ctx context.Context,
	creds slackCreds,
	method string,
	params url.Values,
	out any,
) error {
	c.mu.Lock()
	known := c.webRoute
	c.mu.Unlock()
	if known != nil {
		return c.do(ctx, creds, *known, method, params, out)
	}
	var err error
	for _, r := range c.webRoutes(ctx, creds) {
		try := url.Values{}
		for k, v := range params {
			try[k] = v
		}
		if err = c.do(ctx, creds, r, method, try, out); err == nil {
			c.mu.Lock()
			c.webRoute = &r
			c.mu.Unlock()
			return nil
		}
		if strings.Contains(err.Error(), "session expired") {
			return err
		}
	}
	return err
}

func (c *SlackConfig) do(
	ctx context.Context,
	creds slackCreds,
	route slackRoute,
	method string,
	params url.Values,
	out any,
) error {
	base := c.APIBase
	if base == "" {
		base = "https://slack.com/api"
		if route.host != "" {
			base = "https://" + route.host + "/api"
		}
	}
	if route.team != "" {
		params.Set("slack_route", route.team+":"+route.team)
		params.Set("_x_gantry", "true")
	}
	req, err := http.NewRequestWithContext(
		ctx,
		http.MethodPost,
		base+"/"+method,
		strings.NewReader(params.Encode()),
	)
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	req.Header.Set("User-Agent", slackUserAgent())
	req.Header.Set("Authorization", "Bearer "+creds.token)
	if creds.cookie != "" {
		req.Header.Set("Cookie", "d="+creds.cookie)
	}
	resp, err := slackHTTP.Do(req)
	if err != nil {
		return fmt.Errorf("Slack %s: request failed", method)
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(io.LimitReader(resp.Body, 16<<20))
	if err != nil {
		return fmt.Errorf("Slack %s: read failed", method)
	}
	var status struct {
		OK    bool   `json:"ok"`
		Error string `json:"error"`
	}
	if json.Unmarshal(body, &status) != nil {
		return fmt.Errorf("Slack %s: HTTP %d", method, resp.StatusCode)
	}
	if !status.OK {
		switch status.Error {
		case "invalid_auth", "not_authed", "token_expired", "token_revoked":
			return fmt.Errorf(
				"Slack session expired — refresh SLACK_TOKEN/SLACK_D_COOKIE in the Slack env file",
			)
		}
		return fmt.Errorf("Slack %s: %s", method, status.Error)
	}
	if out == nil {
		return nil
	}
	return json.Unmarshal(body, out)
}

func (c *SlackConfig) self(ctx context.Context) (user, dm string) {
	c.mu.Lock()
	user, dm = c.selfID, c.selfDM
	c.mu.Unlock()
	if dm != "" {
		return user, dm
	}
	var me struct {
		UserID string `json:"user_id"`
	}
	if c.call(ctx, "auth.test", url.Values{}, &me) != nil || me.UserID == "" {
		return "", ""
	}
	var r struct {
		Channel struct {
			ID string `json:"id"`
		} `json:"channel"`
	}
	if c.call(ctx, "conversations.open", url.Values{"users": {me.UserID}}, &r) != nil ||
		r.Channel.ID == "" {
		return me.UserID, ""
	}
	c.mu.Lock()
	c.selfID, c.selfDM = me.UserID, r.Channel.ID
	c.mu.Unlock()
	return me.UserID, r.Channel.ID
}

// withSelf flags the user's own DM and adds it when the listing missed it.
func (c *SlackConfig) withSelf(
	ctx context.Context,
	out []map[string]any,
	add bool,
) []map[string]any {
	user, dm := c.self(ctx)
	if dm == "" {
		return out
	}
	for _, ch := range out {
		if ch["id"] == dm {
			ch["self"] = true
			return out
		}
	}
	if !add {
		return out
	}
	u := c.user(ctx, user)
	return append(
		[]map[string]any{
			{
				"id":        dm,
				"name":      u.RealName,
				"kind":      "im",
				"topic":     "",
				"unread":    false,
				"mentions":  0,
				"latest":    "",
				"last_read": "",
				"self":      true,
				"image":     u.Image48,
			},
		},
		out...)
}

func (c *SlackConfig) user(ctx context.Context, id string) slackUser {
	c.mu.Lock()
	c.loadCache()
	if c.users == nil {
		c.users = map[string]slackUser{}
	}
	u, ok := c.users[id]
	c.mu.Unlock()
	if ok {
		return u
	}
	var r struct {
		User struct {
			ID       string `json:"id"`
			Name     string `json:"name"`
			RealName string `json:"real_name"`
			Profile  struct {
				Image48     string `json:"image_48"`
				DisplayName string `json:"display_name"`
				RealName    string `json:"real_name"`
			} `json:"profile"`
		} `json:"user"`
	}
	u = slackUser{ID: id, Name: id}
	if c.call(ctx, "users.info", url.Values{"user": {id}}, &r) == nil {
		u.Image48 = r.User.Profile.Image48
		u.Name = r.User.Name
		u.RealName = firstNonEmpty(
			r.User.Profile.DisplayName,
			r.User.RealName,
			r.User.Profile.RealName,
			r.User.Name,
		)
	}
	c.mu.Lock()
	c.users[id] = u
	if c.userAt == nil {
		c.userAt = map[string]time.Time{}
	}
	c.userAt[id] = time.Now()
	c.saveCacheLocked()
	c.mu.Unlock()
	return u
}

func firstNonEmpty(values ...string) string {
	for _, v := range values {
		if v != "" {
			return v
		}
	}
	return ""
}

var slackMention = regexp.MustCompile(`<@([A-Z0-9]+)(\|[^>]*)?>`)
var slackPermalink = regexp.MustCompile(`/archives/([A-Z0-9]+)/p(\d{10})(\d{6})`)

type slackParticipant struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	Image48 string `json:"image_48,omitempty"`
}

type slackMessage struct {
	UserImage   string             `json:"user_image,omitempty"`
	Edited      bool               `json:"edited,omitempty"`
	ReplyUsers  []slackParticipant `json:"reply_users,omitempty"`
	LatestReply string             `json:"latest_reply,omitempty"`
	Attachments []slackAttachment  `json:"attachments,omitempty"`
	TS          string             `json:"ts"`
	User        string             `json:"user"`
	UserName    string             `json:"user_name"`
	Text        string             `json:"text"`
	// Slack's text with mentions kept as <@U123|Name>, for editing.
	RawText    string          `json:"raw_text,omitempty"`
	ThreadTS   string          `json:"thread_ts,omitempty"`
	ReplyCount int             `json:"reply_count,omitempty"`
	Reactions  []slackReaction `json:"reactions,omitempty"`
	Files      []slackFile     `json:"files,omitempty"`
	BotName    string          `json:"bot_name,omitempty"`
	Blocks     json.RawMessage `json:"blocks,omitempty"`
	Subtype    string          `json:"subtype,omitempty"`
}
type slackReaction struct {
	Name  string `json:"name"`
	Count int    `json:"count"`
	Mine  bool   `json:"mine,omitempty"`
}
type rawSlackReaction struct {
	Name  string   `json:"name"`
	Count int      `json:"count"`
	Users []string `json:"users"`
}
type slackFile struct {
	ID         string `json:"id,omitempty"`
	Name       string `json:"name"`
	Mimetype   string `json:"mimetype"`
	Filetype   string `json:"filetype,omitempty"`
	PrettyType string `json:"pretty_type,omitempty"`
	Size       int64  `json:"size"`
	Permalink  string `json:"permalink"`
	// Images and videos: Slack's thumbnails and sizes, fetched through slack.file (files.slack.com
	// needs the session).
	URLPrivate  string `json:"url_private,omitempty"`
	Thumb360    string `json:"thumb_360,omitempty"`
	Thumb360W   int    `json:"thumb_360_w,omitempty"`
	Thumb360H   int    `json:"thumb_360_h,omitempty"`
	Thumb720    string `json:"thumb_720,omitempty"`
	Thumb720W   int    `json:"thumb_720_w,omitempty"`
	Thumb720H   int    `json:"thumb_720_h,omitempty"`
	Thumb1024   string `json:"thumb_1024,omitempty"`
	OriginalW   int    `json:"original_w,omitempty"`
	OriginalH   int    `json:"original_h,omitempty"`
	ThumbVideo  string `json:"thumb_video,omitempty"`
	ThumbVideoW int    `json:"thumb_video_w,omitempty"`
	ThumbVideoH int    `json:"thumb_video_h,omitempty"`
	DurationMS  int64  `json:"duration_ms,omitempty"`
}

type slackAttachment struct {
	Title       string `json:"title"`
	TitleLink   string `json:"title_link,omitempty"`
	Text        string `json:"text,omitempty"`
	ServiceName string `json:"service_name,omitempty"`
	ServiceIcon string `json:"service_icon,omitempty"`
	Pretext     string `json:"pretext,omitempty"`
	Footer      string `json:"footer,omitempty"`
	FooterIcon  string `json:"footer_icon,omitempty"`
	Color       string `json:"color,omitempty"`
	AuthorName  string `json:"author_name,omitempty"`
	AuthorIcon  string `json:"author_icon,omitempty"`
	ImageURL    string `json:"image_url,omitempty"`
	ThumbURL    string `json:"thumb_url,omitempty"`
	FromURL     string `json:"from_url,omitempty"`
	Fields      []struct {
		Title string `json:"title"`
		Value string `json:"value"`
		Short bool   `json:"short,omitempty"`
	} `json:"fields,omitempty"`
	// Block Kit content (Slack Lists items, app unfurls), passed through with
	// user ids resolved to names; see withUserNames.
	Blocks json.RawMessage `json:"blocks,omitempty"`
	// Record is the Slack Lists row an "Item in <list>" card points at; Slack
	// sends only the title, so the node looks the row up (slack_listcards.go).
	Record *slackListRecord `json:"record,omitempty"`
}

// slackChannelRef is an {id,name} object in search results but a bare channel
// ID string on some history/thread messages.
type slackChannelRef struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

func (c *slackChannelRef) UnmarshalJSON(b []byte) error {
	if len(b) > 0 && b[0] == '"' {
		return json.Unmarshal(b, &c.ID)
	}
	type plain slackChannelRef
	return json.Unmarshal(b, (*plain)(c))
}

type rawSlackMessage struct {
	Blocks json.RawMessage `json:"blocks"`
	Edited *struct {
		TS string `json:"ts"`
	} `json:"edited"`
	ReplyUsers  []string           `json:"reply_users"`
	LatestReply string             `json:"latest_reply"`
	Attachments []slackAttachment  `json:"attachments"`
	TS          string             `json:"ts"`
	User        string             `json:"user"`
	Username    string             `json:"username"`
	BotID       string             `json:"bot_id"`
	Text        string             `json:"text"`
	ThreadTS    string             `json:"thread_ts"`
	ReplyCount  int                `json:"reply_count"`
	Subtype     string             `json:"subtype"`
	Reactions   []rawSlackReaction `json:"reactions"`
	Files       []slackFile        `json:"files"`
	Channel     slackChannelRef    `json:"channel"`
	Permalink   string             `json:"permalink"`
}

func (c *SlackConfig) normalize(ctx context.Context, raw []rawSlackMessage) []slackMessage {
	out := make([]slackMessage, 0, len(raw))
	me := ""
	for _, m := range raw {
		if len(m.Reactions) > 0 {
			me, _ = c.self(ctx)
			break
		}
	}
	for _, m := range raw {
		msg := slackMessage{
			TS:         m.TS,
			User:       m.User,
			Text:       m.Text,
			ThreadTS:   m.ThreadTS,
			ReplyCount: m.ReplyCount,
			Files:      m.Files,
			Subtype:    m.Subtype,
		}
		for _, r := range m.Reactions {
			msg.Reactions = append(
				msg.Reactions,
				slackReaction{
					Name:  r.Name,
					Count: r.Count,
					Mine:  me != "" && slices.Contains(r.Users, me),
				},
			)
		}
		msg.Edited = m.Edited != nil
		msg.LatestReply = m.LatestReply
		msg.Attachments = m.Attachments
		for i := range msg.Attachments {
			a := &msg.Attachments[i]
			a.Record = c.listCard(ctx, a.FromURL, a.TitleLink)
			a.Text, a.Pretext = c.mentions(ctx, a.Text), c.mentions(ctx, a.Pretext)
			for j := range a.Fields {
				a.Fields[j].Value = c.mentions(ctx, a.Fields[j].Value)
			}
			if len(a.Blocks) > 64<<10 {
				a.Blocks = nil
			} else if len(a.Blocks) > 0 {
				a.Blocks = c.withUserNames(ctx, a.Blocks)
			}
		}
		if len(m.Blocks) > 0 && len(m.Blocks) <= 64<<10 && blocksWorthKeeping(m.Blocks) {
			msg.Blocks = c.withUserNames(ctx, m.Blocks)
		}
		for _, id := range m.ReplyUsers {
			u := c.user(ctx, id)
			msg.ReplyUsers = append(
				msg.ReplyUsers,
				slackParticipant{ID: id, Name: u.RealName, Image48: u.Image48},
			)
		}
		if m.User != "" {
			u := c.user(ctx, m.User)
			msg.UserName = u.RealName
			msg.UserImage = u.Image48
		} else {
			msg.BotName = firstNonEmpty(m.Username, m.BotID, "bot")
			msg.UserName = msg.BotName
		}
		msg.Text = c.mentions(ctx, m.Text)
		if msg.Text != m.Text {
			msg.RawText = c.labelMentions(ctx, m.Text)
		}
		out = append(out, msg)
	}
	return out
}

// searchHits shapes search.messages matches. Search omits thread_ts, but a
// reply's permalink carries it, and the thread pane needs the root ts.
func (c *SlackConfig) searchHits(ctx context.Context, matches []rawSlackMessage) []map[string]any {
	for i := range matches {
		if matches[i].ThreadTS == "" {
			if u, err := url.Parse(matches[i].Permalink); err == nil {
				matches[i].ThreadTS = u.Query().Get("thread_ts")
			}
		}
	}
	out := []map[string]any{}
	for i, m := range c.normalize(ctx, matches) {
		raw := matches[i]
		out = append(
			out,
			map[string]any{
				"message":      m,
				"channel":      raw.Channel.ID,
				"channel_name": raw.Channel.Name,
				"permalink":    raw.Permalink,
			},
		)
	}
	return out
}

type slackCount struct {
	LastRead     string `json:"last_read"`
	ID           string `json:"id"`
	HasUnreads   bool   `json:"has_unreads"`
	MentionCount int    `json:"mention_count"`
	Latest       string `json:"latest"`
}

// clientCounts calls client.counts the way this workspace allows. Enterprise Grid workspaces can
// answer team_is_restricted to the plain call; Slack's web client routes it to the workspace
// (slack_route) or
// names the team. Whatever works is remembered; if nothing does, it reports errCountsRestricted.
func (c *SlackConfig) clientCounts(ctx context.Context, out any) error {
	c.mu.Lock()
	via := c.countsVia
	if via == "none" && time.Since(c.countsAt) > 10*time.Minute {
		via, c.countsVia = "", ""
	}
	c.mu.Unlock()
	try := func(v string) error {
		switch v {
		case "web":
			return c.callAt(ctx, true, "client.counts", url.Values{}, out)
		case "team":
			var me struct {
				TeamID string `json:"team_id"`
			}
			if err := c.call(ctx, "auth.test", url.Values{}, &me); err != nil || me.TeamID == "" {
				return errCountsRestricted
			}
			return c.call(ctx, "client.counts", url.Values{"team_id": {me.TeamID}}, out)
		case "none":
			return errCountsRestricted
		}
		return c.call(ctx, "client.counts", url.Values{}, out)
	}
	if via != "" {
		return try(via)
	}
	var err error
	for _, v := range []string{"", "web", "team"} {
		if err = try(v); err == nil || !strings.Contains(err.Error(), "restricted") {
			if err == nil {
				c.mu.Lock()
				c.countsVia, c.countsAt = v, time.Now()
				c.mu.Unlock()
			}
			return err
		}
	}
	c.mu.Lock()
	c.countsVia, c.countsAt = "none", time.Now()
	c.mu.Unlock()
	return errCountsRestricted
}

var errCountsRestricted = fmt.Errorf("Slack client.counts: restricted on this workspace")

func (c *SlackConfig) counts(ctx context.Context) map[string]slackCount {
	var counts struct {
		Channels []slackCount `json:"channels"`
		IMs      []slackCount `json:"ims"`
		MPIMs    []slackCount `json:"mpims"`
	}
	c.clientCounts(ctx, &counts)
	byID := map[string]slackCount{}
	for _, list := range [][]slackCount{counts.Channels, counts.IMs, counts.MPIMs} {
		for _, x := range list {
			byID[x.ID] = x
		}
	}
	return byID
}

// starred reads the sidebar's Starred section; workspaces without sidebar
// sections still list stars in client.userBoot.
func (c *SlackConfig) starred(ctx context.Context) map[string]bool {
	ids := map[string]bool{}
	var sections struct {
		Sections []struct {
			Type string `json:"type"`
			Page struct {
				IDs []string `json:"channel_ids"`
			} `json:"channel_ids_page"`
		} `json:"channel_sections"`
	}
	if c.callAt(ctx, true, "users.channelSections.list", url.Values{}, &sections) == nil {
		for _, s := range sections.Sections {
			if s.Type == "stars" {
				for _, id := range s.Page.IDs {
					ids[id] = true
				}
			}
		}
		if len(ids) > 0 {
			return ids
		}
	}
	var boot struct {
		Starred []string `json:"starred"`
	}
	if c.call(ctx, "client.userBoot", url.Values{}, &boot) == nil {
		for _, id := range boot.Starred {
			ids[id] = true
		}
	}
	return ids
}

func (c *SlackConfig) bootChannels(ctx context.Context) (any, error) {
	type conv struct {
		LastRead  string `json:"last_read"`
		ID        string `json:"id"`
		Name      string `json:"name"`
		User      string `json:"user"`
		IsPrivate bool   `json:"is_private"`
		IsMpim    bool   `json:"is_mpim"`
		IsIM      bool   `json:"is_im"`
		Archived  bool   `json:"is_archived"`
		Topic     struct {
			Value string `json:"value"`
		} `json:"topic"`
	}
	var boot struct {
		Channels []conv   `json:"channels"`
		IMs      []conv   `json:"ims"`
		Starred  []string `json:"starred"`
	}
	if err := c.call(ctx, "client.userBoot", url.Values{}, &boot); err != nil {
		return nil, err
	}
	byID := c.counts(ctx)
	starred := map[string]bool{}
	for _, id := range boot.Starred {
		starred[id] = true
	}
	out := []map[string]any{}
	for _, ch := range append(boot.Channels, boot.IMs...) {
		if ch.Archived {
			continue
		}
		kind, name, image := "channel", ch.Name, ""
		switch {
		case ch.IsIM:
			kind, name, image = "im", c.user(ctx, ch.User).RealName, c.user(ctx, ch.User).Image48
		case ch.IsMpim:
			kind = "mpim"
		case ch.IsPrivate:
			kind = "private"
		}
		n := byID[ch.ID]
		out = append(
			out,
			map[string]any{
				"id":        ch.ID,
				"name":      name,
				"kind":      kind,
				"topic":     ch.Topic.Value,
				"unread":    n.HasUnreads,
				"mentions":  n.MentionCount,
				"latest":    n.Latest,
				"last_read": firstNonEmpty(n.LastRead, ch.LastRead),
				"starred":   starred[ch.ID],
				"image":     image,
			},
		)
	}
	sort.SliceStable(
		out,
		func(i, j int) bool { return out[i]["latest"].(string) > out[j]["latest"].(string) },
	)
	return map[string]any{"channels": c.withGroups(ctx, c.withSelf(ctx, out, true))}, nil
}

var (
	slackChannelID = regexp.MustCompile(`^[CDG][A-Z0-9]{1,20}$`)
	slackTS        = regexp.MustCompile(`^\d{9,11}\.\d{1,6}$`)
	slackEmojiName = regexp.MustCompile(`^[a-z0-9_+'-]{1,64}(::skin-tone-[2-6])?$`)
)

// slackTSAfterOrEqual compares Slack timestamps ("seconds.micros") numerically.
func slackTSAfterOrEqual(a, b string) bool {
	x, err1 := strconv.ParseFloat(a, 64)
	y, err2 := strconv.ParseFloat(b, 64)
	return err1 == nil && err2 == nil && x >= y
}

func (n *Node) slackRPC(ctx context.Context, method string, raw json.RawMessage) (any, error) {
	c := n.Config.Slack
	if c == nil {
		return nil, fmt.Errorf("Slack is not configured on this node")
	}
	if c.cachePath == "" && c.EnvFile != "" {
		// Beside the credentials it belongs to: per workspace, and private (0600) like them.
		c.mu.Lock()
		c.cachePath = Expand(c.EnvFile) + ".cache.json"
		c.mu.Unlock()
	}
	switch method {
	case "slack.live":
		// The hub turns the live connection on or off; it answers with the connection's state.
		var p struct {
			On bool `json:"on"`
		}
		json.Unmarshal(raw, &p)
		c.setLive(p.On, n.toHub)
		return c.live.status(), nil
	case "slack.live_status":
		return c.live.status(), nil
	}
	var p struct {
		Channel   string   `json:"channel"`
		TS        string   `json:"ts"`
		ThreadTS  string   `json:"thread_ts"`
		Permalink string   `json:"permalink"`
		Broadcast bool     `json:"broadcast"` // a thread reply also sent to the channel
		URL       string   `json:"url"`
		Refresh   bool     `json:"refresh"` // slack.emoji: skip the cached list
		Query     string   `json:"query"`
		Text      string   `json:"text"`
		IDOrName  string   `json:"id_or_name"`
		Top       bool     `json:"top"`
		Cursor    string   `json:"cursor"`
		Latest    string   `json:"latest"`
		Limit     int      `json:"limit"`
		Count     int      `json:"count"`
		Types     string   `json:"types"`
		Name      string   `json:"name"`
		Remove    bool     `json:"remove"`
		User      string   `json:"user"`
		IDs       []string `json:"ids"` // slack.presence
	}
	if len(raw) > 0 && json.Unmarshal(raw, &p) != nil {
		return nil, fmt.Errorf("invalid params")
	}
	limit := func(v, def, max int) string {
		if v <= 0 {
			v = def
		}
		return strconv.Itoa(min(v, max))
	}
	switch method {
	case "slack.unread":
		return c.unread(ctx)
	case "slack.file":
		return c.file(ctx, p.URL)
	case "slack.emoji":
		// Workspace custom emoji: name -> image URL, or "alias:other" for aliases.
		emoji, err := c.emojiList(ctx, p.Refresh)
		if err != nil {
			return nil, err
		}
		return map[string]any{"emoji": emoji}, nil
	case "slack.channels":
		types := p.Types
		if types == "" {
			types = "public_channel,private_channel,mpim,im"
		}
		type conv struct {
			LastRead   string `json:"last_read"`
			ID         string `json:"id"`
			Name       string `json:"name"`
			IsChannel  bool   `json:"is_channel"`
			IsPrivate  bool   `json:"is_private"`
			IsIM       bool   `json:"is_im"`
			IsMpim     bool   `json:"is_mpim"`
			IsArchived bool   `json:"is_archived"`
			User       string `json:"user"`
			Updated    int64  `json:"updated"`
			Topic      struct {
				Value string `json:"value"`
			} `json:"topic"`
		}
		// A first call (no cursor) reads every page: a big workspace lists hundreds of DMs, and the
		// recent ones can come on any page. An explicit cursor still gets just that page.
		var convs []conv
		cursor, next := p.Cursor, ""
		for page := 0; page < slackChannelPages; page++ {
			var r struct {
				Channels []conv `json:"channels"`
				Meta     struct {
					Next string `json:"next_cursor"`
				} `json:"response_metadata"`
			}
			params := url.Values{
				"types":            {types},
				"exclude_archived": {"true"},
				"limit":            {limit(p.Limit, 200, 1000)},
			}
			if p.Cursor == "" && p.Limit <= 0 {
				params.Set("limit", "1000")
			}
			if cursor != "" {
				params.Set("cursor", cursor)
			}
			if err := c.call(ctx, "users.conversations", params, &r); err != nil {
				if page > 0 {
					break // keep what the earlier pages gave
				}
				if strings.Contains(err.Error(), "enterprise_is_restricted") {
					return c.bootChannels(ctx)
				}
				return nil, err
			}
			convs = append(convs, r.Channels...)
			next = r.Meta.Next
			if p.Cursor != "" || next == "" {
				break
			}
			cursor = next
		}
		byID := c.counts(ctx)
		starred := c.starred(ctx)
		// Like Slack's sidebar, DMs are the recent ones: unread, starred or among the newest few
		// dozen.
		// Older ones are reached by searching people, so their names aren't looked up one by one.
		var dms []conv
		for _, ch := range convs {
			if ch.IsIM || ch.IsMpim {
				dms = append(dms, ch)
			}
		}
		sort.SliceStable(
			dms,
			func(i, j int) bool {
				return slackTSNum(byID[dms[i].ID].Latest) > slackTSNum(byID[dms[j].ID].Latest)
			},
		)
		keepDM := map[string]bool{}
		for i, ch := range dms {
			n := byID[ch.ID]
			if i < slackRecentDMs || n.HasUnreads || n.MentionCount > 0 || starred[ch.ID] {
				keepDM[ch.ID] = true
			}
		}
		out := []map[string]any{}
		for _, ch := range convs {
			if (ch.IsIM || ch.IsMpim) && !keepDM[ch.ID] {
				continue
			}
			kind := "channel"
			name := ch.Name
			image := ""
			switch {
			case ch.IsIM:
				kind = "im"
				name = c.user(ctx, ch.User).RealName
				image = c.user(ctx, ch.User).Image48
			case ch.IsMpim:
				kind = "mpim"
			case ch.IsPrivate:
				kind = "private"
			}
			n := byID[ch.ID]
			out = append(
				out,
				map[string]any{
					"id":        ch.ID,
					"name":      name,
					"kind":      kind,
					"topic":     ch.Topic.Value,
					"updated":   ch.Updated,
					"unread":    n.HasUnreads,
					"mentions":  n.MentionCount,
					"latest":    n.Latest,
					"last_read": firstNonEmpty(n.LastRead, ch.LastRead),
					"starred":   starred[ch.ID],
					"image":     image,
					"user":      ch.User,
				},
			)
		}
		sort.SliceStable(
			out,
			func(i, j int) bool { return out[i]["name"].(string) < out[j]["name"].(string) },
		)
		if p.Cursor == "" {
			next = ""
		}
		return map[string]any{
			"channels":    c.withGroups(ctx, c.withSelf(ctx, out, p.Cursor == "")),
			"next_cursor": next,
		}, nil
	case "slack.open":
		// Opens (or starts) the DM with one person, like picking them in Slack's "New message".
		if !regexp.MustCompile(`^[UW][A-Z0-9]+$`).MatchString(p.User) {
			return nil, fmt.Errorf("user is required")
		}
		var r struct {
			Channel struct {
				ID string `json:"id"`
			} `json:"channel"`
		}
		if err := c.call(
			ctx, "conversations.open", url.Values{"users": {p.User}, "return_im": {"true"}}, &r,
		); err != nil {
			return nil, err
		}
		if r.Channel.ID == "" {
			return nil, fmt.Errorf("Slack didn't open a DM")
		}
		u := c.user(ctx, p.User)
		n := c.counts(ctx)[r.Channel.ID]
		return map[string]any{
			"channel": map[string]any{
				"id":        r.Channel.ID,
				"name":      u.RealName,
				"kind":      "im",
				"topic":     "",
				"unread":    n.HasUnreads,
				"mentions":  n.MentionCount,
				"latest":    n.Latest,
				"last_read": n.LastRead,
				"starred":   false,
				"image":     u.Image48,
				"user":      p.User,
			},
		}, nil
	case "slack.history":
		if p.Channel == "" {
			return nil, fmt.Errorf("channel is required")
		}
		var r struct {
			Messages []rawSlackMessage `json:"messages"`
			HasMore  bool              `json:"has_more"`
			Meta     struct {
				Next string `json:"next_cursor"`
			} `json:"response_metadata"`
		}
		params := url.Values{"channel": {p.Channel}, "limit": {limit(p.Limit, 50, 200)}}
		if p.Cursor != "" {
			params.Set("cursor", p.Cursor)
		}
		if p.Latest != "" {
			params.Set("latest", p.Latest)
		}
		if err := c.call(ctx, "conversations.history", params, &r); err != nil {
			return nil, err
		}
		return map[string]any{
			"messages":    c.normalize(ctx, r.Messages),
			"next_cursor": r.Meta.Next,
			"has_more":    r.HasMore,
		}, nil
	case "slack.thread", "slack.read":
		channel, ts := p.Channel, p.TS
		if method == "slack.read" {
			m := slackPermalink.FindStringSubmatch(p.Permalink)
			if m == nil {
				return nil, fmt.Errorf("not a Slack message permalink")
			}
			channel, ts = m[1], m[2]+"."+m[3]
			if u, err := url.Parse(p.Permalink); err == nil && u.Query().Get("thread_ts") != "" {
				ts = u.Query().Get("thread_ts")
			}
		}
		if channel == "" || ts == "" {
			return nil, fmt.Errorf("channel and ts are required")
		}
		var r struct {
			Messages []rawSlackMessage `json:"messages"`
		}
		if err := c.call(
			ctx, "conversations.replies", url.Values{"channel": {channel}, "ts": {ts}, "limit": {"200"}}, &r,
		); err != nil {
			return nil, err
		}
		return map[string]any{
			"channel":  channel,
			"ts":       ts,
			"messages": c.normalize(ctx, r.Messages),
		}, nil
	case "slack.search":
		if strings.TrimSpace(p.Query) == "" {
			return map[string]any{"messages": []any{}}, nil
		}
		var r struct {
			Messages struct {
				Matches []rawSlackMessage `json:"matches"`
				Total   int               `json:"total"`
			} `json:"messages"`
		}
		if err := c.call(
			ctx,
			"search.messages",
			url.Values{"query": {p.Query}, "count": {limit(p.Count, 20, 100)}, "sort": {"timestamp"}},
			&r,
		); err != nil {
			return nil, err
		}
		return map[string]any{
			"messages": c.searchHits(ctx, r.Messages.Matches),
			"total":    r.Messages.Total,
		}, nil
	case "slack.presence":
		return map[string]any{"presence": c.presenceOf(ctx, p.IDs)}, nil
	case "slack.user":
		if p.Top && strings.TrimSpace(p.IDOrName) == "" {
			return map[string]any{"users": c.topTagged(ctx, 6)}, nil
		}
		q := strings.TrimPrefix(strings.TrimSpace(p.IDOrName), "@")
		if q == "" {
			return nil, fmt.Errorf("id_or_name is required")
		}
		if regexp.MustCompile(`^[UW][A-Z0-9]+$`).MatchString(q) {
			return c.user(ctx, q), nil
		}
		members, complete, err := c.directory(ctx)
		if err != nil {
			return nil, err
		}
		matches := c.searchPeople(members, q)
		if !complete {
			// Only the pages read so far: what matched is real, but no match isn't an answer yet.
			if len(matches) == 0 {
				return nil, errDirLoading
			}
			return map[string]any{"users": matches, "partial": true}, nil
		}
		return map[string]any{"users": matches}, nil
	case "slack.mentions":
		var me struct {
			UserID string `json:"user_id"`
		}
		if err := c.call(ctx, "auth.test", url.Values{}, &me); err != nil {
			return nil, err
		}
		var r struct {
			Messages struct {
				Matches []rawSlackMessage `json:"matches"`
			} `json:"messages"`
		}
		if err := c.call(
			ctx,
			"search.messages",
			url.Values{
				"query":    {"<@" + me.UserID + ">"},
				"count":    {limit(p.Count, 30, 100)},
				"sort":     {"timestamp"},
				"sort_dir": {"desc"},
			},
			&r,
		); err != nil {
			return nil, err
		}
		return map[string]any{
			"messages": c.searchHits(ctx, r.Messages.Matches),
			"user_id":  me.UserID,
		}, nil
	case "slack.activity":
		return c.activity(ctx, p.Limit, p.Cursor)
	case "slack.list":
		return c.listRecords(ctx, p.Channel, p.Cursor, p.Limit)
	case "slack.permalink":
		var r struct {
			Permalink string `json:"permalink"`
		}
		if err := c.call(
			ctx, "chat.getPermalink", url.Values{"channel": {p.Channel}, "message_ts": {p.TS}}, &r,
		); err != nil {
			var me struct {
				URL string `json:"url"`
			}
			if aerr := c.call(ctx, "auth.test", url.Values{}, &me); aerr != nil || me.URL == "" ||
				p.Channel == "" ||
				p.TS == "" {
				return nil, err
			}
			r.Permalink = buildPermalink(me.URL, p.Channel, p.TS)
		}
		return map[string]string{"permalink": r.Permalink}, nil
	case "slack.react":
		// Adds (or with remove, takes back) my emoji reaction on a message.
		if !slackChannelID.MatchString(p.Channel) || !slackTS.MatchString(p.TS) ||
			!slackEmojiName.MatchString(p.Name) {
			return nil, fmt.Errorf("channel, ts and an emoji name are required")
		}
		call := "reactions.add"
		if p.Remove {
			call = "reactions.remove"
		}
		err := c.call(
			ctx,
			call,
			url.Values{"channel": {p.Channel}, "timestamp": {p.TS}, "name": {p.Name}},
			nil,
		)
		if err != nil &&
			(strings.Contains(err.Error(), "already_reacted") ||
				strings.Contains(err.Error(), "no_reaction")) {
			err = nil
		}
		return map[string]bool{"ok": err == nil}, err
	case "slack.theme":
		// The user's Slack theme (account-wide): the new client's ia_theme (primary,
		// highlight1/2, important colors) or a legacy custom sidebar theme. Light or
		// dark mode is a per-device Slack setting, so the web follows the system.
		var r struct {
			Prefs struct {
				IATheme      string `json:"ia_theme"`
				SidebarTheme string `json:"sidebar_theme"`
				Custom       string `json:"sidebar_theme_custom_values"`
			} `json:"prefs"`
		}
		if err := c.call(ctx, "users.prefs.get", url.Values{}, &r); err != nil {
			return nil, err
		}
		out := map[string]any{"sidebar_theme": r.Prefs.SidebarTheme}
		var ia, custom map[string]any
		if json.Unmarshal([]byte(r.Prefs.IATheme), &ia) == nil {
			out["ia_theme"] = ia
		}
		if json.Unmarshal([]byte(r.Prefs.Custom), &custom) == nil {
			out["custom"] = custom
		}
		return out, nil
	case "slack.delete":
		// Deletes one of my own messages (Slack refuses anyone else's).
		if !slackChannelID.MatchString(p.Channel) || !slackTS.MatchString(p.TS) {
			return nil, fmt.Errorf("channel and ts are required")
		}
		if err := c.call(
			ctx, "chat.delete", url.Values{"channel": {p.Channel}, "ts": {p.TS}}, nil,
		); err != nil {
			return nil, err
		}
		return map[string]bool{"ok": true}, nil
	case "slack.edit":
		// Edits one of my own messages (Slack refuses anyone else's).
		if !slackChannelID.MatchString(p.Channel) || !slackTS.MatchString(p.TS) ||
			strings.TrimSpace(p.Text) == "" {
			return nil, fmt.Errorf("channel, ts and text are required")
		}
		if err := c.call(
			ctx, "chat.update", url.Values{"channel": {p.Channel}, "ts": {p.TS}, "text": {p.Text}}, nil,
		); err != nil {
			return nil, err
		}
		c.countTags(p.Text)
		return map[string]bool{"ok": true}, nil
	case "slack.mark":
		// Marks a conversation read up to ts, like opening it in Slack.
		if !slackChannelID.MatchString(p.Channel) || !slackTS.MatchString(p.TS) {
			return nil, fmt.Errorf("channel and ts are required")
		}
		if p.ThreadTS != "" {
			// A thread: Slack's own thread read marker (what opening a thread in Slack does), which
			// also
			// clears its mention from the counts.
			if !slackTS.MatchString(p.ThreadTS) {
				return nil, fmt.Errorf("thread_ts is invalid")
			}
			if err := c.callAt(
				ctx,
				true,
				"subscriptions.thread.mark",
				url.Values{"channel": {p.Channel}, "thread_ts": {p.ThreadTS}, "ts": {p.TS}, "read": {"1"}},
				nil,
			); err != nil {
				return nil, err
			}
			return map[string]bool{"ok": true}, nil
		}
		// Never move the read position back (an older notification marked read after newer messages
		// were seen).
		var info struct {
			Channel struct {
				LastRead string `json:"last_read"`
			} `json:"channel"`
		}
		if c.call(ctx, "conversations.info", url.Values{"channel": {p.Channel}}, &info) == nil &&
			slackTSAfterOrEqual(info.Channel.LastRead, p.TS) {
			return map[string]bool{"ok": true}, nil
		}
		if err := c.call(
			ctx, "conversations.mark", url.Values{"channel": {p.Channel}, "ts": {p.TS}}, nil,
		); err != nil {
			return nil, err
		}
		return map[string]bool{"ok": true}, nil
	case "slack.post":
		if p.Channel == "" || strings.TrimSpace(p.Text) == "" {
			return nil, fmt.Errorf("channel and text are required")
		}
		params := url.Values{"channel": {p.Channel}, "text": {p.Text}}
		if p.ThreadTS != "" {
			params.Set("thread_ts", p.ThreadTS)
			if p.Broadcast {
				params.Set("reply_broadcast", "true")
			}
		}
		var r struct {
			TS      string `json:"ts"`
			Channel string `json:"channel"`
		}
		if err := c.call(ctx, "chat.postMessage", params, &r); err != nil {
			return nil, err
		}
		c.countTags(p.Text)
		return map[string]string{"ts": r.TS, "channel": r.Channel}, nil
	}
	return nil, fmt.Errorf("unknown Slack RPC")
}

type slackColumn struct {
	Key     string `json:"key"`
	Name    string `json:"name"`
	Type    string `json:"type"`
	Options struct {
		Choices []struct {
			Value string `json:"value"`
			Label string `json:"label"`
			Color string `json:"color"`
		} `json:"choices"`
	} `json:"options"`
}

func (c *SlackConfig) listRecords(
	ctx context.Context,
	listID, cursor string,
	limit int,
) (any, error) {
	page, err := c.listPage(ctx, listID, cursor, limit)
	if err != nil {
		return nil, err
	}
	return map[string]any{
		"title":       page.Title,
		"permalink":   page.Permalink,
		"columns":     page.Columns,
		"rows":        page.Rows,
		"next_cursor": page.Next,
	}, nil
}

type slackListPage struct {
	Title, Permalink, Next string
	Columns                []map[string]string
	Rows                   []map[string]any
}

func (c *SlackConfig) listPage(
	ctx context.Context,
	listID, cursor string,
	limit int,
) (slackListPage, error) {
	if !regexp.MustCompile(`^F[A-Z0-9]+$`).MatchString(listID) {
		return slackListPage{}, fmt.Errorf("list id must look like F0123ABCD")
	}
	var info struct {
		File struct {
			Title        string `json:"title"`
			ListMetadata struct {
				Schema []slackColumn `json:"schema"`
			} `json:"list_metadata"`
			Permalink string `json:"permalink"`
		} `json:"file"`
	}
	if err := c.call(ctx, "files.info", url.Values{"file": {listID}}, &info); err != nil {
		return slackListPage{}, err
	}
	if limit <= 0 || limit > 200 {
		limit = 100
	}
	params := url.Values{"list_id": {listID}, "limit": {strconv.Itoa(limit)}}
	if cursor != "" {
		params.Set("cursor", cursor)
	}
	var recs struct {
		Records []struct {
			ID          string  `json:"id"`
			DateCreated flexInt `json:"date_created"`
			Updated     flexInt `json:"updated_timestamp"`
			ThreadTS    string  `json:"thread_ts"`
			Fields      []struct {
				Key   string          `json:"key"`
				Value json.RawMessage `json:"value"`
				Text  string          `json:"text"`
				Link  []struct {
					OriginalURL string `json:"originalUrl"`
					DisplayName string `json:"displayName"`
				} `json:"link"`
				Checkbox *bool    `json:"checkbox"`
				User     []string `json:"user"`
				Select   []string `json:"select"`
				Date     []string `json:"date"`
				Vote     []string `json:"vote"`
				Message  []struct {
					Value string `json:"value"`
				} `json:"message"`
			} `json:"fields"`
		} `json:"records"`
		Meta struct {
			Next string `json:"next_cursor"`
		} `json:"response_metadata"`
	}
	if err := c.callAt(ctx, true, "lists.records.list", params, &recs); err != nil {
		return slackListPage{}, err
	}
	cols := map[string]slackColumn{}
	choices := map[string]map[string][2]string{}
	columns := []map[string]string{}
	for _, col := range info.File.ListMetadata.Schema {
		cols[col.Key] = col
		choices[col.Key] = map[string][2]string{}
		for _, ch := range col.Options.Choices {
			choices[col.Key][ch.Value] = [2]string{ch.Label, ch.Color}
		}
		columns = append(
			columns,
			map[string]string{"key": col.Key, "name": col.Name, "type": col.Type},
		)
	}
	rows := []map[string]any{}
	for _, r := range recs.Records {
		values := map[string]any{}
		for _, f := range r.Fields {
			col, ok := cols[f.Key]
			if !ok {
				continue
			}
			var v any
			switch col.Type {
			case "text":
				v = f.Text
			case "link":
				if len(f.Link) > 0 {
					v = map[string]string{
						"url":   f.Link[0].OriginalURL,
						"label": f.Link[0].DisplayName,
					}
				}
			case "checkbox":
				if f.Checkbox != nil {
					v = *f.Checkbox
				}
			case "user":
				people := []map[string]string{}
				for _, id := range f.User {
					u := c.user(ctx, id)
					people = append(
						people,
						map[string]string{"id": id, "real_name": u.RealName, "image_48": u.Image48},
					)
				}
				v = people
			case "select":
				labels := []map[string]string{}
				for _, o := range f.Select {
					lc := choices[f.Key][o]
					labels = append(
						labels,
						map[string]string{"label": firstNonEmpty(lc[0], o), "color": lc[1]},
					)
				}
				v = labels
			case "date":
				if len(f.Date) > 0 {
					v = f.Date[0]
				}
			case "vote":
				v = len(f.Vote)
			case "message":
				if len(f.Message) > 0 {
					v = f.Message[0].Value
				}
			default:
				v = f.Text
			}
			if v != nil {
				values[col.Name] = v
			}
		}
		rows = append(
			rows,
			map[string]any{
				"id":      r.ID,
				"created": r.DateCreated,
				"updated": r.Updated,
				"values":  values,
			},
		)
	}
	return slackListPage{info.File.Title, info.File.Permalink, recs.Meta.Next, columns, rows}, nil
}

type flexInt int64

func (f *flexInt) UnmarshalJSON(b []byte) error {
	s := strings.Trim(string(b), `"`)
	if s == "" || s == "null" {
		return nil
	}
	n, err := strconv.ParseFloat(s, 64)
	if err != nil {
		return nil
	}
	*f = flexInt(n)
	return nil
}

func buildPermalink(workspace, channel, ts string) string {
	return strings.TrimSuffix(
		workspace,
		"/",
	) + "/archives/" + channel + "/p" + strings.ReplaceAll(
		ts,
		".",
		"",
	)
}

// Files a chat uploads to Slack (slack_upload_files). Slack's own limit is far
// higher; this keeps an approved upload from tying up the node for long.
const maxSlackUpload = 100 << 20

var slackUploadHTTP = &http.Client{Timeout: 3 * time.Minute, CheckRedirect: slackHTTP.CheckRedirect}

// upload posts files as the user in one message, through Slack's external
// upload flow: an upload URL per file, the bytes, then one completion that
// shares them all to the channel (or thread) with an optional comment.
func (c *SlackConfig) upload(
	ctx context.Context,
	channel, thread, comment string,
	paths []string,
) (map[string]any, error) {
	if channel == "" || len(paths) == 0 {
		return nil, fmt.Errorf("a channel (or reply_to link) and at least one path are required")
	}
	if len(paths) > 10 {
		return nil, fmt.Errorf("at most 10 files per message")
	}
	files := []map[string]string{}
	for _, path := range paths {
		f, err := os.Open(path)
		if err != nil {
			return nil, err
		}
		info, err := f.Stat()
		if err == nil && !info.Mode().IsRegular() {
			err = fmt.Errorf("%s is not a file", path)
		} else if err == nil && (info.Size() == 0 || info.Size() > maxSlackUpload) {
			err = fmt.Errorf("%s must be between 1 byte and 100 MB", path)
		}
		if err != nil {
			f.Close()
			return nil, err
		}
		name := filepath.Base(path)
		var target struct {
			URL    string `json:"upload_url"`
			FileID string `json:"file_id"`
		}
		if err = c.call(
			ctx,
			"files.getUploadURLExternal",
			url.Values{"filename": {name}, "length": {strconv.FormatInt(info.Size(), 10)}},
			&target,
		); err != nil {
			f.Close()
			return nil, err
		}
		req, err := http.NewRequestWithContext(ctx, http.MethodPost, target.URL, f)
		if err != nil {
			f.Close()
			return nil, err
		}
		req.ContentLength = info.Size()
		req.Header.Set("Content-Type", "application/octet-stream")
		resp, err := slackUploadHTTP.Do(req)
		f.Close()
		if err != nil {
			return nil, fmt.Errorf("Slack upload of %s failed", name)
		}
		io.Copy(io.Discard, io.LimitReader(resp.Body, 1<<20))
		resp.Body.Close()
		if resp.StatusCode != http.StatusOK {
			return nil, fmt.Errorf("Slack upload of %s: HTTP %d", name, resp.StatusCode)
		}
		files = append(files, map[string]string{"id": target.FileID, "title": name})
	}
	list, _ := json.Marshal(files)
	params := url.Values{"files": {string(list)}, "channel_id": {channel}}
	if thread != "" {
		params.Set("thread_ts", thread)
	}
	if strings.TrimSpace(comment) != "" {
		params.Set("initial_comment", comment)
	}
	var done struct {
		Files []struct {
			ID        string `json:"id"`
			Title     string `json:"title"`
			Permalink string `json:"permalink"`
		} `json:"files"`
	}
	if err := c.call(ctx, "files.completeUploadExternal", params, &done); err != nil {
		return nil, err
	}
	return map[string]any{"channel": channel, "thread_ts": thread, "files": done.Files}, nil
}

// mentions turns <@U123> into @Real Name, as Slack shows it.
func (c *SlackConfig) mentions(ctx context.Context, text string) string {
	if !strings.Contains(text, "<@") {
		return text
	}
	return slackMention.ReplaceAllStringFunc(text, func(s string) string {
		id := slackMention.FindStringSubmatch(s)[1]
		return "@" + c.user(ctx, id).RealName
	})
}

// labelMentions keeps Slack's mentions but names them (<@U123|Real Name>), so an edit can restore
// them.
func (c *SlackConfig) labelMentions(ctx context.Context, text string) string {
	return slackMention.ReplaceAllStringFunc(text, func(s string) string {
		id := slackMention.FindStringSubmatch(s)[1]
		return "<@" + id + "|" + c.user(ctx, id).RealName + ">"
	})
}

// withUserNames adds user_name (and user_image) to every Block Kit user element,
// so the browser can show people without looking them up.
func (c *SlackConfig) withUserNames(ctx context.Context, raw json.RawMessage) json.RawMessage {
	var v any
	if json.Unmarshal(raw, &v) != nil {
		return raw
	}
	var walk func(any)
	walk = func(x any) {
		switch t := x.(type) {
		case map[string]any:
			if t["type"] == "user" {
				if id, ok := t["user_id"].(string); ok && id != "" {
					u := c.user(ctx, id)
					t["user_name"], t["user_image"] = u.RealName, u.Image48
				}
			}
			for _, child := range t {
				walk(child)
			}
		case []any:
			for _, child := range t {
				walk(child)
			}
		}
	}
	walk(v)
	out, err := json.Marshal(v)
	if err != nil {
		return raw
	}
	return out
}

// blocksWorthKeeping: a plain message's blocks only repeat its text as rich
// text; workflow and app messages carry sections, fields and context that the
// text lacks.
func blocksWorthKeeping(raw json.RawMessage) bool {
	var blocks []struct {
		Type string `json:"type"`
	}
	if json.Unmarshal(raw, &blocks) != nil {
		return false
	}
	for _, b := range blocks {
		if b.Type != "rich_text" {
			return true
		}
	}
	return false
}

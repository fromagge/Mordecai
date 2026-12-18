package hub

import (
	"bytes"
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/ecdh"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/hkdf"
	"crypto/rand"
	"crypto/sha256"
	"crypto/x509"
	"database/sql"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/url"
	"strings"
	"time"
)

// Web push: Slack notifications and agents that need you (or finished) reach devices that
// turned it on in Settings even when no Mordecai page is open, through the browser's own push
// service (RFC 8030), encrypted for that device (RFC 8291) and signed with the hub's VAPID key
// (RFC 8292). Nothing is pushed while a Mordecai page is on screen: the page alerts itself.

// pushHosts are the push services browsers use; subscriptions elsewhere are refused, so the
// hub never posts to an address a page made up.
var pushHosts = []string{
	".googleapis.com",
	".mozilla.com",
	".mozaws.net",
	".notify.windows.com",
	".push.apple.com",
}

var errPushHost = errors.New("not a known push service")

func pushEndpointOK(endpoint string) bool {
	u, err := url.Parse(endpoint)
	if err != nil || u.Scheme != "https" || u.User != nil {
		return false
	}
	for _, s := range pushHosts {
		if strings.HasSuffix(u.Hostname(), s) {
			return true
		}
	}
	return false
}

type pushSub struct {
	Endpoint string `json:"endpoint"`
	Keys     struct {
		P256dh string `json:"p256dh"`
		Auth   string `json:"auth"`
	} `json:"keys"`
	Label string `json:"label"`
}

type pushMessage struct {
	Title string `json:"title"`
	Body  string `json:"body,omitempty"`
	Icon  string `json:"icon,omitempty"`
	Tag   string `json:"tag,omitempty"`
	URL   string `json:"url,omitempty"`
}

// vapidKey is the hub's push signing key, made on first use and kept in settings.
func (h *Hub) vapidKey() (*ecdsa.PrivateKey, error) {
	h.pushMu.Lock()
	defer h.pushMu.Unlock()
	if h.vapid != nil {
		return h.vapid, nil
	}
	var stored string
	err := h.db.QueryRow("SELECT value FROM settings WHERE key='push.vapid'").Scan(&stored)
	if err == nil {
		der, err := base64.StdEncoding.DecodeString(stored)
		if err != nil {
			return nil, err
		}
		k, err := x509.ParsePKCS8PrivateKey(der)
		if err != nil {
			return nil, err
		}
		key, ok := k.(*ecdsa.PrivateKey)
		if !ok {
			return nil, errors.New("push key is not ECDSA")
		}
		h.vapid = key
		return key, nil
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return nil, err
	}
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		return nil, err
	}
	der, err := x509.MarshalPKCS8PrivateKey(key)
	if err != nil {
		return nil, err
	}
	if _, err := h.db.Exec(
		"INSERT INTO settings(key,value) VALUES('push.vapid',?)",
		base64.StdEncoding.EncodeToString(der),
	); err != nil {
		return nil, err
	}
	h.vapid = key
	return key, nil
}

func vapidPublic(key *ecdsa.PrivateKey) (string, error) {
	pub, err := key.PublicKey.ECDH()
	if err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(pub.Bytes()), nil
}

// vapidJWT signs the claim that this hub sends to an endpoint's push service.
func vapidJWT(key *ecdsa.PrivateKey, endpoint, subject string) (string, error) {
	u, err := url.Parse(endpoint)
	if err != nil {
		return "", err
	}
	b64 := base64.RawURLEncoding.EncodeToString
	header := b64([]byte(`{"typ":"JWT","alg":"ES256"}`))
	claims, _ := json.Marshal(
		map[string]any{
			"aud": u.Scheme + "://" + u.Host,
			"exp": time.Now().Add(12 * time.Hour).Unix(),
			"sub": subject,
		},
	)
	signing := header + "." + b64(claims)
	digest := sha256.Sum256([]byte(signing))
	r, s, err := ecdsa.Sign(rand.Reader, key, digest[:])
	if err != nil {
		return "", err
	}
	sig := make([]byte, 64)
	r.FillBytes(sig[:32])
	s.FillBytes(sig[32:])
	return signing + "." + b64(sig), nil
}

// encryptPush encrypts a payload for one subscription (RFC 8291, aes128gcm).
func encryptPush(payload []byte, p256dh, auth string) ([]byte, error) {
	uaRaw, err := base64.RawURLEncoding.DecodeString(strings.TrimRight(p256dh, "="))
	if err != nil {
		return nil, err
	}
	secret, err := base64.RawURLEncoding.DecodeString(strings.TrimRight(auth, "="))
	if err != nil {
		return nil, err
	}
	ua, err := ecdh.P256().NewPublicKey(uaRaw)
	if err != nil {
		return nil, err
	}
	as, err := ecdh.P256().GenerateKey(rand.Reader)
	if err != nil {
		return nil, err
	}
	shared, err := as.ECDH(ua)
	if err != nil {
		return nil, err
	}
	asPub := as.PublicKey().Bytes()
	prkKey, err := hkdf.Extract(sha256.New, shared, secret)
	if err != nil {
		return nil, err
	}
	ikm, err := hkdf.Expand(sha256.New, prkKey, "WebPush: info\x00"+string(uaRaw)+string(asPub), 32)
	if err != nil {
		return nil, err
	}
	salt := make([]byte, 16)
	rand.Read(salt)
	prk, err := hkdf.Extract(sha256.New, ikm, salt)
	if err != nil {
		return nil, err
	}
	cek, err := hkdf.Expand(sha256.New, prk, "Content-Encoding: aes128gcm\x00", 16)
	if err != nil {
		return nil, err
	}
	nonce, err := hkdf.Expand(sha256.New, prk, "Content-Encoding: nonce\x00", 12)
	if err != nil {
		return nil, err
	}
	block, err := aes.NewCipher(cek)
	if err != nil {
		return nil, err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	var out bytes.Buffer
	out.Write(salt)
	binary.Write(&out, binary.BigEndian, uint32(4096))
	out.WriteByte(byte(len(asPub)))
	out.Write(asPub)
	out.Write(gcm.Seal(nil, nonce, append(payload, 2), nil))
	return out.Bytes(), nil
}

// sendPush delivers one message to one subscription. gone reports a subscription the push
// service no longer knows (unsubscribed, expired), which is then forgotten.
func (h *Hub) sendPush(
	ctx context.Context,
	endpoint, p256dh, auth, subject string,
	msg pushMessage,
) (gone bool, err error) {
	if !pushEndpointOK(endpoint) && !h.pushAnyHost {
		return false, errPushHost
	}
	key, err := h.vapidKey()
	if err != nil {
		return false, err
	}
	payload, _ := json.Marshal(msg)
	body, err := encryptPush(payload, p256dh, auth)
	if err != nil {
		return false, err
	}
	jwt, err := vapidJWT(key, endpoint, subject)
	if err != nil {
		return false, err
	}
	pub, _ := vapidPublic(key)
	req, err := http.NewRequestWithContext(ctx, "POST", endpoint, bytes.NewReader(body))
	if err != nil {
		return false, err
	}
	req.Header.Set("Content-Encoding", "aes128gcm")
	req.Header.Set("Content-Type", "application/octet-stream")
	req.Header.Set("TTL", "86400")
	req.Header.Set("Urgency", "high")
	req.Header.Set("Topic", pushTopic(msg.Tag))
	req.Header.Set("Authorization", "vapid t="+jwt+", k="+pub)
	resp, err := pushHTTP.Do(req)
	if err != nil {
		return false, err
	}
	resp.Body.Close()
	switch {
	case resp.StatusCode == 404 || resp.StatusCode == 410:
		return true, fmt.Errorf("push service: subscription gone (HTTP %d)", resp.StatusCode)
	case resp.StatusCode >= 300:
		return false, fmt.Errorf("push service: HTTP %d", resp.StatusCode)
	}
	return false, nil
}

var pushHTTP = &http.Client{
	Timeout:       20 * time.Second,
	CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
}

// pushTopic lets the push service replace a waiting message with a newer one about the same
// thing (a topic is at most 32 URL-safe characters).
func pushTopic(tag string) string {
	sum := sha256.Sum256([]byte(tag))
	return base64.RawURLEncoding.EncodeToString(sum[:])[:32]
}

// pushAll sends a message to every subscribed device, forgetting the ones that are gone.
func (h *Hub) pushAll(ctx context.Context, msg pushMessage) (sent int, err error) {
	rows, err := h.db.Query("SELECT endpoint,p256dh,auth,subject FROM push_subscriptions")
	if err != nil {
		return 0, err
	}
	type sub struct{ endpoint, p256dh, auth, subject string }
	subs := []sub{}
	for rows.Next() {
		var s sub
		if rows.Scan(&s.endpoint, &s.p256dh, &s.auth, &s.subject) == nil {
			subs = append(subs, s)
		}
	}
	rows.Close()
	var errs []error
	for _, s := range subs {
		gone, e := h.sendPush(ctx, s.endpoint, s.p256dh, s.auth, s.subject, msg)
		switch {
		case gone:
			h.db.Exec("DELETE FROM push_subscriptions WHERE endpoint=?", s.endpoint)
		case e != nil:
			errs = append(errs, e)
		default:
			sent++
			h.db.Exec(
				"UPDATE push_subscriptions SET last_ok=unixepoch() WHERE endpoint=?",
				s.endpoint,
			)
		}
	}
	return sent, errors.Join(errs...)
}

// anyPageVisibleLocked says whether some open Mordecai page is on screen; callers hold h.mu.
func (h *Hub) anyPageVisibleLocked() bool {
	for p := range h.browsers {
		if p.visible {
			return true
		}
	}
	return false
}

// pushSlackNote sends a Slack notification as a push, unless a page is on screen to show it.
func (h *Hub) pushSlackNote(node string, n SlackNote, note map[string]any) {
	defer recoverJob("pushSlackNote")
	if note["quiet"] == true {
		return
	}
	var project string
	h.db.QueryRow("SELECT id FROM projects WHERE node_id=? ORDER BY rowid LIMIT 1", node).
		Scan(&project)
	if project == "" {
		return
	}
	str := func(k string) string { s, _ := note[k].(string); return s }
	q := url.Values{}
	for k, v := range map[string]string{"open": n.Channel, "ts": n.TS, "thread": str("thread_ts")} {
		if v != "" {
			q.Set(k, v)
		}
	}
	link := "/l/" + url.PathEscape(project)
	if len(q) > 0 {
		link += "?" + q.Encode()
	}
	msg := pushMessage{
		Title: slackNoteTitle(note),
		Body:  str("text"),
		Icon:  str("user_image"),
		Tag:   fmt.Sprintf("slack:%s:%s:%s", node, n.Channel, n.TS),
		URL:   link,
	}
	ctx, cancel := context.WithTimeout(h.knowledgeJobs.ctx, time.Minute)
	defer cancel()
	if _, err := h.pushAll(ctx, msg); err != nil {
		slog.Warn("web push", "error", err)
	}
}

// Which agent alerts are pushed (settings key push.agents): all of them, only the ones that need
// you (permission, sign-in, failures), or none.
const (
	pushAgentsAll       = "all"
	pushAgentsAttention = "attention"
	pushAgentsOff       = "off"
)

func (h *Hub) pushAgents() string {
	var v string
	if h.db.QueryRow("SELECT value FROM settings WHERE key='push.agents'").Scan(&v) != nil ||
		v == "" {
		return pushAgentsAll
	}
	return v
}

// sessionAlert is what a chat event tells you, like the page's own notifications
// (web/src/store.tsx),
// and whether it needs you; "" for events that don't alert.
func sessionAlert(event []byte) (what string, attention bool) {
	var e struct {
		Type      string   `json:"type"`
		ToolName  string   `json:"tool_name"`
		Agent     string   `json:"agent"`
		Resolved  bool     `json:"resolved"`
		WaitingOn []string `json:"waiting_on"`
	}
	if json.Unmarshal(event, &e) != nil {
		return "", false
	}
	switch e.Type {
	case "permission_request":
		if e.ToolName == "" {
			e.ToolName = "tool"
		}
		if e.ToolName == "AskUserQuestion" {
			return "Asked a question", true
		}
		return "Permission requested: " + e.ToolName, true
	case "auth_required":
		name := map[string]string{"codex": "Codex", "claude": "Claude", "copilot": "Copilot"}[e.Agent]
		if name == "" {
			name = "The agent"
		}
		return name + " needs you to sign in again", true
	case "error":
		return "Turn failed", true
	case "stalled":
		if e.Resolved {
			return "", false
		}
		if len(e.WaitingOn) > 0 {
			return "Stuck on " + e.WaitingOn[0], true
		}
		return "No response from the model", true
	case "result":
		return "Finished its turn", false
	}
	return "", false
}

// pushSession sends a chat's alert, as the push setting allows.
func (h *Hub) pushSession(s Session, what string, attention bool) {
	defer recoverJob("pushSession")
	switch h.pushAgents() {
	case pushAgentsOff:
		return
	case pushAgentsAttention:
		if !attention {
			return
		}
	}
	title := s.Title
	if title == "" {
		title = "Chat"
	}
	ctx, cancel := context.WithTimeout(h.knowledgeJobs.ctx, time.Minute)
	defer cancel()
	if _, err := h.pushAll(ctx, pushMessage{
		Title: title,
		Body:  what,
		Tag:   "session:" + s.ID,
		URL:   "/s/" + url.PathEscape(s.ID),
	}); err != nil {
		slog.Warn("web push", "error", err)
	}
}

// slackNoteTitle says who and where, like the page's own notifications (web/src/lib/slackNotes.ts).
func slackNoteTitle(note map[string]any) string {
	str := func(k string) string { s, _ := note[k].(string); return s }
	who := str("user_name")
	if who == "" {
		who = "Someone"
	}
	where := ""
	if kind, name := str("channel_kind"), str("channel_name"); kind != "im" && name != "" {
		if kind == "mpim" {
			where = " in " + name
		} else {
			where = " in #" + name
		}
	}
	switch str("kind") {
	case "thread":
		if str("user_name") == "" {
			return "New replies in your threads"
		}
		return who + " replied in a thread" + where
	case "mention":
		if note["in_thread"] == true {
			return who + " mentioned you in a thread" + where
		}
		return who + " mentioned you" + where
	case "keyword":
		return who + " said one of your keywords" + where
	}
	return who + where
}

func (h *Hub) pushAPI(w http.ResponseWriter, r *http.Request) bool {
	switch {
	case r.URL.Path == "/api/push" && r.Method == http.MethodGet:
		key, err := h.vapidKey()
		if err != nil {
			fail(w, 500, err)
			return true
		}
		pub, err := vapidPublic(key)
		if err != nil {
			fail(w, 500, err)
			return true
		}
		var n int
		h.db.QueryRow("SELECT COUNT(*) FROM push_subscriptions").Scan(&n)
		respond(w, 200, map[string]any{"key": pub, "devices": n, "agents": h.pushAgents()})
	case r.URL.Path == "/api/push/settings" && r.Method == http.MethodPost:
		var body struct {
			Agents string `json:"agents"`
		}
		if err := decode(w, r, &body); err != nil {
			fail(w, 400, err)
			return true
		}
		if body.Agents != pushAgentsAll && body.Agents != pushAgentsAttention &&
			body.Agents != pushAgentsOff {
			fail(w, 400, fmt.Errorf("agents must be all, attention or off"))
			return true
		}
		if _, err := h.db.Exec(
			"INSERT OR REPLACE INTO settings(key,value) VALUES('push.agents',?)",
			body.Agents,
		); err != nil {
			fail(w, 500, err)
			return true
		}
		respond(w, 200, map[string]string{"agents": body.Agents})
	case r.URL.Path == "/api/push/subscribe" && r.Method == http.MethodPost:
		var s pushSub
		if err := decode(w, r, &s); err != nil {
			fail(w, 400, err)
			return true
		}
		if !pushEndpointOK(s.Endpoint) && !h.pushAnyHost {
			fail(w, 400, errPushHost)
			return true
		}
		if _, err := encryptPush([]byte("{}"), s.Keys.P256dh, s.Keys.Auth); err != nil {
			fail(w, 400, fmt.Errorf("invalid subscription keys"))
			return true
		}
		subject := "https://" + r.Host
		if _, err := h.db.Exec(
			`INSERT INTO push_subscriptions(endpoint,p256dh,auth,label,subject)
			VALUES(?,?,?,?,?)
			ON CONFLICT(endpoint) DO UPDATE SET
				p256dh=excluded.p256dh,
				auth=excluded.auth,
				label=excluded.label,
				subject=excluded.subject`,
			s.Endpoint,
			s.Keys.P256dh,
			s.Keys.Auth,
			clip(s.Label, 80),
			subject,
		); err != nil {
			fail(w, 500, err)
			return true
		}
		respond(w, 200, map[string]bool{"ok": true})
	case r.URL.Path == "/api/push/unsubscribe" && r.Method == http.MethodPost:
		var s pushSub
		if err := decode(w, r, &s); err != nil {
			fail(w, 400, err)
			return true
		}
		h.db.Exec("DELETE FROM push_subscriptions WHERE endpoint=?", s.Endpoint)
		respond(w, 200, map[string]bool{"ok": true})
	case r.URL.Path == "/api/push/test" && r.Method == http.MethodPost:
		ctx, cancel := context.WithTimeout(r.Context(), 30*time.Second)
		defer cancel()
		sent, err := h.pushAll(
			ctx,
			pushMessage{
				Title: "Mordecai",
				Body:  "Notifications reach this device.",
				Tag:   "test",
				URL:   "/settings",
			},
		)
		out := map[string]any{"sent": sent}
		if err != nil {
			out["error"] = err.Error()
		}
		respond(w, 200, out)
	default:
		return false
	}
	return true
}

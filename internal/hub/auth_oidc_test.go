package hub

import (
	"crypto"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"io"
	"math/big"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"golang.org/x/crypto/bcrypt"
)

type fakeCode struct {
	challenge, nonce, clientID string
	claims                     map[string]any
}

type fakeIDP struct {
	*httptest.Server
	key    *rsa.PrivateKey
	secret string
	down   atomic.Bool
	mu     sync.Mutex
	codes  map[string]fakeCode
}

func newFakeIDP(t *testing.T) *fakeIDP {
	t.Helper()
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatal(err)
	}
	p := &fakeIDP{key: key, secret: "s3cret", codes: map[string]fakeCode{}}
	mux := http.NewServeMux()
	mux.HandleFunc(
		"/.well-known/openid-configuration",
		func(w http.ResponseWriter, r *http.Request) {
			respond(w, 200, map[string]any{
				"issuer":                                p.URL,
				"authorization_endpoint":                p.URL + "/authorize",
				"token_endpoint":                        p.URL + "/token",
				"jwks_uri":                              p.URL + "/jwks",
				"end_session_endpoint":                  p.URL + "/end-session/",
				"id_token_signing_alg_values_supported": []string{"RS256"},
				"response_types_supported":              []string{"code"},
				"subject_types_supported":               []string{"public"},
			})
		},
	)
	mux.HandleFunc("/jwks", func(w http.ResponseWriter, r *http.Request) {
		respond(w, 200, map[string]any{"keys": []map[string]string{{
			"kty": "RSA", "alg": "RS256", "use": "sig", "kid": "k1",
			"n": b64(key.N.Bytes()), "e": b64(big.NewInt(int64(key.E)).Bytes()),
		}}})
	})
	mux.HandleFunc("/token", p.token)
	p.Server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if p.down.Load() {
			http.Error(w, "down", 503)
			return
		}
		mux.ServeHTTP(w, r)
	}))
	t.Cleanup(p.Close)
	return p
}

func b64(b []byte) string { return base64.RawURLEncoding.EncodeToString(b) }

func (p *fakeIDP) token(w http.ResponseWriter, r *http.Request) {
	r.ParseForm()
	id, secret, ok := r.BasicAuth()
	if !ok {
		id, secret = r.PostForm.Get("client_id"), r.PostForm.Get("client_secret")
	}
	p.mu.Lock()
	fc, found := p.codes[r.PostForm.Get("code")]
	delete(p.codes, r.PostForm.Get("code"))
	p.mu.Unlock()
	sum := sha256.Sum256([]byte(r.PostForm.Get("code_verifier")))
	if !found || secret != p.secret || id != fc.clientID ||
		r.PostForm.Get("grant_type") != "authorization_code" ||
		b64(sum[:]) != fc.challenge {
		respond(w, 400, map[string]string{"error": "invalid_grant"})
		return
	}
	claims := map[string]any{
		"iss":   p.URL,
		"aud":   fc.clientID,
		"iat":   time.Now().Unix(),
		"exp":   time.Now().Add(time.Hour).Unix(),
		"nonce": fc.nonce,
	}
	for k, v := range fc.claims {
		claims[k] = v
	}
	respond(
		w,
		200,
		map[string]any{
			"access_token": "at",
			"token_type":   "Bearer",
			"expires_in":   3600,
			"id_token":     p.sign(claims),
		},
	)
}

func (p *fakeIDP) sign(claims map[string]any) string {
	header, _ := json.Marshal(map[string]string{"alg": "RS256", "kid": "k1", "typ": "JWT"})
	payload, _ := json.Marshal(claims)
	signing := b64(header) + "." + b64(payload)
	sum := sha256.Sum256([]byte(signing))
	sig, err := rsa.SignPKCS1v15(rand.Reader, p.key, crypto.SHA256, sum[:])
	if err != nil {
		panic(err)
	}
	return signing + "." + b64(sig)
}

func (p *fakeIDP) authorize(t *testing.T, location string, claims map[string]any) string {
	t.Helper()
	u, err := url.Parse(location)
	if err != nil || !strings.HasPrefix(location, p.URL+"/authorize?") {
		t.Fatalf("unexpected authorization redirect %q", location)
	}
	q := u.Query()
	if q.Get("response_type") != "code" || q.Get("code_challenge_method") != "S256" ||
		q.Get("state") == "" ||
		q.Get("nonce") == "" ||
		q.Get("code_challenge") == "" {
		t.Fatalf("authorization request missing parameters: %v", q)
	}
	if !strings.Contains(q.Get("scope"), "openid") {
		t.Fatalf("scope %q lacks openid", q.Get("scope"))
	}
	code := newID()
	p.mu.Lock()
	p.codes[code] = fakeCode{
		challenge: q.Get("code_challenge"),
		nonce:     q.Get("nonce"),
		clientID:  q.Get("client_id"),
		claims:    claims,
	}
	p.mu.Unlock()
	cb, _ := url.Parse(q.Get("redirect_uri"))
	cq := cb.Query()
	cq.Set("code", code)
	cq.Set("state", q.Get("state"))
	cb.RawQuery = cq.Encode()
	return cb.String()
}

type oidcEnv struct {
	h      *Hub
	hub    *httptest.Server
	idp    *fakeIDP
	client *http.Client
	secret string
}

func noRedirect(c *http.Client) *http.Client {
	c.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	return c
}

func newOIDCEnv(t *testing.T, mutate func(*Config)) *oidcEnv {
	t.Helper()
	idp := newFakeIDP(t)
	hash, _ := bcrypt.GenerateFromPassword([]byte("password"), bcrypt.MinCost)
	secret := filepath.Join(t.TempDir(), "oidc-secret")
	if err := os.WriteFile(secret, []byte(idp.secret+"\n"), 0600); err != nil {
		t.Fatal(err)
	}
	srv := httptest.NewUnstartedServer(nil)
	c := Config{
		PasswordBcrypt: string(hash),
		DataDir:        t.TempDir(),
		Nodes:          []NodeConfig{{ID: "laptop", Token: "secret"}},
	}
	c.Auth.OIDC = &OIDCConfig{
		Issuer: idp.URL, ClientID: "switchboard", ClientSecretFile: secret,
		RedirectURL:   "http://" + srv.Listener.Addr().String() + oidcCallbackPath,
		AllowedGroups: []string{"switchboard-users"},
	}
	if mutate != nil {
		mutate(&c)
	}
	h, err := New(c, nil)
	if err != nil {
		srv.Close()
		t.Fatal(err)
	}
	srv.Config.Handler = h.Handler()
	srv.Start()
	t.Cleanup(func() { h.Close(); srv.Close() })
	jar, _ := cookiejar.New(nil)
	return &oidcEnv{
		h:      h,
		hub:    srv,
		idp:    idp,
		client: noRedirect(&http.Client{Jar: jar, Timeout: 10 * time.Second}),
		secret: secret,
	}
}

func (e *oidcEnv) get(t *testing.T, target string) *http.Response {
	t.Helper()
	res, err := e.client.Get(target)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { res.Body.Close() })
	return res
}

func (e *oidcEnv) beginLogin(t *testing.T, next string) string {
	t.Helper()
	target := e.hub.URL + "/api/auth/oidc/login"
	if next != "" {
		target += "?next=" + url.QueryEscape(next)
	}
	res := e.get(t, target)
	if res.StatusCode != http.StatusFound {
		b, _ := io.ReadAll(res.Body)
		t.Fatalf("login: got %d: %s", res.StatusCode, b)
	}
	return res.Header.Get("Location")
}

func (e *oidcEnv) me(t *testing.T, want int) map[string]string {
	t.Helper()
	var out map[string]string
	request(t, e.client, "GET", e.hub.URL+"/api/me", nil, want, &out)
	return out
}

var goodClaims = func() map[string]any {
	return map[string]any{
		"sub":    "user-1",
		"email":  "alex@example.com",
		"name":   "Alex",
		"groups": []string{"other", "switchboard-users"},
	}
}

func TestOIDCLoginSuccess(t *testing.T) {
	e := newOIDCEnv(t, nil)
	var cfg struct {
		Password bool
		OIDC     map[string]string
	}
	request(t, e.client, "GET", e.hub.URL+"/api/auth/config", nil, 200, &cfg)
	if !cfg.Password || cfg.OIDC["label"] != "Sign in with Authentik" {
		t.Fatalf("auth config: %+v", cfg)
	}
	e.me(t, 401)

	loc := e.beginLogin(t, "/chats/1?tab=2")
	var flow *http.Cookie
	for _, c := range e.client.Jar.Cookies(mustURL(e.hub.URL + "/api/auth/oidc/login")) {
		if c.Name == flowCookieName {
			flow = c
		}
	}
	if flow == nil {
		t.Fatal("no flow cookie stored")
	}
	res := e.get(t, e.idp.authorize(t, loc, goodClaims()))
	if res.StatusCode != http.StatusFound || res.Header.Get("Location") != "/chats/1?tab=2" {
		t.Fatalf("callback: %d -> %q", res.StatusCode, res.Header.Get("Location"))
	}
	me := e.me(t, 200)
	if me["method"] != "oidc" || me["subject"] != "user-1" ||
		me["email"] != "alex@example.com" ||
		me["name"] != "Alex" {
		t.Fatalf("me: %v", me)
	}
	request(t, e.client, "GET", e.hub.URL+"/api/state", nil, 200, nil)

	loc = e.beginLogin(t, "")
	cb := e.idp.authorize(t, loc, goodClaims())
	e.get(t, cb)
	if res = e.get(t, cb); res.StatusCode != http.StatusBadRequest {
		t.Fatalf("replayed callback: got %d", res.StatusCode)
	}

	var out map[string]any
	request(t, e.client, "POST", e.hub.URL+"/api/logout", nil, 200, &out)
	end, _ := out["end_session_url"].(string)
	if !strings.HasPrefix(end, e.idp.URL+"/end-session/?") ||
		!strings.Contains(end, "client_id=switchboard") {
		t.Fatalf("end_session_url: %v", out)
	}
	e.me(t, 401)
}

func mustURL(s string) *url.URL {
	u, err := url.Parse(s)
	if err != nil {
		panic(err)
	}
	return u
}

func TestOIDCFlowCookieAttributes(t *testing.T) {
	e := newOIDCEnv(t, nil)
	res := e.get(t, e.hub.URL+"/api/auth/oidc/login")
	var flow *http.Cookie
	for _, c := range res.Cookies() {
		if c.Name == flowCookieName {
			flow = c
		}
	}
	if flow == nil || !flow.HttpOnly || flow.SameSite != http.SameSiteLaxMode ||
		flow.MaxAge != 600 ||
		flow.Secure {
		t.Fatalf("flow cookie: %+v", flow)
	}
}

func TestOIDCWrongGroup(t *testing.T) {
	e := newOIDCEnv(t, nil)
	claims := goodClaims()
	claims["groups"] = []string{"other"}
	res := e.get(t, e.idp.authorize(t, e.beginLogin(t, ""), claims))
	if res.StatusCode != http.StatusForbidden {
		t.Fatalf("got %d", res.StatusCode)
	}
	e.me(t, 401)
}

func TestOIDCAllowedEmailsAndOpenAccess(t *testing.T) {
	e := newOIDCEnv(t, func(c *Config) {
		c.Auth.OIDC.AllowedGroups = nil
		c.Auth.OIDC.AllowedEmails = []string{"Alex@Example.com"}
	})
	claims := goodClaims()
	claims["groups"] = []string{}
	if res := e.get(
		t,
		e.idp.authorize(t, e.beginLogin(t, ""), claims),
	); res.StatusCode != http.StatusFound {
		t.Fatalf("allowed email: got %d", res.StatusCode)
	}
	e.me(t, 200)

	claims["email_verified"] = false
	unverified := newOIDCEnv(t, func(c *Config) {
		c.Auth.OIDC.AllowedGroups = nil
		c.Auth.OIDC.AllowedEmails = []string{"Alex@Example.com"}
	})
	if res := unverified.get(
		t,
		unverified.idp.authorize(t, unverified.beginLogin(t, ""), claims),
	); res.StatusCode != http.StatusForbidden {
		t.Fatalf("unverified email: got %d", res.StatusCode)
	}
	delete(claims, "email_verified")

	closed := newOIDCEnv(t, func(c *Config) { c.Auth.OIDC.AllowedGroups = nil })
	claims["groups"] = nil
	claims["email"] = "anyone@example.com"
	if res := closed.get(
		t,
		closed.idp.authorize(t, closed.beginLogin(t, ""), claims),
	); res.StatusCode != http.StatusForbidden {
		t.Fatalf("empty allowlists must not admit anyone without allow_all: got %d", res.StatusCode)
	}
	other := newOIDCEnv(
		t,
		func(c *Config) { c.Auth.OIDC.AllowedGroups = nil; c.Auth.OIDC.AllowAll = true },
	)
	if res := other.get(
		t,
		other.idp.authorize(t, other.beginLogin(t, ""), claims),
	); res.StatusCode != http.StatusFound {
		t.Fatalf("allow_all should admit any user: got %d", res.StatusCode)
	}
	other.me(t, 200)

	strict := newOIDCEnv(
		t,
		func(c *Config) { c.Auth.OIDC.AllowedEmails = []string{"alex@example.com"} },
	)
	claims["groups"] = []string{"other"}
	claims["email"] = "intruder@example.com"
	if res := strict.get(
		t,
		strict.idp.authorize(t, strict.beginLogin(t, ""), claims),
	); res.StatusCode != http.StatusForbidden {
		t.Fatalf("got %d", res.StatusCode)
	}
}

func TestOIDCBadState(t *testing.T) {
	e := newOIDCEnv(t, nil)
	cb := mustURL(e.idp.authorize(t, e.beginLogin(t, ""), goodClaims()))
	q := cb.Query()
	q.Set("state", "forged")
	cb.RawQuery = q.Encode()
	if res := e.get(t, cb.String()); res.StatusCode != http.StatusBadRequest {
		t.Fatalf("got %d", res.StatusCode)
	}
	e.me(t, 401)
}

func TestOIDCMissingOrTamperedFlowCookie(t *testing.T) {
	e := newOIDCEnv(t, nil)
	cb := e.idp.authorize(t, e.beginLogin(t, ""), goodClaims())
	if res, err := noRedirect(&http.Client{}).Get(cb); err != nil ||
		res.StatusCode != http.StatusBadRequest {
		t.Fatalf("no cookie: %v %v", res, err)
	}
	forged, _ := e.h.signFlow(
		flowState{
			State:    "x",
			Nonce:    "y",
			Verifier: "z",
			Next:     "/",
			Expires:  time.Now().Add(time.Minute).Unix(),
		},
	)
	forged = forged[:len(forged)-2] + "AA"
	req, _ := http.NewRequest("GET", cb, nil)
	req.AddCookie(&http.Cookie{Name: flowCookieName, Value: forged})
	res, err := noRedirect(&http.Client{}).Do(req)
	if err != nil || res.StatusCode != http.StatusBadRequest {
		t.Fatalf("forged cookie: %v %v", res, err)
	}
	old, _ := e.h.signFlow(
		flowState{
			State:    "x",
			Nonce:    "y",
			Verifier: "z",
			Next:     "/",
			Expires:  time.Now().Add(-time.Minute).Unix(),
		},
	)
	if _, err := e.h.verifyFlow(old); err == nil {
		t.Fatal("expired flow cookie accepted")
	}
}

func TestOIDCBadNonce(t *testing.T) {
	e := newOIDCEnv(t, nil)
	claims := goodClaims()
	claims["nonce"] = "replayed-from-another-login"
	if res := e.get(
		t,
		e.idp.authorize(t, e.beginLogin(t, ""), claims),
	); res.StatusCode != http.StatusBadRequest {
		t.Fatalf("got %d", res.StatusCode)
	}
	e.me(t, 401)
}

func TestOIDCBadAudienceAndIssuerRejected(t *testing.T) {
	e := newOIDCEnv(t, nil)
	claims := goodClaims()
	claims["aud"] = "someone-else"
	if res := e.get(
		t,
		e.idp.authorize(t, e.beginLogin(t, ""), claims),
	); res.StatusCode != http.StatusUnauthorized {
		t.Fatalf("bad audience: got %d", res.StatusCode)
	}
	claims = goodClaims()
	claims["iss"] = "https://evil.example"
	if res := e.get(
		t,
		e.idp.authorize(t, e.beginLogin(t, ""), claims),
	); res.StatusCode != http.StatusUnauthorized {
		t.Fatalf("bad issuer: got %d", res.StatusCode)
	}
	e.me(t, 401)
}

func TestOIDCProviderError(t *testing.T) {
	e := newOIDCEnv(t, nil)
	cb := mustURL(e.idp.authorize(t, e.beginLogin(t, ""), goodClaims()))
	q := cb.Query()
	q.Del("code")
	q.Set("error", "access_denied")
	cb.RawQuery = q.Encode()
	if res := e.get(t, cb.String()); res.StatusCode != http.StatusForbidden {
		t.Fatalf("got %d", res.StatusCode)
	}
}

func TestOIDCOpenRedirectNextRejected(t *testing.T) {
	for _, next := range []string{
		"https://evil.example/x",
		"//evil.example",
		"/\\evil.example",
		"javascript:alert(1)",
		"evil",
		"/ok\r\nSet-Cookie: x=y",
	} {
		e := newOIDCEnv(t, nil)
		res := e.get(t, e.idp.authorize(t, e.beginLogin(t, next), goodClaims()))
		if res.StatusCode != http.StatusFound || res.Header.Get("Location") != "/" {
			t.Errorf("next %q: %d -> %q", next, res.StatusCode, res.Header.Get("Location"))
		}
	}
	if got := safeNext("/a/b?c=d#e"); got != "/a/b?c=d#e" {
		t.Fatalf("safeNext mangled a valid path: %q", got)
	}
}

func TestOIDCDiscoveryRetriesWhileProviderDown(t *testing.T) {
	var e *oidcEnv
	e = newOIDCEnv(t, func(c *Config) {})
	e.idp.down.Store(true)
	if res := e.get(t, e.hub.URL+"/api/auth/oidc/login"); res.StatusCode != http.StatusBadGateway {
		t.Fatalf("provider down: got %d", res.StatusCode)
	}
	login(t, e.client, e.hub.URL)
	e.idp.down.Store(false)
	res := e.get(t, e.hub.URL+"/api/auth/oidc/login")
	if res.StatusCode != http.StatusFound {
		t.Fatalf("provider back: got %d", res.StatusCode)
	}
}

func TestOIDCSecretFilePermissions(t *testing.T) {
	e := newOIDCEnv(t, nil)
	if err := os.Chmod(e.secret, 0644); err != nil {
		t.Fatal(err)
	}
	if res := e.get(
		t,
		e.hub.URL+"/api/auth/oidc/login",
	); res.StatusCode != http.StatusInternalServerError {
		t.Fatalf("0644 secret: got %d", res.StatusCode)
	}
	if err := os.Chmod(e.secret, 0600); err != nil {
		t.Fatal(err)
	}
	if res := e.get(t, e.hub.URL+"/api/auth/oidc/login"); res.StatusCode != http.StatusFound {
		t.Fatalf("0600 secret reread: got %d", res.StatusCode)
	}
}

func TestOIDCPasswordLoginDisabled(t *testing.T) {
	e := newOIDCEnv(t, func(c *Config) {
		off := false
		c.Auth.PasswordLogin = &off
		c.PasswordBcrypt = ""
	})
	request(
		t,
		e.client,
		"POST",
		e.hub.URL+"/api/login",
		map[string]string{"password": "password"},
		403,
		nil,
	)
	var cfg struct {
		Password bool
		OIDC     map[string]string
	}
	request(t, e.client, "GET", e.hub.URL+"/api/auth/config", nil, 200, &cfg)
	if cfg.Password || cfg.OIDC == nil {
		t.Fatalf("auth config: %+v", cfg)
	}
	e.me(t, 401)
	if res := e.get(
		t,
		e.idp.authorize(t, e.beginLogin(t, ""), goodClaims()),
	); res.StatusCode != http.StatusFound {
		t.Fatalf("got %d", res.StatusCode)
	}
	e.me(t, 200)
}

func TestAuthConfigValidation(t *testing.T) {
	hash, _ := bcrypt.GenerateFromPassword([]byte("password"), bcrypt.MinCost)
	off := false
	base := func() Config {
		return Config{PasswordBcrypt: string(hash), DataDir: t.TempDir()}
	}
	oidcOK := func() *OIDCConfig {
		return &OIDCConfig{
			Issuer:      "https://auth.example/",
			ClientID:    "c",
			RedirectURL: "https://hub.example" + oidcCallbackPath,
		}
	}
	cases := map[string]func(*Config){
		"password disabled without oidc": func(c *Config) { c.Auth.PasswordLogin = &off },
		"oidc missing client_id": func(c *Config) {
			c.Auth.OIDC = oidcOK()
			c.Auth.OIDC.ClientID = ""
		},
		"oidc wrong redirect path": func(c *Config) {
			c.Auth.OIDC = oidcOK()
			c.Auth.OIDC.RedirectURL = "https://hub.example/cb"
		},
		"forward without proxies": func(c *Config) { c.Auth.Forward = &ForwardConfig{} },
		"bad proxy": func(c *Config) {
			c.Auth.TrustedProxies = []string{"not-an-ip"}
		},
		"no bcrypt with password login": func(c *Config) { c.PasswordBcrypt = "" },
	}
	for name, mutate := range cases {
		c := base()
		mutate(&c)
		if h, err := New(c, nil); err == nil {
			h.Close()
			t.Errorf("%s: expected error", name)
		}
	}
	c := base()
	c.Auth.OIDC = oidcOK()
	h, err := New(c, nil)
	if err != nil {
		t.Fatal(err)
	}
	h.Close()
}

func forwardHub(t *testing.T, proxies []string) *httptest.Server {
	t.Helper()
	hash, _ := bcrypt.GenerateFromPassword([]byte("password"), bcrypt.MinCost)
	c := Config{PasswordBcrypt: string(hash), DataDir: t.TempDir()}
	c.Auth.Forward = &ForwardConfig{TrustedProxies: proxies}
	h, err := New(c, nil)
	if err != nil {
		t.Fatal(err)
	}
	s := httptest.NewServer(h.Handler())
	t.Cleanup(func() { h.Close(); s.Close() })
	return s
}

func TestAuthForwardOnlyFromTrustedProxy(t *testing.T) {
	get := func(s *httptest.Server, header string) (int, map[string]string) {
		req, _ := http.NewRequest("GET", s.URL+"/api/me", nil)
		if header != "" {
			req.Header.Set("X-authentik-username", header)
			req.Header.Set("X-authentik-email", "alice@example.com")
			req.Header.Set("X-authentik-name", "Alice A")
		}
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		var out map[string]string
		json.NewDecoder(res.Body).Decode(&out)
		return res.StatusCode, out
	}
	trusted := forwardHub(t, []string{"127.0.0.1/32"})
	status, me := get(trusted, "alice")
	if status != 200 || me["method"] != "forward" || me["subject"] != "alice" ||
		me["name"] != "Alice A" ||
		me["email"] != "alice@example.com" {
		t.Fatalf("trusted proxy: %d %v", status, me)
	}
	if status, _ = get(trusted, ""); status != 401 {
		t.Fatalf("no header: got %d", status)
	}
	untrusted := forwardHub(t, []string{"203.0.113.9"})
	if status, _ = get(untrusted, "alice"); status != 401 {
		t.Fatalf("spoofed header from untrusted peer: got %d", status)
	}
	res, err := http.Get(untrusted.URL + "/api/state")
	if err != nil || res.StatusCode != 401 {
		t.Fatalf("state with no auth: %v %v", res, err)
	}
	req, _ := http.NewRequest("GET", trusted.URL+"/api/state", nil)
	req.Header.Set("X-authentik-username", "alice")
	if res, err = http.DefaultClient.Do(req); err != nil || res.StatusCode != 200 {
		t.Fatalf("state via forward auth: %v %v", res, err)
	}
}

func TestAuthMePasswordSession(t *testing.T) {
	_, s, c := testHub(t)
	request(t, c, "GET", s.URL+"/api/me", nil, 401, nil)
	login(t, c, s.URL)
	var me map[string]string
	request(t, c, "GET", s.URL+"/api/me", nil, 200, &me)
	if me["method"] != "password" || me["name"] == "" {
		t.Fatalf("me: %v", me)
	}
	var out map[string]any
	request(t, c, "POST", s.URL+"/api/logout", nil, 200, &out)
	if _, ok := out["end_session_url"]; ok {
		t.Fatalf("password logout must not return end_session_url: %v", out)
	}
	var cfg struct {
		Password bool
		OIDC     any
	}
	request(t, c, "GET", s.URL+"/api/auth/config", nil, 200, &cfg)
	if !cfg.Password || cfg.OIDC != nil {
		t.Fatalf("auth config: %+v", cfg)
	}
}

func TestAuthSecureCookieBehindTrustedProxy(t *testing.T) {
	hash, _ := bcrypt.GenerateFromPassword([]byte("password"), bcrypt.MinCost)
	run := func(proxies []string) (secure bool, status int) {
		c := Config{PasswordBcrypt: string(hash), DataDir: t.TempDir()}
		c.Auth.TrustedProxies = proxies
		h, err := New(c, nil)
		if err != nil {
			t.Fatal(err)
		}
		s := httptest.NewServer(h.Handler())
		defer func() { h.Close(); s.Close() }()
		host := strings.TrimPrefix(s.URL, "http://")
		req, _ := http.NewRequest(
			"POST",
			s.URL+"/api/login",
			strings.NewReader(`{"password":"password"}`),
		)
		req.Header.Set("X-Forwarded-Proto", "https")
		req.Header.Set("Origin", "https://"+host)
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		for _, ck := range res.Cookies() {
			if ck.Name == "switchboard" {
				secure = ck.Secure
			}
		}
		return secure, res.StatusCode
	}
	if secure, status := run([]string{"127.0.0.1"}); !secure || status != 200 {
		t.Fatalf("trusted proxy: secure=%v status=%d", secure, status)
	}
	if secure, status := run(nil); secure || status != 403 {
		t.Fatalf("untrusted proxy must not influence scheme: secure=%v status=%d", secure, status)
	}
}

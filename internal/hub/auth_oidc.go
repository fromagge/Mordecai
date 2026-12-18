package hub

import (
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"database/sql"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"net/url"
	"os"
	"strings"
	"sync"
	"time"

	"github.com/coreos/go-oidc/v3/oidc"
	"golang.org/x/crypto/bcrypt"
	"golang.org/x/oauth2"
)

const (
	flowCookieName   = "switchboard_oidc"
	flowCookiePath   = "/api/auth/oidc"
	flowCookieTTL    = 10 * time.Minute
	oidcCallbackPath = "/api/auth/oidc/callback"
	cookieKeySetting = "oidc_cookie_key"
	sessionTTL       = 30 * 24 * time.Hour
)

type AuthConfig struct {
	PasswordLogin  *bool          `toml:"password_login"`
	TrustedProxies []string       `toml:"trusted_proxies"`
	OIDC           *OIDCConfig    `toml:"oidc"`
	Forward        *ForwardConfig `toml:"forward"`
}

type OIDCConfig struct {
	Issuer           string   `toml:"issuer"`
	ClientID         string   `toml:"client_id"`
	ClientSecretFile string   `toml:"client_secret_file"`
	RedirectURL      string   `toml:"redirect_url"`
	Scopes           []string `toml:"scopes"`
	AllowedGroups    []string `toml:"allowed_groups"`
	AllowedEmails    []string `toml:"allowed_emails"`
	// AllowAll must be set explicitly to let every account of the issuer in
	// when neither allowlist is set; otherwise nobody gets in.
	AllowAll bool   `toml:"allow_all"`
	Label    string `toml:"label"`
}

type ForwardConfig struct {
	Header         string   `toml:"header"`
	EmailHeader    string   `toml:"email_header"`
	NameHeader     string   `toml:"name_header"`
	TrustedProxies []string `toml:"trusted_proxies"`
}

type identity struct {
	Name        string `json:"name"`
	Email       string `json:"email"`
	Subject     string `json:"subject"`
	Method      string `json:"method"`
	DisplayName string `json:"display_name,omitempty"`
	Avatar      string `json:"avatar,omitempty"`
}

type identityKey struct{}

type authState struct {
	password bool
	trusted  []*net.IPNet

	mu         sync.Mutex
	provider   *oidc.Provider
	endSession string
	key        []byte
}

func (c AuthConfig) passwordEnabled() bool { return c.PasswordLogin == nil || *c.PasswordLogin }

func newAuthState(c *Config) (*authState, error) {
	a := &authState{password: c.Auth.passwordEnabled()}
	if a.password {
		if _, err := bcrypt.Cost([]byte(c.PasswordBcrypt)); err != nil {
			return nil, fmt.Errorf("password_bcrypt: %w", err)
		}
	}
	proxies := append([]string(nil), c.Auth.TrustedProxies...)
	if o := c.Auth.OIDC; o != nil {
		cp := *o
		if cp.Issuer == "" || cp.ClientID == "" || cp.RedirectURL == "" {
			return nil, fmt.Errorf("auth.oidc requires issuer, client_id and redirect_url")
		}
		u, err := url.Parse(cp.RedirectURL)
		if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" ||
			u.Path != oidcCallbackPath {
			return nil, fmt.Errorf(
				"auth.oidc.redirect_url must be an absolute http(s) URL ending in %s",
				oidcCallbackPath,
			)
		}
		if len(cp.Scopes) == 0 {
			cp.Scopes = []string{oidc.ScopeOpenID, "profile", "email", "groups"}
		}
		if cp.Label == "" {
			cp.Label = "Sign in with Authentik"
		}
		c.Auth.OIDC = &cp
		if cp.ClientSecretFile != "" {
			if _, err := readSecretFile(cp.ClientSecretFile); err != nil {
				slog.Warn(
					"auth.oidc client secret unusable; OIDC login will fail until fixed",
					"error",
					err,
				)
			}
		}
	}
	if f := c.Auth.Forward; f != nil {
		cp := *f
		if cp.Header == "" {
			cp.Header = "X-authentik-username"
		}
		if cp.EmailHeader == "" {
			cp.EmailHeader = "X-authentik-email"
		}
		if cp.NameHeader == "" {
			cp.NameHeader = "X-authentik-name"
		}
		proxies = append(proxies, cp.TrustedProxies...)
		if len(proxies) == 0 {
			return nil, fmt.Errorf("auth.forward requires trusted_proxies")
		}
		c.Auth.Forward = &cp
	}
	if !a.password && c.Auth.OIDC == nil && c.Auth.Forward == nil {
		return nil, fmt.Errorf("auth.password_login=false requires auth.oidc (or auth.forward)")
	}
	for _, p := range proxies {
		n, err := parseProxy(p)
		if err != nil {
			return nil, err
		}
		a.trusted = append(a.trusted, n)
	}
	return a, nil
}

func parseProxy(s string) (*net.IPNet, error) {
	if !strings.Contains(s, "/") {
		ip := net.ParseIP(s)
		if ip == nil {
			return nil, fmt.Errorf("trusted_proxies: invalid address %q", s)
		}
		bits := 128
		if ip.To4() != nil {
			ip, bits = ip.To4(), 32
		}
		return &net.IPNet{IP: ip, Mask: net.CIDRMask(bits, bits)}, nil
	}
	_, n, err := net.ParseCIDR(s)
	if err != nil {
		return nil, fmt.Errorf("trusted_proxies: %w", err)
	}
	return n, nil
}

func (h *Hub) trustedProxy(r *http.Request) bool {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		host = r.RemoteAddr
	}
	ip := net.ParseIP(host)
	if ip == nil {
		return false
	}
	for _, n := range h.authn.trusted {
		if n.Contains(ip) {
			return true
		}
	}
	return false
}

func (h *Hub) secure(r *http.Request) bool {
	if r.TLS != nil {
		return true
	}
	proto, _, _ := strings.Cut(r.Header.Get("X-Forwarded-Proto"), ",")
	return strings.EqualFold(strings.TrimSpace(proto), "https") && h.trustedProxy(r)
}

func (h *Hub) forwardIdentity(r *http.Request) (identity, bool) {
	f := h.Config.Auth.Forward
	if f == nil || !h.trustedProxy(r) {
		return identity{}, false
	}
	user := strings.TrimSpace(r.Header.Get(f.Header))
	if user == "" {
		return identity{}, false
	}
	name := strings.TrimSpace(r.Header.Get(f.NameHeader))
	if name == "" {
		name = user
	}
	return identity{
		Name:    name,
		Email:   strings.TrimSpace(r.Header.Get(f.EmailHeader)),
		Subject: user,
		Method:  "forward",
	}, true
}

func (h *Hub) authenticate(w http.ResponseWriter, r *http.Request) (identity, int, error) {
	if id, ok := h.forwardIdentity(r); ok {
		return id, 0, nil
	}
	c, err := r.Cookie("switchboard")
	if err != nil {
		return identity{}, 401, fmt.Errorf("login required")
	}
	expiry := time.Now().Add(sessionTTL)
	var id identity
	err = h.db.QueryRow(
		`UPDATE ui_sessions
		SET expires_at=?
		WHERE token_hash=? AND expires_at>?
		RETURNING method,subject,name,email`,
		expiry.Unix(),
		tokenHash(c.Value), time.Now().Unix()).
		Scan(&id.Method, &id.Subject, &id.Name, &id.Email)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return identity{}, 401, fmt.Errorf("login required")
		}
		return identity{}, 500, err
	}
	h.setSessionCookie(w, r, c.Value, expiry)
	return id, 0, nil
}

func (h *Hub) createSession(w http.ResponseWriter, r *http.Request, id identity) error {
	token := newID() + newID()
	expiry := time.Now().Add(sessionTTL)
	if _, err := h.db.Exec(
		`INSERT INTO ui_sessions(token_hash,expires_at,method,subject,name,email)
		VALUES(?,?,?,?,?,?)`,
		tokenHash(token), expiry.Unix(), id.Method, id.Subject, id.Name, id.Email); err != nil {
		return err
	}
	if old, err := r.Cookie("switchboard"); err == nil {
		h.db.Exec("DELETE FROM ui_sessions WHERE token_hash=?", tokenHash(old.Value))
	}
	h.db.Exec("DELETE FROM ui_sessions WHERE expires_at<=?", time.Now().Unix())
	h.setSessionCookie(w, r, token, expiry)
	return nil
}

func (h *Hub) setSessionCookie(
	w http.ResponseWriter,
	r *http.Request,
	token string,
	expiry time.Time,
) {
	http.SetCookie(
		w,
		&http.Cookie{
			Name:     "switchboard",
			Value:    token,
			Path:     "/",
			HttpOnly: true,
			Secure:   h.secure(r),
			SameSite: http.SameSiteStrictMode,
			Expires:  expiry,
		},
	)
}

func (h *Hub) registerAuth(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/auth/config", h.authConfig)
	mux.HandleFunc("GET /api/auth/oidc/login", h.oidcLogin)
	mux.HandleFunc("GET "+oidcCallbackPath, h.oidcCallback)
	mux.Handle("GET /api/me", h.auth(http.HandlerFunc(h.me)))
	mux.Handle("PATCH /api/me", h.auth(http.HandlerFunc(h.patchMe)))
	mux.Handle("POST /api/me/avatar", h.auth(http.HandlerFunc(h.meAvatar)))
	mux.Handle("DELETE /api/me/avatar", h.auth(http.HandlerFunc(h.meAvatar)))
}

func (h *Hub) authConfig(w http.ResponseWriter, r *http.Request) {
	var oidcInfo any
	if o := h.Config.Auth.OIDC; o != nil {
		oidcInfo = map[string]string{"label": o.Label}
	}
	respond(w, 200, map[string]any{"password": h.authn.password, "oidc": oidcInfo})
}

func (h *Hub) me(w http.ResponseWriter, r *http.Request) {
	id, _ := r.Context().Value(identityKey{}).(identity)
	if id.Method == "password" {
		if id.Subject == "" {
			id.Subject = "admin"
		}
		if id.Name == "" {
			id.Name = id.Subject
		}
	}
	id.DisplayName, id.Avatar = h.setting("profile.name"), h.setting("profile.avatar")
	respond(w, 200, id)
}

func (h *Hub) logoutURL(r *http.Request) string {
	c, err := r.Cookie("switchboard")
	if err != nil || h.Config.Auth.OIDC == nil {
		return ""
	}
	var method string
	if h.db.QueryRow("SELECT method FROM ui_sessions WHERE token_hash=?", tokenHash(c.Value)).
		Scan(&method) !=
		nil ||
		method != "oidc" {
		return ""
	}
	ctx, cancel := context.WithTimeout(r.Context(), 3*time.Second)
	defer cancel()
	if _, err := h.oidcProvider(ctx); err != nil {
		return ""
	}
	h.authn.mu.Lock()
	end := h.authn.endSession
	h.authn.mu.Unlock()
	if end == "" {
		return ""
	}
	u, err := url.Parse(end)
	if err != nil {
		return ""
	}
	q := u.Query()
	q.Set("client_id", h.Config.Auth.OIDC.ClientID)
	u.RawQuery = q.Encode()
	return u.String()
}

func httpClient() *http.Client { return &http.Client{Timeout: 10 * time.Second} }

func (h *Hub) oidcProvider(ctx context.Context) (*oidc.Provider, error) {
	a := h.authn
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.provider != nil {
		return a.provider, nil
	}
	ctx, cancel := context.WithTimeout(oidc.ClientContext(ctx, httpClient()), 10*time.Second)
	defer cancel()
	p, err := oidc.NewProvider(ctx, h.Config.Auth.OIDC.Issuer)
	if err != nil {
		return nil, err
	}
	var meta struct {
		EndSession string `json:"end_session_endpoint"`
	}
	p.Claims(&meta)
	a.provider, a.endSession = p, meta.EndSession
	return p, nil
}

func readSecretFile(path string) (string, error) {
	info, err := os.Stat(path)
	if err != nil || !info.Mode().IsRegular() || info.Mode().Perm() != 0600 ||
		info.Mode()&(os.ModeSetuid|os.ModeSetgid|os.ModeSticky) != 0 {
		return "", fmt.Errorf("OIDC client secret file must be a regular file with mode 0600")
	}
	b, err := os.ReadFile(path)
	if err != nil {
		return "", fmt.Errorf("read OIDC client secret file: %w", err)
	}
	return strings.TrimSpace(string(b)), nil
}

func (h *Hub) oauthConfig(p *oidc.Provider) (*oauth2.Config, error) {
	o := h.Config.Auth.OIDC
	var secret string
	if o.ClientSecretFile != "" {
		var err error
		if secret, err = readSecretFile(o.ClientSecretFile); err != nil {
			return nil, err
		}
	}
	return &oauth2.Config{
		ClientID:     o.ClientID,
		ClientSecret: secret,
		Endpoint:     p.Endpoint(),
		RedirectURL:  o.RedirectURL,
		Scopes:       o.Scopes,
	}, nil
}

func safeNext(next string) string {
	if next == "" || next[0] != '/' || strings.HasPrefix(next, "//") ||
		strings.ContainsRune(next, '\\') {
		return "/"
	}
	for _, r := range next {
		if r < 0x20 || r == 0x7f {
			return "/"
		}
	}
	u, err := url.Parse(next)
	if err != nil || u.Scheme != "" || u.Host != "" || u.User != nil {
		return "/"
	}
	return next
}

type flowState struct {
	State    string `json:"s"`
	Nonce    string `json:"n"`
	Verifier string `json:"v"`
	Next     string `json:"x"`
	Expires  int64  `json:"e"`
}

func (h *Hub) cookieKey() ([]byte, error) {
	a := h.authn
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.key != nil {
		return a.key, nil
	}
	fresh := make([]byte, 32)
	if _, err := rand.Read(fresh); err != nil {
		return nil, err
	}
	if _, err := h.db.Exec(
		"INSERT OR IGNORE INTO settings(key,value) VALUES(?,?)",
		cookieKeySetting,
		hex.EncodeToString(fresh),
	); err != nil {
		return nil, err
	}
	var stored string
	if err := h.db.QueryRow("SELECT value FROM settings WHERE key=?", cookieKeySetting).
		Scan(&stored); err != nil {
		return nil, err
	}
	key, err := hex.DecodeString(stored)
	if err != nil || len(key) != 32 {
		return nil, fmt.Errorf("invalid stored %s", cookieKeySetting)
	}
	a.key = key
	return key, nil
}

func (h *Hub) signFlow(f flowState) (string, error) {
	key, err := h.cookieKey()
	if err != nil {
		return "", err
	}
	payload, _ := json.Marshal(f)
	body := base64.RawURLEncoding.EncodeToString(payload)
	mac := hmac.New(sha256.New, key)
	mac.Write([]byte(body))
	return body + "." + base64.RawURLEncoding.EncodeToString(mac.Sum(nil)), nil
}

func (h *Hub) verifyFlow(value string) (flowState, error) {
	var f flowState
	key, err := h.cookieKey()
	if err != nil {
		return f, err
	}
	body, sig, ok := strings.Cut(value, ".")
	if !ok {
		return f, fmt.Errorf("malformed login cookie")
	}
	got, err := base64.RawURLEncoding.DecodeString(sig)
	if err != nil {
		return f, fmt.Errorf("malformed login cookie")
	}
	mac := hmac.New(sha256.New, key)
	mac.Write([]byte(body))
	if !hmac.Equal(got, mac.Sum(nil)) {
		return f, fmt.Errorf("invalid login cookie signature")
	}
	payload, err := base64.RawURLEncoding.DecodeString(body)
	if err != nil || json.Unmarshal(payload, &f) != nil {
		return f, fmt.Errorf("malformed login cookie")
	}
	if time.Now().Unix() > f.Expires {
		return f, fmt.Errorf("login attempt expired")
	}
	return f, nil
}

func (h *Hub) setFlowCookie(
	w http.ResponseWriter,
	r *http.Request,
	value string,
	ttl time.Duration,
) {
	c := &http.Cookie{
		Name:     flowCookieName,
		Value:    value,
		Path:     flowCookiePath,
		HttpOnly: true,
		Secure:   h.secure(r),
		SameSite: http.SameSiteLaxMode,
		MaxAge:   int(ttl.Seconds()),
	}
	if ttl <= 0 {
		c.MaxAge = -1
	}
	http.SetCookie(w, c)
}

func randomToken() string {
	b := make([]byte, 24)
	if _, err := rand.Read(b); err != nil {
		panic(err)
	}
	return base64.RawURLEncoding.EncodeToString(b)
}

func (h *Hub) oidcLogin(w http.ResponseWriter, r *http.Request) {
	if h.Config.Auth.OIDC == nil {
		http.NotFound(w, r)
		return
	}
	p, err := h.oidcProvider(r.Context())
	if err != nil {
		slog.Error("oidc discovery", "error", err)
		http.Error(w, "identity provider unavailable; try again shortly", http.StatusBadGateway)
		return
	}
	cfg, err := h.oauthConfig(p)
	if err != nil {
		slog.Error("oidc config", "error", err)
		http.Error(w, "OIDC login is misconfigured", http.StatusInternalServerError)
		return
	}
	f := flowState{
		State:    randomToken(),
		Nonce:    randomToken(),
		Verifier: oauth2.GenerateVerifier(),
		Next:     safeNext(r.URL.Query().Get("next")),
		Expires:  time.Now().Add(flowCookieTTL).Unix(),
	}
	cookie, err := h.signFlow(f)
	if err != nil {
		http.Error(w, "internal error", http.StatusInternalServerError)
		return
	}
	h.setFlowCookie(w, r, cookie, flowCookieTTL)
	w.Header().Set("Cache-Control", "no-store")
	http.Redirect(
		w,
		r,
		cfg.AuthCodeURL(f.State, oauth2.S256ChallengeOption(f.Verifier), oidc.Nonce(f.Nonce)),
		http.StatusFound,
	)
}

func (h *Hub) oidcCallback(w http.ResponseWriter, r *http.Request) {
	o := h.Config.Auth.OIDC
	if o == nil {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	c, err := r.Cookie(flowCookieName)
	if err != nil {
		http.Error(w, "login session missing or expired; start again", http.StatusBadRequest)
		return
	}
	h.setFlowCookie(w, r, "", 0)
	f, err := h.verifyFlow(c.Value)
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	q := r.URL.Query()
	if subtle.ConstantTimeCompare([]byte(q.Get("state")), []byte(f.State)) != 1 {
		http.Error(w, "state mismatch", http.StatusBadRequest)
		return
	}
	if e := q.Get("error"); e != "" {
		http.Error(w, "login denied by identity provider: "+e, http.StatusForbidden)
		return
	}
	code := q.Get("code")
	if code == "" {
		http.Error(w, "missing authorization code", http.StatusBadRequest)
		return
	}
	p, err := h.oidcProvider(r.Context())
	if err != nil {
		slog.Error("oidc discovery", "error", err)
		http.Error(w, "identity provider unavailable; try again shortly", http.StatusBadGateway)
		return
	}
	cfg, err := h.oauthConfig(p)
	if err != nil {
		slog.Error("oidc config", "error", err)
		http.Error(w, "OIDC login is misconfigured", http.StatusInternalServerError)
		return
	}
	ctx, cancel := context.WithTimeout(
		oidc.ClientContext(r.Context(), httpClient()),
		20*time.Second,
	)
	defer cancel()
	tok, err := cfg.Exchange(ctx, code, oauth2.VerifierOption(f.Verifier))
	if err != nil {
		slog.Error("oidc token exchange failed")
		http.Error(w, "token exchange failed", http.StatusBadGateway)
		return
	}
	raw, _ := tok.Extra("id_token").(string)
	if raw == "" {
		http.Error(w, "identity provider returned no id_token", http.StatusBadGateway)
		return
	}
	idt, err := p.Verifier(&oidc.Config{ClientID: o.ClientID}).Verify(ctx, raw)
	if err != nil {
		slog.Error("oidc identity token verification failed")
		http.Error(w, "invalid id_token", http.StatusUnauthorized)
		return
	}
	if subtle.ConstantTimeCompare([]byte(idt.Nonce), []byte(f.Nonce)) != 1 {
		http.Error(w, "nonce mismatch", http.StatusBadRequest)
		return
	}
	var claims struct {
		Name              string `json:"name"`
		PreferredUsername string `json:"preferred_username"`
		Email             string `json:"email"`
		EmailVerified     *bool  `json:"email_verified"`
		Groups            groups `json:"groups"`
	}
	if err := idt.Claims(&claims); err != nil {
		http.Error(w, "invalid id_token claims", http.StatusUnauthorized)
		return
	}
	// An email only counts for allowed_emails when the provider says it was verified (or doesn't
	// say at all).
	verifiedEmail := claims.Email
	if claims.EmailVerified != nil && !*claims.EmailVerified {
		verifiedEmail = ""
	}
	if !oidcAllowed(o, claims.Groups, verifiedEmail) {
		slog.Warn("oidc login rejected", "subject", idt.Subject, "email", claims.Email)
		http.Error(w, "your account is not allowed to use Switchboard", http.StatusForbidden)
		return
	}
	name := claims.Name
	if name == "" {
		name = claims.PreferredUsername
	}
	if name == "" {
		name = claims.Email
	}
	if err := h.createSession(
		w,
		r,
		identity{Name: name, Email: claims.Email, Subject: idt.Subject, Method: "oidc"},
	); err != nil {
		http.Error(w, "internal error", http.StatusInternalServerError)
		return
	}
	http.Redirect(w, r, safeNext(f.Next), http.StatusFound)
}

type groups []string

func (g *groups) UnmarshalJSON(b []byte) error {
	var many []string
	if json.Unmarshal(b, &many) == nil {
		*g = many
		return nil
	}
	var one string
	if err := json.Unmarshal(b, &one); err != nil {
		*g = nil
		return nil
	}
	*g = []string{one}
	return nil
}

func oidcAllowed(o *OIDCConfig, userGroups []string, email string) bool {
	if len(o.AllowedGroups) == 0 && len(o.AllowedEmails) == 0 {
		return o.AllowAll
	}
	for _, want := range o.AllowedGroups {
		for _, have := range userGroups {
			if want == have {
				return true
			}
		}
	}
	for _, want := range o.AllowedEmails {
		if email != "" && strings.EqualFold(want, email) {
			return true
		}
	}
	return false
}

func MintSession(c Config, name string, ttl time.Duration) (string, time.Time, error) {
	db, err := openDB(c.DataDir)
	if err != nil {
		return "", time.Time{}, err
	}
	defer db.Close()
	token := newID() + newID()
	expiry := time.Now().Add(ttl)
	_, err = db.Exec(
		"INSERT INTO ui_sessions(token_hash,expires_at,method,subject,name,email) VALUES(?,?,?,?,?,?)",
		tokenHash(token),
		expiry.Unix(),
		"shell",
		name,
		name,
		"",
	)
	return token, expiry, err
}

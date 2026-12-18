package hub

import (
	"fmt"
	"net"
	"net/http"
	"strings"
	"sync"
	"time"
)

type loginWindow struct {
	start time.Time
	count int
}
type loginLimiter struct {
	mu      sync.Mutex
	clients map[string]loginWindow
}

// Password guesses per client per minute; OIDC redirects get more room.
const (
	passwordTriesPerMinute = 10
	oidcTriesPerMinute     = 60
)

// allow counts one attempt for key and reports whether it is within perMinute.
func (l *loginLimiter) allow(addr string, perMinute int) bool {
	return l.take(addr, perMinute, true)
}

// blocked reports whether key already used up perMinute, without counting.
func (l *loginLimiter) blocked(addr string, perMinute int) bool {
	return !l.take(addr, perMinute, false)
}

func (l *loginLimiter) take(addr string, perMinute int, count bool) bool {
	host := addr
	now := time.Now()
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.clients == nil {
		l.clients = make(map[string]loginWindow)
	}
	v := l.clients[host]
	if now.Sub(v.start) >= time.Minute {
		v = loginWindow{start: now}
	}
	if v.count >= perMinute {
		return false
	}
	if _, ok := l.clients[host]; !ok && len(l.clients) >= 1024 {
		for k, w := range l.clients {
			if now.Sub(w.start) >= time.Minute {
				delete(l.clients, k)
			}
		}
		if len(l.clients) >= 1024 {
			return false
		}
	}
	if count {
		v.count++
	}
	l.clients[host] = v
	return true
}

// clientIP is the browser's address: the proxy's own address unless the
// request came through a trusted proxy, then the address it forwarded.
func (h *Hub) clientIP(r *http.Request) string {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		host = r.RemoteAddr
	}
	if h.trustedProxy(r) {
		if xff := r.Header.Get("X-Forwarded-For"); xff != "" {
			parts := strings.Split(xff, ",")
			if ip := strings.TrimSpace(parts[len(parts)-1]); net.ParseIP(ip) != nil {
				return ip
			}
		}
	}
	return host
}

func (h *Hub) protect(next http.Handler) http.Handler {
	loginSlots := make(chan struct{}, 4)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().
			Set("Content-Security-Policy", "default-src 'self'; "+
				"script-src 'self'; "+
				"style-src 'self' 'unsafe-inline'; "+
				"img-src 'self' data: blob: https:; "+
				"font-src 'self'; "+
				"connect-src 'self'; "+
				"media-src 'self' blob:; "+
				"frame-src 'self' blob:; "+
				"object-src 'none'; "+
				"base-uri 'none'; "+
				"frame-ancestors 'none'; "+
				"form-action 'self'")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Referrer-Policy", "same-origin")
		w.Header().Set("X-Frame-Options", "DENY")
		w.Header().Set("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
		if h.secure(r) {
			w.Header().Set("Strict-Transport-Security", "max-age=31536000")
		}
		if strings.HasPrefix(r.URL.Path, "/api/") {
			w.Header().Set("Cache-Control", "no-store")
		}
		if r.Method != "GET" && r.Method != "HEAD" && r.Method != "OPTIONS" {
			if r.Header.Get("Sec-Fetch-Site") == "cross-site" || !h.sameOrigin(r) {
				fail(w, 403, fmt.Errorf("cross-origin request denied"))
				return
			}
		}
		if r.URL.Path == "/api/login" || r.URL.Path == "/api/auth/oidc/login" ||
			r.URL.Path == "/api/auth/oidc/callback" {
			// Failed passwords count (in login); OIDC round trips count every request.
			key := r.URL.Path + "|" + h.clientIP(r)
			if r.URL.Path == "/api/login" && h.loginLimiter.blocked(key, passwordTriesPerMinute) ||
				r.URL.Path != "/api/login" && !h.loginLimiter.allow(key, oidcTriesPerMinute) {
				w.Header().Set("Retry-After", "60")
				fail(w, 429, fmt.Errorf("too many login attempts"))
				return
			}
		}
		if r.URL.Path == "/api/login" {
			select {
			case loginSlots <- struct{}{}:
				defer func() { <-loginSlots }()
			default:
				w.Header().Set("Retry-After", "1")
				fail(w, 429, fmt.Errorf("login busy"))
				return
			}
		}
		next.ServeHTTP(w, r)
	})
}

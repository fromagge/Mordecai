package hub

import (
	"compress/gzip"
	"net/http"
	"strings"
	"sync"
)

// gzipMinBytes is the smallest declared body worth compressing.
const gzipMinBytes = 1024

var gzipPool = sync.Pool{New: func() any { return gzip.NewWriter(nil) }}

// gzipAPI compresses JSON/text /api/ responses for clients that ask for it.
// Upgrades (WebSocket), ranges, and non-text bodies (images, media, downloads)
// pass through untouched.
func gzipAPI(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !strings.HasPrefix(r.URL.Path, "/api/") ||
			r.Method == http.MethodHead ||
			r.Header.Get("Upgrade") != "" ||
			r.Header.Get("Range") != "" ||
			!acceptsGzip(r.Header.Get("Accept-Encoding")) {
			next.ServeHTTP(w, r)
			return
		}
		gw := &gzipWriter{ResponseWriter: w}
		defer gw.close()
		next.ServeHTTP(gw, r)
	})
}

type gzipWriter struct {
	http.ResponseWriter
	zw      *gzip.Writer
	started bool
}

func (g *gzipWriter) start(status int) {
	if g.started {
		return
	}
	g.started = true
	h := g.Header()
	ct := h.Get("Content-Type")
	compress := h.Get("Content-Encoding") == "" &&
		h.Get("Content-Range") == "" &&
		status != http.StatusNoContent && status != http.StatusNotModified &&
		(strings.HasPrefix(ct, "application/json") || strings.HasPrefix(ct, "text/")) &&
		!strings.HasPrefix(ct, "text/event-stream")
	if compress && h.Get("Content-Length") != "" {
		// A declared body below the threshold is not worth it.
		var n int
		for _, c := range h.Get("Content-Length") {
			n = n*10 + int(c-'0')
			if c < '0' || c > '9' || n > gzipMinBytes {
				break
			}
		}
		compress = n >= gzipMinBytes
	}
	if compress {
		h.Add("Vary", "Accept-Encoding")
		h.Set("Content-Encoding", "gzip")
		h.Del("Content-Length")
		g.zw = gzipPool.Get().(*gzip.Writer)
		g.zw.Reset(g.ResponseWriter)
	}
	g.ResponseWriter.WriteHeader(status)
}

func (g *gzipWriter) WriteHeader(status int) { g.start(status) }

func (g *gzipWriter) Write(b []byte) (int, error) {
	g.start(http.StatusOK)
	if g.zw != nil {
		return g.zw.Write(b)
	}
	return g.ResponseWriter.Write(b)
}

func (g *gzipWriter) Flush() {
	if g.zw != nil {
		g.zw.Flush()
	}
	if f, ok := g.ResponseWriter.(http.Flusher); ok {
		f.Flush()
	}
}

func (g *gzipWriter) Unwrap() http.ResponseWriter { return g.ResponseWriter }

func (g *gzipWriter) close() {
	if g.zw != nil {
		g.zw.Close()
		g.zw.Reset(nil)
		gzipPool.Put(g.zw)
	}
}

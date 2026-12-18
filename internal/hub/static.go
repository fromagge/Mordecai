package hub

import (
	"bytes"
	"compress/gzip"
	"crypto/sha256"
	"fmt"
	"io/fs"
	"mime"
	"net/http"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"
)

// The installable-app manifest; Go's built-in types don't know it.
func init() { mime.AddExtensionType(".webmanifest", "application/manifest+json") }

type staticAsset struct {
	once             sync.Once
	err              error
	data, compressed []byte
	etag             string
}

func (h *Hub) serveAsset(w http.ResponseWriter, r *http.Request, path string) {
	h.staticMu.Lock()
	if h.static == nil {
		h.static = make(map[string]*staticAsset)
	}
	a := h.static[path]
	if a == nil {
		a = &staticAsset{}
		h.static[path] = a
	}
	h.staticMu.Unlock()
	a.once.Do(func() {
		a.data, a.err = fs.ReadFile(h.assets, path)
		if a.err != nil {
			return
		}
		a.etag = fmt.Sprintf(`"%x"`, sha256.Sum256(a.data))
		if len(a.data) > 1024 &&
			(strings.HasSuffix(path, ".js") || strings.HasSuffix(path, ".css") ||
				strings.HasSuffix(path, ".html") || strings.HasSuffix(path, ".svg")) {
			var b bytes.Buffer
			z, _ := gzip.NewWriterLevel(&b, gzip.BestCompression)
			z.Write(a.data)
			z.Close()
			if b.Len() < len(a.data) {
				a.compressed = b.Bytes()
			}
		}
	})
	if a.err != nil {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Cache-Control", "no-cache")
	if strings.HasPrefix(path, "assets/") {
		w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
	}
	w.Header().Set("Content-Type", mime.TypeByExtension(filepath.Ext(path)))
	w.Header().Set("Vary", "Accept-Encoding")
	data, tag := a.data, a.etag
	if len(a.compressed) > 0 && acceptsGzip(r.Header.Get("Accept-Encoding")) {
		data = a.compressed
		tag = strings.TrimSuffix(tag, `"`) + `-gzip"`
		w.Header().Set("Content-Encoding", "gzip")
	}
	w.Header().Set("ETag", tag)
	http.ServeContent(w, r, path, time.Time{}, bytes.NewReader(data))
}
func acceptsGzip(header string) bool {
	for _, part := range strings.Split(header, ",") {
		bits := strings.Split(strings.TrimSpace(part), ";")
		if bits[0] == "gzip" {
			for _, p := range bits[1:] {
				if q, ok := strings.CutPrefix(strings.TrimSpace(p), "q="); ok {
					weight, err := strconv.ParseFloat(q, 64)
					if err != nil || weight <= 0 {
						return false
					}
				}
			}
			return true
		}
	}
	return false
}

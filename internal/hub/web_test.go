package hub

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func TestWebSearchShapesSearXNGReply(t *testing.T) {
	var got http.Header
	var query string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got, query = r.Header, r.URL.RawQuery
		w.Write([]byte(`{"results":[` +
			`{"title":"A","url":"https://a.example","content":"` + strings.Repeat("x", 500) +
			`","engines":["brave"]},{"title":"B","url":"https://b.example","content":"b"}],` +
			`"suggestions":["a b"],"unresponsive_engines":[["google","access denied"]]}`))
	}))
	defer srv.Close()
	h := &Hub{Config: Config{Search: SearchConfig{URL: srv.URL}}}
	out, err := h.webSearch(json.RawMessage(`{"query":"casco moto","category":"it","limit":1}`))
	if err != nil {
		t.Fatal(err)
	}
	b, _ := json.Marshal(out)
	s := string(b)
	for _, want := range []string{`"title":"A"`, `"engines_failed":["google: access denied"]`, `"suggestions"`} {
		if !strings.Contains(s, want) {
			t.Errorf("missing %s in %s", want, s)
		}
	}
	if strings.Contains(s, `"B"`) || strings.Contains(s, strings.Repeat("x", 401)) {
		t.Errorf("limit or snippet cap ignored: %s", s)
	}
	if got.Get("X-Real-IP") == "" || !strings.Contains(query, "categories=it") ||
		!strings.Contains(query, "format=json") {
		t.Errorf("request %v %s", got, query)
	}
	for _, bad := range []string{`{"query":""}`, `{"query":"x","category":"files"}`} {
		if _, err := h.webSearch(json.RawMessage(bad)); err == nil {
			t.Errorf("%s accepted", bad)
		}
	}
}

func TestManifestListsAndServesSkills(t *testing.T) {
	dir := t.TempDir()
	h := &Hub{Config: Config{DownloadsDir: dir, Version: "v"}}
	if err := h.ReloadDownloads(); err != nil {
		t.Fatal(err)
	}
	if h.downloads.manifest.Skills != nil {
		t.Fatalf("skills listed without a bundle: %+v", h.downloads.manifest.Skills)
	}
	w := httptest.NewRecorder()
	h.download(w, httptest.NewRequest("GET", "/dl/manifest.json", nil))
	if strings.Contains(w.Body.String(), `"skills"`) ||
		strings.Contains(w.Body.String(), "plugins") {
		t.Fatalf("manifest %s", w.Body)
	}
	os.WriteFile(filepath.Join(dir, "skills.zip"), []byte("zip"), 0644)
	os.WriteFile(filepath.Join(dir, "secret.txt"), []byte("no"), 0644)
	if err := h.ReloadDownloads(); err != nil {
		t.Fatal(err)
	}
	sk := h.downloads.manifest.Skills
	sum := sha256.Sum256([]byte("zip"))
	if sk == nil || sk.Name != "skills.zip" || sk.Size != 3 ||
		sk.SHA256 != hex.EncodeToString(sum[:]) {
		t.Fatalf("skills %+v", sk)
	}
	w = httptest.NewRecorder()
	h.download(w, httptest.NewRequest("GET", "/dl/manifest.json", nil))
	if !strings.Contains(w.Body.String(), `"skills":{"name":"skills.zip"`) {
		t.Fatalf("manifest %s", w.Body)
	}
	for path, want := range map[string]int{
		"/dl/skills.zip":         200,
		"/dl/plugins/skills.zip": 404,
		"/dl/secret.txt":         404,
		"/dl/../secret.txt":      404,
		"/dl/skills.zip.bak":     404,
	} {
		w := httptest.NewRecorder()
		h.download(w, httptest.NewRequest("GET", path, nil))
		if w.Code != want {
			t.Errorf("%s: %d, want %d", path, w.Code, want)
		}
	}
}

func TestWebSearchResolvesBraveRedirects(t *testing.T) {
	brave := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/go/v1/good" {
			w.Write([]byte(`<p>to <a class="destination svelte-x" href="https://www.pcmag.com/picks/gpus?a=1&amp;b=2">x</a></p>`))
			return
		}
		w.Write([]byte(`<html>nothing</html>`))
	}))
	defer brave.Close()
	old := braveOrigin
	braveOrigin = brave.URL
	defer func() { braveOrigin = old }()
	resetBrave(t)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte(`{"results":[` +
			`{"title":"Good","url":"http:///go/v1/good"},` +
			`{"title":"Bad","url":"http:///go/v1/bad"},` +
			`{"title":"Plain","url":"https://p.example/x"}]}`))
	}))
	defer srv.Close()
	h := &Hub{Config: Config{Search: SearchConfig{URL: srv.URL}}}
	out, err := h.webSearch(json.RawMessage(`{"query":"gpu"}`))
	if err != nil {
		t.Fatal(err)
	}
	res := out.(map[string]any)["results"].([]webResult)
	if len(res) != 2 || res[0].URL != "https://www.pcmag.com/picks/gpus?a=1&b=2" ||
		res[1].URL != "https://p.example/x" {
		t.Errorf("results: %+v", res)
	}
}

func resetBrave(t *testing.T) {
	brave.Lock()
	brave.cache, brave.pauseUntil = nil, time.Time{}
	brave.Unlock()
	t.Cleanup(func() {
		brave.Lock()
		brave.cache, brave.pauseUntil = nil, time.Time{}
		brave.Unlock()
	})
}

func TestWebSearchBraveLookupsAreGentle(t *testing.T) {
	var hits atomic.Int32
	status := 200
	braveSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		if status != 200 {
			w.WriteHeader(status)
			return
		}
		w.Write([]byte(`<a class="destination" href="https://site.example` + r.URL.Path + `">x</a>`))
	}))
	defer braveSrv.Close()
	old := braveOrigin
	braveOrigin = braveSrv.URL
	defer func() { braveOrigin = old }()
	resetBrave(t)
	results := ""
	for i := 0; i < 8; i++ {
		if i > 0 {
			results += ","
		}
		results += fmt.Sprintf(`{"title":"r%d","url":"http:///go/v1/t%d"}`, i, i)
	}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte(`{"results":[` + results + `]}`))
	}))
	defer srv.Close()
	h := &Hub{Config: Config{Search: SearchConfig{URL: srv.URL}}}
	search := func() []webResult {
		out, err := h.webSearch(json.RawMessage(`{"query":"gpu"}`))
		if err != nil {
			t.Fatal(err)
		}
		return out.(map[string]any)["results"].([]webResult)
	}
	// Capped: 8 hostless links, only maxBraveLookups fetched.
	if res := search(); len(res) != maxBraveLookups || hits.Load() != maxBraveLookups {
		t.Fatalf("first search: %d results, %d brave hits", len(res), hits.Load())
	}
	// Cached: the same links again cost nothing new for the first three.
	res := search()
	if len(res) != 2*maxBraveLookups || hits.Load() != 2*maxBraveLookups ||
		res[0].URL != "https://site.example/go/v1/t0" {
		t.Fatalf("second search: %+v, %d brave hits", res, hits.Load())
	}
	// 429 pauses lookups: one failed hit, then none.
	status = 429
	search()
	before := hits.Load()
	if before != 2*maxBraveLookups+1 {
		t.Fatalf("429: %d brave hits, want one more", before)
	}
	search()
	if hits.Load() != before {
		t.Fatalf("paused but brave was hit again")
	}
}

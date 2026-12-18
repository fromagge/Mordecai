package hub

import (
	"compress/gzip"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"testing/fstest"
	"time"
)

func TestPrivateAPIRoutes(t *testing.T) {
	h, _, _ := testHub(t)
	paths := []string{
		"state",
		"ws",
		"me",
		"me/avatar",
		"search",
		"metrics",
		"notification-reads",
		"projects",
		"projects/p",
		"projects/p/logo",
		"projects/p/notes",
		"projects/p/import",
		"projects/p/analyze",
		"projects/p/digest",
		"projects/p/reclassify",
		"projects/p/knowledge",
		"projects/p/workstreams",
		"projects/p/board",
		"projects/p/memory",
		"projects/p/memory/import-cli",
		"projects/p/memory/generate",
		"projects/p/roles",
		"projects/p/agents",
		"sessions",
		"sessions/bulk",
		"sessions/s",
		"sessions/s/events",
		"sessions/s/analysis",
		"sessions/s/analyze",
		"sessions/s/injected",
		"sessions/s/media",
		"terminals/t",
		"workstreams/w",
		"workstreams/w/merge",
		"memory/m",
		"roles/r",
		"board/1",
		"jobs",
		"nodes/n/rpc",
		"images/hash",
		"unknown",
	}
	for _, path := range paths {
		for _, method := range []string{"GET", "POST", "PUT", "PATCH", "DELETE"} {
			w := httptest.NewRecorder()
			r := httptest.NewRequest(method, "/api/"+path, strings.NewReader("{}"))
			h.Handler().ServeHTTP(w, r)
			if w.Code != 401 {
				t.Fatalf("%s %s escaped auth: %d", method, path, w.Code)
			}
		}
	}
}
func TestSecurityHeadersAndFetchMetadata(t *testing.T) {
	h, _, _ := testHub(t)
	for _, path := range []string{"/", "/api/state", "/dl/manifest.json", "/missing", "/install.sh"} {
		w := httptest.NewRecorder()
		r := httptest.NewRequest("GET", "https://example.test"+path, nil)
		h.Handler().ServeHTTP(w, r)
		for _, key := range []string{
			"Content-Security-Policy",
			"X-Content-Type-Options",
			"Referrer-Policy",
			"Permissions-Policy",
			"Strict-Transport-Security",
		} {
			if w.Header().Get(key) == "" {
				t.Fatalf("%s missing %s", path, key)
			}
		}
	}
	for _, path := range []string{"/api/login", "/api/logout", "/api/projects"} {
		w := httptest.NewRecorder()
		r := httptest.NewRequest("POST", path, strings.NewReader(`{"password":"password"}`))
		r.Header.Set("Sec-Fetch-Site", "cross-site")
		h.Handler().ServeHTTP(w, r)
		if w.Code != 403 {
			t.Fatalf("cross-site %s: %d", path, w.Code)
		}
	}
	w := httptest.NewRecorder()
	r := httptest.NewRequest("GET", "/api/state", nil)
	r.Header.Set("X-Forwarded-Proto", "https")
	h.Handler().ServeHTTP(w, r)
	if w.Header().Get("Strict-Transport-Security") != "" {
		t.Fatal("untrusted forwarded proto accepted")
	}
}
func TestLoginRotatesAndThrottles(t *testing.T) {
	h, s, c := testHub(t)
	login(t, c, s.URL)
	u, _ := http.NewRequest("GET", s.URL, nil)
	old := c.Jar.Cookies(u.URL)[0].Value
	login(t, c, s.URL)
	r := httptest.NewRequest("GET", "/api/state", nil)
	r.AddCookie(&http.Cookie{Name: "switchboard", Value: old})
	w := httptest.NewRecorder()
	h.Handler().ServeHTTP(w, r)
	if w.Code != 401 {
		t.Fatal("old login session survived rotation")
	}
	// Ten password tries a minute per client, then 429; another client is unaffected.
	try := func(addr string) int {
		r := httptest.NewRequest("POST", "/api/login", strings.NewReader(`{"password":"wrong"}`))
		r.RemoteAddr = addr
		w := httptest.NewRecorder()
		h.Handler().ServeHTTP(w, r)
		if w.Code == 429 && w.Header().Get("Retry-After") == "" {
			t.Fatal("429 without Retry-After")
		}
		return w.Code
	}
	for i := 0; i < passwordTriesPerMinute; i++ {
		if code := try("192.0.2.1:5678"); code == 429 {
			t.Fatalf("throttled after %d tries", i)
		}
	}
	if try("192.0.2.1:9999") != 429 {
		t.Fatal("login not throttled")
	}
	if try("192.0.2.2:1111") == 429 {
		t.Fatal("another client was throttled")
	}
}
func TestExistingDataPermissionsRepaired(t *testing.T) {
	dir := t.TempDir()
	db, err := openDB(dir)
	if err != nil {
		t.Fatal(err)
	}
	db.Close()
	for _, name := range []string{"knowledge", "images"} {
		os.MkdirAll(filepath.Join(dir, name, "nested"), 0755)
		os.WriteFile(filepath.Join(dir, name, "nested", "file"), []byte("private"), 0644)
	}
	os.Chmod(dir, 0755)
	os.Chmod(filepath.Join(dir, "switchboard.db"), 0644)
	db, err = openDB(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	for _, name := range []string{
		"", "switchboard.db", "switchboard.db-wal", "switchboard.db-shm", "knowledge", "images",
		"knowledge/nested", "images/nested/file",
	} {
		st, err := os.Stat(filepath.Join(dir, name))
		if err != nil {
			t.Fatal(err)
		}
		want := os.FileMode(0600)
		if st.IsDir() {
			want = 0700
		}
		if st.Mode().Perm() != want {
			t.Fatalf("%s: %o", name, st.Mode().Perm())
		}
	}
}
func TestStaticCompressionAndCaching(t *testing.T) {
	data := strings.Repeat("const greeting = 'hello';\n", 1000)
	h := &Hub{
		assets: fstest.MapFS{
			"assets/app-12345678.js": &fstest.MapFile{Data: []byte(data)},
			"index.html":             &fstest.MapFile{Data: []byte("<html></html>")},
		},
	}
	r := httptest.NewRequest("GET", "/assets/app-12345678.js", nil)
	r.Header.Set("Accept-Encoding", "gzip")
	w := httptest.NewRecorder()
	h.spa(w, r)
	z, err := gzip.NewReader(w.Body)
	if err != nil {
		t.Fatal(err)
	}
	raw, _ := io.ReadAll(z)
	z.Close()
	if string(raw) != data {
		t.Fatal("compressed asset changed")
	}
	if !strings.Contains(w.Header().Get("Cache-Control"), "immutable") {
		t.Fatal("missing immutable cache")
	}
	r.Header.Set("If-None-Match", w.Header().Get("ETag"))
	w = httptest.NewRecorder()
	h.spa(w, r)
	if w.Code != 304 || w.Body.Len() != 0 {
		t.Fatal("conditional request sent body")
	}
	r = httptest.NewRequest("GET", "/assets/app-12345678.js", nil)
	r.Header.Set("Accept-Encoding", "gzip;q=0")
	w = httptest.NewRecorder()
	h.spa(w, r)
	if w.Header().Get("Content-Encoding") != "" || w.Body.String() != data {
		t.Fatal("identity negotiation")
	}
	r = httptest.NewRequest("GET", "/chat", nil)
	w = httptest.NewRecorder()
	h.spa(w, r)
	if w.Header().Get("Cache-Control") != "no-cache" {
		t.Fatal("SPA entry cached forever")
	}
}
func TestFinishedJobsAndCacheBounded(t *testing.T) {
	k := knowledgeJobs{jobs: map[string]Job{}}
	for i := 0; i < 200; i++ {
		id := strings.Repeat("x", i+1)
		k.jobs[id] = Job{ID: id, Status: "done", created: int64(i)}
	}
	k.jobs["running"] = Job{ID: "running", Status: "running"}
	k.pruneFinished()
	if len(k.jobs) != 51 || k.jobs["running"].Status != "running" {
		t.Fatal("job eviction")
	}
	h, _, _ := testHub(t)
	for _, age := range []time.Duration{48 * time.Hour, 31 * 24 * time.Hour} {
		h.db.Exec(
			"INSERT INTO rpc_cache(key,node_id,method,result,fetched_at) VALUES(?,?,?,?,?)",
			age.String(),
			"n",
			"slack.permalink",
			"{}",
			time.Now().Add(-age).Unix(),
		)
	}
	h.pruneCache()
	var n int
	h.db.QueryRow("SELECT count(*) FROM rpc_cache").Scan(&n)
	if n != 1 {
		t.Fatal("cache retention lost long-lived permalinks or kept expired values")
	}
}

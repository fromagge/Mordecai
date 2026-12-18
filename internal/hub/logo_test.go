package hub

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"image"
	"image/color"
	"image/png"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"testing"
)

func pngBytes(t *testing.T) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, 2, 2))
	img.Set(0, 0, color.RGBA{255, 0, 0, 255})
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func rawRequest(
	t *testing.T,
	c *http.Client,
	method, url, contentType string,
	body []byte,
) (int, []byte, http.Header) {
	t.Helper()
	req, _ := http.NewRequest(method, url, bytes.NewReader(body))
	if contentType != "" {
		req.Header.Set("Content-Type", contentType)
	}
	res, err := c.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	b, _ := io.ReadAll(res.Body)
	return res.StatusCode, b, res.Header
}

func TestProjectLogo(t *testing.T) {
	h, s, c := testHub(t)
	logoURL := func(id string) string { return s.URL + "/api/projects/" + id + "/logo" }
	data := pngBytes(t)
	sum := sha256.Sum256(data)
	sha := hex.EncodeToString(sum[:])

	if code, _, _ := rawRequest(t, c, "POST", logoURL("x"), "image/png", data); code != 401 {
		t.Fatalf("unauthenticated upload: %d", code)
	}
	login(t, c, s.URL)
	var p Project
	request(
		t,
		c,
		"POST",
		s.URL+"/api/projects",
		map[string]any{"name": "Logo", "node_id": "laptop", "logo": "deadbeef"},
		201,
		&p,
	)
	if p.Logo != "" {
		t.Fatalf("POST set logo: %q", p.Logo)
	}

	req, _ := http.NewRequest("POST", logoURL(p.ID), bytes.NewReader(data))
	req.Header.Set("Content-Type", "image/png")
	req.Header.Set("Origin", "https://evil.example")
	if res, err := c.Do(req); err != nil || res.StatusCode != 403 {
		t.Fatalf("cross-origin upload: %v %v", res, err)
	} else {
		res.Body.Close()
	}

	for _, tc := range []struct {
		name, ct string
		body     []byte
		want     int
	}{
		{"svg", "image/svg+xml", []byte(`<svg xmlns="http://www.w3.org/2000/svg"></svg>`), 415},
		{"svg labelled png", "image/png", []byte(`<svg xmlns="http://www.w3.org/2000/svg"></svg>`), 415},
		{"text", "text/plain", []byte("hello"), 415},
		{"html labelled png", "image/png", []byte("<html><script>alert(1)</script></html>"), 415},
		{"empty", "image/png", nil, 400},
		{"oversized", "image/png", append(append([]byte{}, data...), make([]byte, maxLogoBytes)...), 413},
	} {
		if code, b, _ := rawRequest(t, c, "POST", logoURL(p.ID), tc.ct, tc.body); code != tc.want {
			t.Fatalf("%s: got %d want %d: %s", tc.name, code, tc.want, b)
		}
	}
	if code, _, _ := rawRequest(t, c, "POST", logoURL("missing"), "image/png", data); code != 404 {
		t.Fatalf("unknown project upload: %d", code)
	}
	if code, _, _ := rawRequest(t, c, "DELETE", logoURL("missing"), "", nil); code != 404 {
		t.Fatalf("unknown project delete: %d", code)
	}

	request(t, c, "GET", s.URL+"/api/state", nil, 200, nil)
	code, b, _ := rawRequest(t, c, "POST", logoURL(p.ID), "image/png", data)
	if code != 200 {
		t.Fatalf("upload: %d %s", code, b)
	}
	var up Project
	if err := json.Unmarshal(b, &up); err != nil || up.Logo != sha || up.ID != p.ID ||
		up.Name != "Logo" {
		t.Fatalf("upload result %s %v", b, err)
	}
	code, img, hdr := rawRequest(t, c, "GET", s.URL+"/api/images/"+sha, "", nil)
	if code != 200 || hdr.Get("Content-Type") != "image/png" || !bytes.Equal(img, data) {
		t.Fatalf("image: %d %s", code, hdr.Get("Content-Type"))
	}
	var state struct {
		Projects []Project `json:"projects"`
	}
	request(t, c, "GET", s.URL+"/api/state", nil, 200, &state)
	if len(state.Projects) != 1 || state.Projects[0].Logo != sha {
		t.Fatalf("state projects: %+v", state.Projects)
	}

	var patched Project
	request(
		t,
		c,
		"PATCH",
		s.URL+"/api/projects/"+p.ID,
		map[string]any{"name": "Renamed", "logo": ""},
		200,
		&patched,
	)
	if patched.Logo != sha || patched.Name != "Renamed" {
		t.Fatalf("patch result: %+v", patched)
	}
	request(t, c, "PATCH", s.URL+"/api/projects/"+p.ID, map[string]any{"logo": "0000"}, 200, nil)
	if got, _ := h.project(p.ID); got.Logo != sha || got.Name != "Renamed" {
		t.Fatalf("after patch: %+v", got)
	}

	h.mu.Lock()
	err := h.cleanupImages()
	h.mu.Unlock()
	if err != nil {
		t.Fatal(err)
	}
	if code, _, _ := rawRequest(t, c, "GET", s.URL+"/api/images/"+sha, "", nil); code != 200 {
		t.Fatalf("logo collected while in use: %d", code)
	}

	var cleared Project
	request(t, c, "DELETE", logoURL(p.ID), nil, 200, &cleared)
	if cleared.Logo != "" || cleared.Name != "Renamed" {
		t.Fatalf("delete result: %+v", cleared)
	}
	if _, err := os.Stat(filepath.Join(h.Config.DataDir, "images", sha)); err != nil {
		t.Fatalf("delete removed bytes: %v", err)
	}
	h.mu.Lock()
	err = h.cleanupImages()
	h.mu.Unlock()
	if err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(h.Config.DataDir, "images", sha)); !os.IsNotExist(err) {
		t.Fatalf("unreferenced logo kept: %v", err)
	}
}

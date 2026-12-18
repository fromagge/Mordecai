package node

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestPublicOnlyRefusesInwardAddresses(t *testing.T) {
	for _, addr := range []string{
		"127.0.0.1:80", "192.168.10.108:7777", "192.168.1.1:443", "172.16.0.1:80",
		"169.254.169.254:80", "[::1]:80", "[fe80::1]:80", "100.64.0.1:80", "0.0.0.0:80",
	} {
		if publicOnly(addr) == nil {
			t.Errorf("%s was allowed", addr)
		}
	}
	for _, addr := range []string{"93.184.215.14:443", "[2606:4700::1111]:443"} {
		if err := publicOnly(addr); err != nil {
			t.Errorf("%s: %v", addr, err)
		}
	}
}

func TestWebFetchRefusesLocalAndOddURLs(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte("secret"))
	}))
	defer srv.Close()
	for _, u := range []string{srv.URL, "file:///etc/passwd", "http://user:pw@example.com/", "ftp://x"} {
		raw, _ := json.Marshal(map[string]string{"url": u})
		if out, err := webFetch(raw); err == nil {
			t.Errorf("%s fetched: %v", u, out)
		}
	}
}

func TestHTMLText(t *testing.T) {
	title, text := htmlText(`<html><head><title>Casco &amp; más</title>
		<script>var x = "<p>no</p>";</script><style>p{}</style></head>
		<body><h1>Helmets</h1><p>Price:&nbsp;$120</p><ul><li>One</li><li>Two</li></ul>
		<table><tr><td>A</td><td>B</td></tr></table><!-- hidden --></body></html>`)
	if title != "Casco & más" {
		t.Fatalf("title %q", title)
	}
	for _, want := range []string{"Helmets", "Price: $120", "One", "Two", "A | B"} {
		if !strings.Contains(text, want) {
			t.Errorf("missing %q in %q", want, text)
		}
	}
	for _, bad := range []string{"var x", "p{}", "hidden", "<"} {
		if strings.Contains(text, bad) {
			t.Errorf("kept %q in %q", bad, text)
		}
	}
}

func TestSessionToolsGateWebOnPowers(t *testing.T) {
	n := &Node{}
	plain := n.sessionTools("chat", Profile{})
	if v, _ := plain("web_enabled", nil); v != false {
		t.Fatalf("web_enabled = %v", v)
	}
	if _, err := plain("web_fetch", json.RawMessage(`{"url":"https://example.com"}`)); err == nil ||
		!strings.Contains(err.Error(), "powers") {
		t.Fatalf("web_fetch without powers: %v", err)
	}
	if v, _ := n.sessionTools("chat", Profile{Powers: true})("web_enabled", nil); v != true {
		t.Fatalf("web_enabled with powers = %v", v)
	}
}

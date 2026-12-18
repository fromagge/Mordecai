package hub

import (
	"io"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestPortalProxyStripsPrefix(t *testing.T) {
	backend := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if c := r.Header.Get("Cookie"); c != "" {
			t.Errorf("hub cookie leaked to the app: %q", c)
		}
		io.WriteString(w, r.URL.Path+"?"+r.URL.RawQuery)
	}))
	defer backend.Close()
	h := &Hub{}
	p := h.portalProxy(PortalTargetSettings{Name: "djx", URL: backend.URL, Public: true})
	req := httptest.NewRequest("GET", "/portal/djx/api/random?count=3", nil)
	req.Header.Set("Cookie", "mordecai=secret")
	w := httptest.NewRecorder()
	p.ServeHTTP(w, req)
	if got := w.Body.String(); got != "/api/random?count=3" {
		t.Fatalf("got %q", got)
	}
}

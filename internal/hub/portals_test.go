package hub

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestPortalsStatus(t *testing.T) {
	djx := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/status" {
			t.Errorf("probed %q", r.URL.Path)
		}
		w.Header().Set("Content-Type", "application/json")
		w.Write(
			[]byte(
				`{"title": "DJ X", "live": true, "summary": "Playing Song · Artist", "detail": "Song 2 of 6"}`,
			),
		)
	}))
	defer djx.Close()
	plain := httptest.NewServer(http.NotFoundHandler()) // no /api/status: up, no summary
	defer plain.Close()
	gone := httptest.NewServer(http.NotFoundHandler())
	gone.Close()

	_, s, c := testHubWithConfig(t, Config{
		DataDir: t.TempDir(),
		Nodes:   []NodeConfig{{ID: "test", Token: "test-token-32-chars-long-enough-here"}},
	})
	login(t, c, s.URL)
	request(t, c, "PUT", s.URL+"/api/settings/portals", []PortalTargetSettings{
		{Name: "djx", URL: djx.URL, Public: true},
		{Name: "plain", URL: plain.URL},
		{Name: "gone", URL: gone.URL},
	}, 200, nil)

	var got []PortalStatus
	request(t, c, "GET", s.URL+"/api/portals", nil, 200, &got)
	if len(got) != 3 {
		t.Fatalf("got %d rows: %+v", len(got), got)
	}
	if g := got[0]; !g.Up || !g.Live || g.Title != "DJ X" || g.Summary != "Playing Song · Artist" ||
		!g.Public {
		t.Errorf("djx: %+v", g)
	}
	if g := got[1]; !g.Up || g.Live || g.Summary != "" {
		t.Errorf("plain: %+v", g)
	}
	if g := got[2]; g.Up || g.Error == "" {
		t.Errorf("gone: %+v", g)
	}

	// Without a login the list is private.
	res, err := http.Get(s.URL + "/api/portals")
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if res.StatusCode != 401 {
		t.Errorf("anonymous: %d", res.StatusCode)
	}
}

package hub

import (
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"testing"
	"time"

	"golang.org/x/crypto/bcrypt"
)

func testHubWithConfig(t *testing.T, c Config) (*Hub, *httptest.Server, *http.Client) {
	t.Helper()
	hash, _ := bcrypt.GenerateFromPassword([]byte("password"), bcrypt.MinCost)
	c.PasswordBcrypt = string(hash)
	h, err := New(c, nil)
	if err != nil {
		t.Fatal(err)
	}
	s := httptest.NewServer(h.Handler())
	t.Cleanup(func() { h.Close(); s.Close() })
	jar, _ := cookiejar.New(nil)
	client := &http.Client{Jar: jar, Timeout: 10 * time.Second}
	return h, s, client
}

func TestPortalSettings(t *testing.T) {
	h, s, c := testHubWithConfig(t, Config{
		DataDir: t.TempDir(),
		Nodes:   []NodeConfig{{ID: "test", Token: "test-token-32-chars-long-enough-here"}},
	})
	login(t, c, s.URL)

	// Test 1: Check defaults (empty portals)
	settings := h.settings()
	if settings.Portals == nil {
		settings.Portals = []PortalTargetSettings{}
	}
	if len(settings.Portals) != 0 {
		t.Errorf("Expected empty portals, got %v", settings.Portals)
	}

	// Test 2: Save portal settings via API
	portals := []PortalTargetSettings{
		{Name: "djx", URL: "http://127.0.0.1:9999", Public: true},
		{Name: "other", URL: "http://localhost:3000", Public: false},
	}
	request(t, c, "PUT", s.URL+"/api/settings/portals", portals, 200, nil)

	// Test 3: Verify settings loaded
	settings = h.settings()
	if len(settings.Portals) != 2 {
		t.Errorf("Expected 2 portals, got %d: %v", len(settings.Portals), settings.Portals)
	}
	// Find djx portal
	var djxPortal, otherPortal *PortalTargetSettings
	for i := range settings.Portals {
		if settings.Portals[i].Name == "djx" {
			djxPortal = &settings.Portals[i]
		}
		if settings.Portals[i].Name == "other" {
			otherPortal = &settings.Portals[i]
		}
	}
	if djxPortal == nil || djxPortal.URL != "http://127.0.0.1:9999" || !djxPortal.Public {
		t.Errorf("djx portal mismatch: %+v", djxPortal)
	}
	if otherPortal == nil || otherPortal.URL != "http://localhost:3000" || otherPortal.Public {
		t.Errorf("other portal mismatch: %+v", otherPortal)
	}

	// Test 4: Test portal dispatch
	handler := h.Handler()

	// Test /portal/djx/ endpoint (public, no auth)
	// Don't set Origin to pass sameOrigin check (empty Origin is allowed)
	// Use a target that will return 502 (unreachable) rather than 404
	req := httptest.NewRequest("GET", "/portal/djx/test", nil)
	w := httptest.NewRecorder()
	handler.ServeHTTP(w, req)
	// Should NOT be 404 or 403 (will be 502 since target is unreachable)
	if w.Code == 404 || w.Code == 403 {
		t.Errorf("Portal djx should not 404/403, got %d", w.Code)
	}

	// Test /portal/other/ endpoint (requires auth, should 401 without session)
	req2 := httptest.NewRequest("GET", "/portal/other/test", nil)
	w2 := httptest.NewRecorder()
	handler.ServeHTTP(w2, req2)
	if w2.Code != 401 {
		t.Errorf("Portal other should 401 without auth, got %d", w2.Code)
	}

	// Test unknown portal
	req3 := httptest.NewRequest("GET", "/portal/unknown/test", nil)
	w3 := httptest.NewRecorder()
	handler.ServeHTTP(w3, req3)
	if w3.Code != 404 {
		t.Errorf("Unknown portal should 404, got %d", w3.Code)
	}

	// Test 5: Reset portals via API
	request(t, c, "DELETE", s.URL+"/api/settings/portals", nil, 200, nil)
	settings = h.settings()
	if settings.Portals == nil {
		settings.Portals = []PortalTargetSettings{}
	}
	if len(settings.Portals) != 0 {
		t.Errorf("Expected empty portals after reset, got %v", settings.Portals)
	}
}

func TestPortalSettingsValidation(t *testing.T) {
	_, s, c := testHubWithConfig(t, Config{
		DataDir: t.TempDir(),
		Nodes:   []NodeConfig{{ID: "test", Token: "test-token-32-chars-long-enough-here"}},
	})
	login(t, c, s.URL)

	// Test invalid: empty name
	portals := []PortalTargetSettings{
		{Name: "", URL: "https://example.com", Public: true},
	}
	request(t, c, "PUT", s.URL+"/api/settings/portals", portals, 400, nil)

	// Test invalid: empty URL
	portals = []PortalTargetSettings{
		{Name: "test", URL: "", Public: true},
	}
	request(t, c, "PUT", s.URL+"/api/settings/portals", portals, 400, nil)

	// Test invalid: invalid URL
	portals = []PortalTargetSettings{
		{Name: "test", URL: "not-a-url", Public: true},
	}
	request(t, c, "PUT", s.URL+"/api/settings/portals", portals, 400, nil)

	// Test invalid: duplicate names
	portals = []PortalTargetSettings{
		{Name: "dup", URL: "https://a.com", Public: true},
		{Name: "dup", URL: "https://b.com", Public: false},
	}
	request(t, c, "PUT", s.URL+"/api/settings/portals", portals, 400, nil)

	// Test valid: proper settings
	portals = []PortalTargetSettings{
		{Name: "valid", URL: "https://example.com/valid", Public: true},
	}
	request(t, c, "PUT", s.URL+"/api/settings/portals", portals, 200, nil)
}

func TestPortalSettingsDefaults(t *testing.T) {
	h, s, c := testHubWithConfig(t, Config{
		DataDir:       t.TempDir(),
		Nodes:         []NodeConfig{{ID: "test", Token: "test-token-32-chars-long-enough-here"}},
		PortalTargets: []PortalTarget{{Name: "from-toml", URL: "https://from-toml.com", Public: true}},
	})
	login(t, c, s.URL)

	// Test: defaults from hub.toml are used when no DB setting
	settings := h.settings()
	if len(settings.Portals) != 1 {
		t.Errorf("Expected 1 portal from toml, got %d: %v", len(settings.Portals), settings.Portals)
	}
	if settings.Portals[0].Name != "from-toml" || settings.Portals[0].URL != "https://from-toml.com" || !settings.Portals[0].Public {
		t.Errorf("Toml portal mismatch: %+v", settings.Portals[0])
	}

	// Also test that API returns the defaults
	var out map[string]any
	request(t, c, "GET", s.URL+"/api/settings", nil, 200, &out)
	if settingsOut, ok := out["settings"].(map[string]any); ok {
		if portals, ok := settingsOut["portals"].([]any); ok {
			if len(portals) != 1 {
				t.Errorf("API returned %d portals, want 1", len(portals))
			}
		}
	}
}

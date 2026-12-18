package hub

import (
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/example/switchboard/internal/proto"
)

func viewEvent(mediaType string) map[string]json.RawMessage {
	return map[string]json.RawMessage{
		"type": proto.Raw("switchboard_media"),
		"media": proto.Raw([]map[string]any{{
			"type": "view",
			"view": "flights",
			"source": map[string]string{
				"type":       "base64",
				"media_type": mediaType,
				"data":       base64.StdEncoding.EncodeToString([]byte("<h1>hi</h1>")),
			},
		}}),
	}
}

func TestViewsAreServedWithTheSandboxPolicy(t *testing.T) {
	h := metadataHub(t)
	disk.Lock() // a small test disk must not reject the blob
	disk.checked, disk.low = time.Now(), false
	disk.Unlock()
	out, err := h.storeEventMedia(viewEvent("text/html"))
	if err != nil {
		t.Fatal(err)
	}
	var ev struct {
		Media []struct{ Source struct{ ID string } }
	}
	if err = json.Unmarshal(out, &ev); err != nil || len(ev.Media) != 1 {
		t.Fatalf("%v %s", err, out)
	}
	id := ev.Media[0].Source.ID
	rec := httptest.NewRecorder()
	h.view(rec, httptest.NewRequest("GET", "/api/views/"+id, nil), id)
	body := rec.Body.String()
	if rec.Code != 200 || !strings.Contains(body, "<h1>hi</h1>") ||
		!strings.Contains(body, "mordecaiViewHeight") {
		t.Fatalf("status %d", rec.Code)
	}
	csp := rec.Header().Get("Content-Security-Policy")
	if !strings.HasPrefix(csp, "sandbox allow-scripts") ||
		!strings.Contains(csp, "connect-src 'none'") {
		t.Fatalf("csp %q", csp)
	}
	if rec.Header().Get("Content-Type") != "text/html; charset=utf-8" {
		t.Fatal(rec.Header().Get("Content-Type"))
	}
}

func TestViewsRouteOnlyServesHTML(t *testing.T) {
	h := metadataHub(t)
	id, err := h.storeImage([]byte("a,b"), "text/csv")
	if err != nil {
		t.Fatal(err)
	}
	rec := httptest.NewRecorder()
	h.view(rec, httptest.NewRequest("GET", "/api/views/"+id, nil), id)
	if rec.Code != http.StatusNotFound {
		t.Fatalf("status %d", rec.Code)
	}
}

// Node uploads keep their Content-Type, so a view blob is stored with a charset.
func TestViewsServeHTMLStoredWithACharset(t *testing.T) {
	h := metadataHub(t)
	id, err := h.storeImage([]byte("<h1>hi</h1>"), "text/html; charset=utf-8")
	if err != nil {
		t.Fatal(err)
	}
	rec := httptest.NewRecorder()
	h.view(rec, httptest.NewRequest("GET", "/api/views/"+id, nil), id)
	if rec.Code != 200 || !strings.Contains(rec.Body.String(), "<h1>hi</h1>") {
		t.Fatalf("status %d", rec.Code)
	}
}

func TestStoreEventMediaRejectsViewsThatAreNotHTML(t *testing.T) {
	h := metadataHub(t)
	out, err := h.storeEventMedia(viewEvent("application/pdf"))
	if err != nil || !strings.Contains(string(out), "Shared media rejected") {
		t.Fatalf("%v %s", err, out)
	}
}

func TestInjectViewHeight(t *testing.T) {
	got := string(injectViewHeight([]byte("<body>x</BODY>")))
	if !strings.HasPrefix(got, "<body>x<script>") || !strings.HasSuffix(got, "</BODY>") {
		t.Fatalf("before </body>: %s", got)
	}
	got = string(injectViewHeight([]byte("<p>plain")))
	if !strings.HasPrefix(got, "<p>plain<script>") {
		t.Fatalf("at end: %s", got)
	}
}

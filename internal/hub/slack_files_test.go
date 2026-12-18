package hub

import (
	"context"
	"net/http/httptest"
	"net/url"
	"sync/atomic"
	"testing"

	"github.com/example/switchboard/internal/proto"
)

func fakeSlackFiles(t *testing.T, h *Hub, media string) *atomic.Int64 {
	t.Helper()
	p := &peer{
		send:    make(chan proto.Message, 100),
		pending: map[string]chan proto.Message{},
		done:    make(chan struct{}),
	}
	h.mu.Lock()
	h.nodes["laptop"] = p
	h.mu.Unlock()
	var calls atomic.Int64
	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(func() { cancel(); h.mu.Lock(); delete(h.nodes, "laptop"); h.mu.Unlock() })
	go func() {
		for {
			select {
			case m := <-p.send:
				calls.Add(1)
				reply := proto.Message{
					Type: "reply",
					ID:   m.ID,
					OK:   true,
					Result: proto.Raw(
						map[string]any{"media_type": media, "data": []byte("\x89PNG fake")},
					),
				}
				h.mu.Lock()
				h.nodeMessage("laptop", p, reply)
				h.mu.Unlock()
			case <-ctx.Done():
				return
			}
		}
	}()
	return &calls
}

func getSlackFile(h *Hub, raw string) *httptest.ResponseRecorder {
	w := httptest.NewRecorder()
	h.slackFile(
		w,
		httptest.NewRequest("GET", "/api/nodes/laptop/slack-file?url="+url.QueryEscape(raw), nil),
		"laptop",
	)
	return w
}

func TestSlackFileFetchedOnceThenCached(t *testing.T) {
	h, _, _ := testHub(t)
	calls := fakeSlackFiles(t, h, "image/png")
	img := "https://files.slack.com/files-tmb/T1-F1-abc/image_360.png"
	for i := 0; i < 2; i++ {
		w := getSlackFile(h, img)
		if w.Code != 200 || w.Body.String() != "\x89PNG fake" ||
			w.Header().Get("Content-Type") != "image/png" {
			t.Fatalf("get %d: %d %q %q", i, w.Code, w.Header().Get("Content-Type"), w.Body.String())
		}
		if w.Header().Get("X-Content-Type-Options") != "nosniff" ||
			w.Header().Get("Cache-Control") != "private, max-age=31536000, immutable" {
			t.Fatalf("headers %v", w.Header())
		}
	}
	if calls.Load() != 1 {
		t.Fatalf("node asked %d times, want once", calls.Load())
	}
	for _, bad := range []string{
		"https://evil.example/x.png",
		"http://files.slack.com/x.png",
		"https://files.slack.com.evil.example/x.png",
	} {
		if w := getSlackFile(h, bad); w.Code != 400 {
			t.Fatalf("%s: %d", bad, w.Code)
		}
	}
	if calls.Load() != 1 {
		t.Fatal("refused URL reached the node")
	}
}

func TestSlackFileRejectsNonImages(t *testing.T) {
	h, _, _ := testHub(t)
	fakeSlackFiles(t, h, "text/html")
	if w := getSlackFile(h, "https://files.slack.com/files-pri/T1-F1/login"); w.Code != 502 {
		t.Fatalf("html served: %d", w.Code)
	}
	var n int
	h.db.QueryRow("SELECT count(*) FROM slack_files").Scan(&n)
	if n != 0 {
		t.Fatal("stored a non-image")
	}
}

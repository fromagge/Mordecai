package node

import (
	"bytes"
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"

	"github.com/example/switchboard/internal/proto"
)

func TestBlobUploadAndAttachmentDownload(t *testing.T) {
	id := strings.Repeat("cd", 32)
	data := bytes.Repeat([]byte("frame"), 1<<20)
	var uploaded []byte
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer tok" {
			w.WriteHeader(401)
			return
		}
		switch {
		case r.Method == "POST" && r.URL.Path == "/node/blob" &&
			r.URL.Query().Get("media_type") == "video/mp4":
			uploaded, _ = io.ReadAll(r.Body)
			w.Write([]byte(`{"id":"` + id + `"}`))
		case r.Method == "GET" && r.URL.Path == "/node/blob/"+id:
			w.Write(data)
		default:
			w.WriteHeader(404)
		}
	}))
	defer srv.Close()
	n := New(
		Config{
			HubURL:  "ws" + strings.TrimPrefix(srv.URL, "http") + "/node",
			Token:   "tok",
			DataDir: t.TempDir(),
		},
	)
	got, err := n.uploadBlob(bytes.NewReader(data), int64(len(data)), "video/mp4")
	if err != nil || got != id || !bytes.Equal(uploaded, data) {
		t.Fatalf("upload: %q %v (%d bytes)", got, err, len(uploaded))
	}
	if _, err = n.uploadBlob(bytes.NewReader(data), int64(len(data)), "text/plain"); err == nil ||
		!strings.Contains(err.Error(), "update the hub") {
		t.Fatalf("404 upload: %v", err)
	}
	out, err := n.saveFiles(
		context.Background(),
		proto.Message{
			SessionID: "s1",
			Files:     []proto.File{{Name: "clip.mp4", ID: id}, {Name: "clip.mp4", ID: id}},
		},
	)
	if err != nil {
		t.Fatal(err)
	}
	paths := out.(map[string]any)["paths"].([]string)
	if b, _ := os.ReadFile(paths[0]); !bytes.Equal(b, data) || paths[0] != paths[1] {
		t.Fatalf("saved %v", paths)
	}
	entries, _ := os.ReadDir(n.attachmentsDir("s1"))
	if len(entries) != 1 {
		t.Fatalf("temporary downloads left behind: %d entries", len(entries))
	}
}

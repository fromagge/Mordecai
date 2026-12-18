package hub

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/example/switchboard/internal/proto"
)

func TestAttachedFilesAreSavedOnTheNodeAndListedForTheAgent(t *testing.T) {
	h := metadataHub(t)
	h.Config.DataDir = t.TempDir()
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	p := &peer{
		send:    make(chan proto.Message, 10),
		pending: map[string]chan proto.Message{},
		done:    ctx.Done(),
		cancel:  cancel,
	}
	h.nodes = map[string]*peer{"laptop": p}
	h.browsers = map[*peer]bool{}
	commands := make(chan proto.Message, 10)
	go func() {
		for {
			select {
			case m := <-p.send:
				if m.ID == "" {
					continue
				}
				commands <- m
				reply := proto.Message{Type: "reply", ID: m.ID, OK: true}
				if m.Type == "files.save" {
					paths := []string{}
					for _, f := range m.Files {
						paths = append(paths, "/data/attachments/s/"+f.Name)
					}
					reply.Result = proto.Raw(map[string]any{"paths": paths})
				}
				h.mu.Lock()
				h.nodeMessage("laptop", p, reply)
				h.mu.Unlock()
			case <-ctx.Done():
				return
			}
		}
	}()
	csv := "a,b\n1,2\n"
	file := proto.File{Name: "report.csv", DataB64: base64.StdEncoding.EncodeToString([]byte(csv))}
	metadataExec(t, h.db, "UPDATE sessions SET status='idle' WHERE id='s'")
	if _, err := h.command(ctx, proto.Message{
		Type:      "session.input",
		SessionID: "s",
		Text:      "sum column b",
		Files:     []proto.File{file},
	}); err != nil {
		t.Fatal(err)
	}
	save := <-commands
	sum := sha256.Sum256([]byte(csv))
	id := hex.EncodeToString(sum[:])
	if save.Type != "files.save" || save.SessionID != "s" || len(save.Files) != 1 ||
		save.Files[0].ID != id ||
		save.Files[0].MediaType != "text/csv" {
		t.Fatalf("save: %+v", save)
	}
	input := <-commands
	if input.Type != "session.input" || len(input.Files) != 0 ||
		!strings.HasPrefix(input.Text, "sum column b") ||
		!strings.Contains(
			input.Text,
			attachedFilesNote+"\n- /data/attachments/s/report.csv (text/csv, 8 bytes)",
		) {
		t.Fatalf("input: %+v", input)
	}

	recorder := httptest.NewRecorder()
	h.api(recorder, httptest.NewRequest("GET", "/api/images/"+id+"?name=report.csv", nil))
	if recorder.Code != 200 || recorder.Body.String() != csv ||
		!strings.Contains(
			recorder.Header().Get("Content-Disposition"),
			`attachment; filename=report.csv`,
		) {
		t.Fatalf("download: %d %v", recorder.Code, recorder.Header())
	}
	page := proto.File{
		Name:      "x.html",
		MediaType: "text/html",
		DataB64:   base64.StdEncoding.EncodeToString([]byte("<script>alert(1)</script>")),
	}
	withPage := proto.Message{Type: "session.input", SessionID: "s", Files: []proto.File{page}}
	if _, err := h.command(ctx, withPage); err != nil {
		t.Fatal(err)
	}
	<-commands
	if input = <-commands; !strings.HasPrefix(input.Text, attachedFilesNote) {
		t.Fatalf("files alone: %q", input.Text)
	}
	htmlSum := sha256.Sum256([]byte("<script>alert(1)</script>"))
	recorder = httptest.NewRecorder()
	h.api(recorder, httptest.NewRequest("GET", "/api/images/"+hex.EncodeToString(htmlSum[:]), nil))
	if !strings.HasPrefix(recorder.Header().Get("Content-Disposition"), "attachment") ||
		recorder.Header().Get("Content-Security-Policy") != "sandbox" {
		t.Fatalf("an uploaded page must only download: %v", recorder.Header())
	}

	defer func(n int64) { maxAttachedBytes = n }(maxAttachedBytes)
	maxAttachedBytes = 1 << 10 // the size check, without a 1 GB buffer
	for _, bad := range [][]proto.File{
		{{Name: "", DataB64: "aGk="}},
		{{Name: "x.bin", DataB64: "not base64!"}},
		{{Name: "big.bin", DataB64: base64.StdEncoding.EncodeToString(make([]byte, maxAttachedBytes+1))}},
		make([]proto.File, maxAttachedFiles+1),
	} {
		withBad := proto.Message{Type: "session.input", SessionID: "s", Files: bad}
		if _, err := h.command(ctx, withBad); err == nil {
			t.Fatalf("invalid files accepted: %d", len(bad))
		}
	}
	recorder = httptest.NewRecorder()
	h.api(
		recorder,
		httptest.NewRequest(
			"POST",
			"/api/sessions",
			bytes.NewReader(
				proto.Raw(
					map[string]any{
						"project_id": "p",
						"prompt":     "x",
						"files":      []proto.File{{Name: " ", DataB64: "aGk="}},
					},
				),
			),
		),
	)
	if recorder.Code != http.StatusBadRequest {
		t.Fatalf("POST: %d", recorder.Code)
	}
	select {
	case m := <-commands:
		if m.Type == "files.save" {
			t.Fatal("invalid files forwarded")
		}
	default:
	}
	h.mu.Lock()
	delete(h.nodes, "laptop")
	h.mu.Unlock()
}

func TestFileMediaType(t *testing.T) {
	for _, c := range []struct{ name, sent, want string }{
		{"a.pdf", "application/pdf", "application/pdf"},
		{"a.xlsx", "", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"},
		{"a.csv", "", "text/csv"},
		{"notes", "", "text/plain"},
	} {
		if got := fileMediaType(c.name, c.sent, []byte("hello")); got != c.want {
			t.Errorf("%s %q: %s, want %s", c.name, c.sent, got, c.want)
		}
	}
}

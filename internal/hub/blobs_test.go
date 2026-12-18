package hub

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"testing"

	"github.com/example/switchboard/internal/proto"
)

func TestUploadsAndNodeBlobs(t *testing.T) {
	h, s, c := testHub(t)
	data := []byte("%PDF-1.4\nreport\n")
	sum := sha256.Sum256(data)
	id := hex.EncodeToString(sum[:])

	code, _, _ := rawRequest(t, c, "POST", s.URL+"/api/uploads?name=r.pdf", "application/pdf", data)
	if code != 401 {
		t.Fatalf("unauthenticated upload: %d", code)
	}
	login(t, c, s.URL)
	code, body, _ := rawRequest(t, c, "POST", s.URL+"/api/uploads?name=r.pdf", "", data)
	var up struct {
		ID        string `json:"id"`
		Size      int64  `json:"size"`
		MediaType string `json:"media_type"`
	}
	if json.Unmarshal(body, &up); code != 200 || up.ID != id || up.Size != int64(len(data)) ||
		up.MediaType != "application/pdf" {
		t.Fatalf("upload: %d %s", code, body)
	}
	if code, _, _ := rawRequest(t, c, "POST", s.URL+"/api/uploads", "", nil); code != 400 {
		t.Fatalf("empty upload: %d", code)
	}
	// A fresh upload nothing references yet survives cleanup.
	if err := h.cleanupImages(); err != nil {
		t.Fatal(err)
	}
	if err := h.validateFiles([]proto.File{{Name: "r.pdf", ID: id}}, nil); err != nil {
		t.Fatalf("validate uploaded file: %v", err)
	}
	unknown := []proto.File{{Name: "x", ID: hex.EncodeToString(make([]byte, 32))}}
	if err := h.validateFiles(unknown, nil); err == nil {
		t.Fatal("unknown upload id accepted")
	}

	node := func(method, path string, b []byte, token string) (int, []byte) {
		req, _ := http.NewRequest(method, s.URL+path, bytes.NewReader(b))
		if token != "" {
			req.Header.Set("Authorization", "Bearer "+token)
		}
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		var buf bytes.Buffer
		buf.ReadFrom(res.Body)
		return res.StatusCode, buf.Bytes()
	}
	if code, _ := node("GET", "/node/blob/"+id, nil, "wrong"); code != 401 {
		t.Fatalf("bad token download: %d", code)
	}
	if code, got := node("GET", "/node/blob/"+id, nil, "secret"); code != 200 ||
		!bytes.Equal(got, data) {
		t.Fatalf("node download: %d %q", code, got)
	}
	video := bytes.Repeat([]byte{7}, 3<<20)
	code, body = node("POST", "/node/blob?media_type=video/x-matroska", video, "secret")
	var stored struct{ ID string }
	if json.Unmarshal(body, &stored); code != 200 || len(stored.ID) != 64 {
		t.Fatalf("node upload: %d %s", code, body)
	}
	event, err := h.storeEventImages(
		proto.Raw(
			map[string]any{
				"type": "switchboard_media",
				"media": []any{
					map[string]any{
						"type":   "file",
						"source": map[string]string{"type": "stored", "id": stored.ID},
					},
				},
			},
		),
	)
	if err != nil || !bytes.Contains(event, []byte(`"media_type":"video/x-matroska"`)) {
		t.Fatalf("stored media event: %s %v", event, err)
	}
	event, _ = h.storeEventImages(
		proto.Raw(
			map[string]any{
				"type": "switchboard_media",
				"media": []any{
					map[string]any{
						"type": "video",
						"source": map[string]string{
							"type": "stored",
							"id":   hex.EncodeToString(make([]byte, 32)),
						},
					},
				},
			},
		),
	)
	if !bytes.Contains(event, []byte("missing on the hub")) {
		t.Fatalf("unknown stored id: %s", event)
	}
}

// Cleanup scans events in batches; an image named only in a later batch must survive, and
// one named nowhere must go.
func TestCleanupImagesScansEveryBatch(t *testing.T) {
	h, _, _ := testHub(t)
	metadataExec(
		t,
		h.db,
		"INSERT INTO projects(id,name,node_id,default_agent) VALUES('p','Project','laptop','claude')",
	)
	metadataExec(
		t,
		h.db,
		`INSERT INTO sessions(id,project_id,node_id,agent,cwd,title,status)
		VALUES('chat','p','laptop','claude','/repos','Chat','sleeping')`,
	)
	kept := hex.EncodeToString(bytes.Repeat([]byte{1}, 32))
	gone := hex.EncodeToString(bytes.Repeat([]byte{2}, 32))
	for _, id := range []string{kept, gone} {
		metadataExec(t, h.db, "INSERT INTO images(id,media_type) VALUES(?,'image/png')", id)
	}
	for seq := 1; seq <= imageScanBatch*2+3; seq++ {
		text := `{"type":"text","text":"filler"}`
		if seq == imageScanBatch*2+2 {
			text = `{"type":"user","content":[{"type":"image","id":"` + kept + `"}]}`
		}
		metadataExec(
			t,
			h.db,
			"INSERT INTO session_events(session_id,seq,json) VALUES('chat',?,?)",
			seq,
			text,
		)
	}
	if err := h.cleanupImages(); err != nil {
		t.Fatal(err)
	}
	var n int
	if h.db.QueryRow("SELECT count(*) FROM images WHERE id=?", kept).Scan(&n); n != 1 {
		t.Fatal("cleanup removed an image referenced in a later batch")
	}
	if h.db.QueryRow("SELECT count(*) FROM images WHERE id=?", gone).Scan(&n); n != 0 {
		t.Fatal("cleanup kept an unreferenced image")
	}
}

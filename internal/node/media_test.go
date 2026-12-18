package node

import (
	"encoding/base64"
	"encoding/json"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

var pngHeader = []byte("\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR")

func TestMediaEventSniffsAndLimits(t *testing.T) {
	dir := t.TempDir()
	write := func(name string, b []byte) string {
		p := filepath.Join(dir, name)
		if err := os.WriteFile(p, b, 0600); err != nil {
			t.Fatal(err)
		}
		return p
	}
	mp4 := append([]byte("\x00\x00\x00\x18ftypisom"), make([]byte, 32)...)
	mov := append([]byte("\x00\x00\x00\x14ftypqt  "), make([]byte, 32)...)
	m4a := append([]byte("\x00\x00\x00\x18ftypM4A "), make([]byte, 32)...)
	// sparse grows a file to size without writing (or allocating) the bytes.
	sparse := func(path string, size int64) string {
		if err := os.Truncate(path, size); err != nil {
			t.Fatal(err)
		}
		return path
	}
	for _, tc := range []struct {
		path, mediaType, kind, err string
	}{
		{write("shot.png", pngHeader), "image/png", "image", ""},
		{write("named-wrong.txt", pngHeader), "image/png", "image", ""},
		{write("clip.mp4", mp4), "video/mp4", "video", ""},
		{write("clip.mov", mov), "video/quicktime", "video", ""},
		{write("voice.m4a", m4a), "audio/mp4", "audio", ""},
		{write("song.mp3", []byte("ID3\x03\x00\x00\x00\x00\x00\x00")), "audio/mpeg", "audio", ""},
		{write("take.wav", []byte("RIFF\x00\x00\x00\x00WAVEfmt ")), "audio/wav", "audio", ""},
		{write("film.mkv", []byte{0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3}), "video/x-matroska", "file", ""},
		{write("part.stl", []byte("solid x\nendsolid x\n")), "model/stl", "file", ""},
		{write("notes.txt", []byte("hello")), "text/plain; charset=utf-8", "file", ""},
		{sparse(write("huge.zip", []byte("PK")), maxSharedFile+1), "", "", "over 1 GB"},
		{sparse(write("big.png", pngHeader), maxSharedFile+1), "", "", "over 1 GB"},
		{sparse(write("big.mp4", mp4), inlineShareMax+1), "", "", "without a hub connection"},
		{dir, "", "", "not a file"},
	} {
		raw, err := mediaEvent(tc.path, " what it shows ", "", nil)
		if tc.err != "" {
			if err == nil || !strings.Contains(err.Error(), tc.err) {
				t.Fatalf("%s: want error %q, got %v", tc.path, tc.err, err)
			}
			continue
		}
		if err != nil {
			t.Fatalf("%s: %v", tc.path, err)
		}
		var e struct {
			Type, Caption, Name string
			Media               []struct {
				Type   string
				Source struct{ Type, MediaType, Data string } `json:"source"`
			}
		}
		json.Unmarshal(raw, &e)
		var src struct {
			MediaType string `json:"media_type"`
		}
		json.Unmarshal(json.RawMessage(mustField(t, raw)), &src)
		if e.Type != "switchboard_media" || e.Caption != "what it shows" ||
			e.Name != filepath.Base(tc.path) ||
			len(e.Media) != 1 ||
			e.Media[0].Type != tc.kind ||
			src.MediaType != tc.mediaType {
			t.Fatalf("%s: %s", tc.path, raw)
		}
		if b, _ := base64.StdEncoding.DecodeString(e.Media[0].Source.Data); len(b) == 0 {
			t.Fatalf("%s: no data", tc.path)
		}
	}
}

func TestMediaEventUploadsLargeFilesWithoutCap(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "recording.mov")
	if err := os.WriteFile(path, []byte("\x00\x00\x00\x14ftypqt  "), 0600); err != nil {
		t.Fatal(err)
	}
	// Video has no size cap: 3 GB (sparse) still goes up.
	if err := os.Truncate(path, 3<<30); err != nil {
		t.Fatal(err)
	}
	var gotSize int64
	var gotType string
	raw, err := mediaEvent(
		path,
		"",
		"",
		func(r io.Reader, size int64, mediaType string) (string, error) {
			gotSize, gotType = size, mediaType
			return strings.Repeat("ab", 32), nil
		},
	)
	if err != nil {
		t.Fatal(err)
	}
	var src struct{ Type, ID string }
	json.Unmarshal(mustField(t, raw), &src)
	if gotSize != 3<<30 || gotType != "video/quicktime" || src.Type != "stored" ||
		src.ID != strings.Repeat("ab", 32) {
		t.Fatalf("size %d type %s source %+v", gotSize, gotType, src)
	}
	big := filepath.Join(dir, "dump.bin")
	os.WriteFile(big, []byte{1}, 0600)
	os.Truncate(big, maxSharedFile+1)
	upload := func(io.Reader, int64, string) (string, error) { return "x", nil }
	if _, err = mediaEvent(big, "", "", upload); err == nil ||
		!strings.Contains(err.Error(), "over 1 GB") {
		t.Fatalf("non-media over 1 GB: %v", err)
	}
}

func mustField(t *testing.T, raw json.RawMessage) []byte {
	var e struct {
		Media []struct {
			Source json.RawMessage `json:"source"`
		} `json:"media"`
	}
	if json.Unmarshal(raw, &e) != nil || len(e.Media) == 0 {
		t.Fatal("no media")
	}
	return e.Media[0].Source
}

func TestShareMediaPathsResolveInAgentDirectory(t *testing.T) {
	dir := t.TempDir()
	t.Chdir(dir)
	home, _ := os.UserHomeDir()
	for in, want := range map[string]string{
		"shot.png":   filepath.Join(dir, "shot.png"),
		"~/x.png":    filepath.Join(home, "x.png"),
		"/abs/y.mp4": "/abs/y.mp4",
	} {
		var a struct{ Path, Caption string }
		json.Unmarshal(absPathArgs(json.RawMessage(`{"path":"`+in+`","caption":"c"}`)), &a)
		if a.Path != want || a.Caption != "c" {
			t.Fatalf("%s -> %+v", in, a)
		}
	}
	n := &Node{}
	if _, err := n.shareMedia("s", json.RawMessage(`{"path":"relative.png"}`)); err == nil {
		t.Fatal("node accepted a relative path")
	}
}

func TestShareMediaThroughMCPPostsToChat(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "shot.png"), pngHeader, 0600); err != nil {
		t.Fatal(err)
	}
	t.Chdir(dir)
	n := New(Config{})
	bridge, err := newPermissionBridge(func(json.RawMessage) {})
	if err != nil {
		t.Fatal(err)
	}
	defer bridge.Close()
	bridge.hub = n.sessionTools("chat", Profile{})
	in := strings.NewReader(`{"jsonrpc":"2.0","id":1,"method":"tools/list"}
{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"share_media",` +
		`"arguments":{"path":"shot.png","caption":"login page"}}}
`)
	var out strings.Builder
	if err = ServePermissionMCP(in, &out, bridge.path); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(out.String(), `"name":"share_media"`) ||
		!strings.Contains(out.String(), "Shared shot.png in the chat.") {
		t.Fatalf("MCP output: %s", out.String())
	}
	n.mu.Lock()
	frames := n.streams["session:chat"]
	n.mu.Unlock()
	if len(frames) != 1 ||
		!strings.Contains(string(frames[0].Event), `"type":"switchboard_media"`) ||
		!strings.Contains(string(frames[0].Event), `"caption":"login page"`) {
		t.Fatalf("chat events: %+v", frames)
	}
}

func TestViewMediaEvent(t *testing.T) {
	dir := t.TempDir()
	page := filepath.Join(dir, "flights.html")
	if err := os.WriteFile(page, []byte("<h1>hi</h1>"), 0o600); err != nil {
		t.Fatal(err)
	}
	raw, err := mediaEvent(page, "Prices", "flights", nil)
	if err != nil {
		t.Fatal(err)
	}
	var ev struct {
		Media []struct {
			Type, View, Name string
			Source           struct {
				MediaType string `json:"media_type"`
			}
		}
	}
	if err = json.Unmarshal(raw, &ev); err != nil {
		t.Fatal(err)
	}
	m := ev.Media[0]
	if m.Type != "view" || m.View != "flights" || m.Name != "flights.html" ||
		m.Source.MediaType != "text/html" {
		t.Fatalf("got %+v", m)
	}
	if _, err = mediaEvent(page, "", "Bad Slug", nil); err == nil {
		t.Fatal("bad slug accepted")
	}
	txt := filepath.Join(dir, "a.txt")
	os.WriteFile(txt, []byte("x"), 0o600)
	if _, err = mediaEvent(txt, "", "flights", nil); err == nil {
		t.Fatal("non-html view accepted")
	}
}

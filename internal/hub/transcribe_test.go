package hub

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestTranscribeEndpoint(t *testing.T) {
	h, s, c := testHub(t)
	audio := []byte("opus bytes")
	url := s.URL + "/api/transcribe"
	if code, _, _ := rawRequest(t, c, "POST", url, "audio/webm", audio); code != 401 {
		t.Fatalf("unauthenticated: %d", code)
	}
	login(t, c, s.URL)
	code, body, _ := rawRequest(t, c, "POST", url, "audio/webm", audio)
	if code != 503 || !strings.Contains(string(body), "transcription is not set up") {
		t.Fatalf("unconfigured: %d %s", code, body)
	}
	script := filepath.Join(t.TempDir(), "stt.sh")
	os.WriteFile(
		script,
		[]byte("#!/bin/sh\ncase \"$1\" in *.webm) echo \" hello there \";; *) exit 3;; esac\n"),
		0700,
	)
	h.Config.Transcribe = Transcribe{Cmd: []string{script, "{file}"}}
	code, body, _ = rawRequest(t, c, "POST", url, "audio/webm;codecs=opus", audio)
	var out struct {
		Text string `json:"text"`
	}
	if json.Unmarshal(body, &out); code != 200 || out.Text != "hello there" {
		t.Fatalf("transcribe: %d %s", code, body)
	}
	if code, _, _ = rawRequest(t, c, "POST", url, "audio/webm", nil); code != 400 {
		t.Fatalf("empty: %d", code)
	}
	h.Config.Transcribe = Transcribe{Cmd: []string{"/bin/false"}}
	if code, _, _ = rawRequest(t, c, "POST", url, "audio/webm", audio); code != 502 {
		t.Fatalf("failing transcriber: %d", code)
	}
}

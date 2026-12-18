package node

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/example/switchboard/internal/proto"
)

func TestSaveFilesForTheAgent(t *testing.T) {
	dir := t.TempDir()
	n := New(Config{DataDir: dir})
	file := func(name, body string) proto.File {
		return proto.File{
			Name:      name,
			ID:        "id-" + body,
			MediaType: "text/csv",
			DataB64:   base64.StdEncoding.EncodeToString([]byte(body)),
		}
	}
	stale := filepath.Join(dir, "attachments", "old")
	os.MkdirAll(stale, 0700)
	os.Chtimes(stale, time.Now().Add(-40*24*time.Hour), time.Now().Add(-40*24*time.Hour))

	out, err := n.saveFiles(
		context.Background(),
		proto.Message{
			SessionID: "s1",
			Files: []proto.File{
				file("r.csv", "one"),
				file("r.csv", "two"),
				file("r.csv", "one"),
				file("../../.bashrc", "x"),
				file("..", "y"),
			},
		},
	)
	if err != nil {
		t.Fatal(err)
	}
	base := filepath.Join(dir, "attachments", "s1")
	want := []string{"r.csv", "r (2).csv", "r.csv", "bashrc", "file"}
	paths := out.(map[string]any)["paths"].([]string)
	for i, p := range paths {
		if p != filepath.Join(base, want[i]) {
			t.Fatalf("path %d: %s, want %s", i, p, want[i])
		}
	}
	if b, _ := os.ReadFile(paths[1]); string(b) != "two" {
		t.Fatalf("second r.csv: %q", b)
	}
	if _, err := os.Stat(stale); !os.IsNotExist(err) {
		t.Fatal("old chat's attachments were kept")
	}
	if _, err := n.saveFiles(
		context.Background(),
		proto.Message{SessionID: "../x", Files: []proto.File{file("a", "a")}},
	); err == nil {
		t.Fatal("session id escaping the attachments dir accepted")
	}

	frames := n.streams[proto.Message{Type: "session.event", SessionID: "s1"}.StreamName()]
	if len(frames) != 1 {
		t.Fatalf("frames: %d", len(frames))
	}
	var event struct {
		Type  string           `json:"type"`
		Files []map[string]any `json:"files"`
	}
	json.Unmarshal(frames[0].Event, &event)
	if event.Type != "switchboard_files" || len(event.Files) != 5 ||
		event.Files[1]["name"] != "r (2).csv" ||
		event.Files[1]["id"] != "id-two" ||
		strings.Contains(string(frames[0].Event), "data_b64") {
		t.Fatalf("event: %s", frames[0].Event)
	}
}

func TestClaudeCanReadAttachmentsWithoutAsking(t *testing.T) {
	dir := t.TempDir()
	bin := filepath.Join(dir, "claude")
	args := filepath.Join(dir, "args")
	os.WriteFile(bin, []byte("#!/bin/sh\necho \"$@\" > "+args+"\ncat >/dev/null\n"), 0700)
	r, err := startRunner(
		t.Context(),
		Profile{Kind: "claude", Bin: bin},
		proto.Message{Cwd: dir, Prompt: "hi", AttachDir: "/data/attachments/s1"},
		func(json.RawMessage) {},
		func(int, string) {},
	)
	if err != nil {
		t.Fatal(err)
	}
	defer r.Stop()
	eventually(t, func() bool {
		b, _ := os.ReadFile(args)
		return strings.Contains(string(b), "--add-dir /data/attachments/s1")
	})
}

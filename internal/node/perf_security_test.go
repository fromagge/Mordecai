package node

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"
	"github.com/example/switchboard/internal/proto"
)

func TestRPCLanesKeepUIResponsive(t *testing.T) {
	dir := t.TempDir()
	bin := filepath.Join(dir, "claude")
	os.WriteFile(
		bin,
		[]byte(
			"#!/bin/sh\nif [ \"$1\" = --version ]; then echo fake; exit; fi\ncat >/dev/null\nsleep "+
				"0.3\nprintf '%s' '{\"structured_output\":{\"ok\":true}}'\n",
		),
		0700,
	)
	result := make(chan error, 1)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		c, err := websocket.Accept(w, r, nil)
		if err != nil {
			result <- err
			return
		}
		defer c.CloseNow()
		ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
		defer cancel()
		if _, _, err = c.Read(ctx); err != nil {
			result <- err
			return
		}
		for i := 0; i < 3; i++ {
			c.Write(
				ctx,
				websocket.MessageText,
				proto.Raw(
					proto.Message{
						Type:   "rpc",
						ID:     fmt.Sprint(i),
						Method: "analyze",
						Params: proto.Raw(
							map[string]any{"agent": "claude", "json_schema": map[string]any{}},
						),
					},
				),
			)
		}
		c.Write(
			ctx,
			websocket.MessageText,
			proto.Raw(
				proto.Message{
					Type:   "rpc",
					ID:     "ui",
					Method: "fs.write",
					Params: proto.Raw(
						map[string]string{
							"path":    filepath.Join(dir, "note.md"),
							"content": "responsive",
						},
					),
				},
			),
		)
		for i := 0; i < 4; i++ {
			_, raw, e := c.Read(ctx)
			if e != nil {
				result <- e
				return
			}
			var reply proto.Message
			json.Unmarshal(raw, &reply)
			if !reply.OK {
				result <- fmt.Errorf("RPC %s: %s", reply.ID, reply.Error)
				return
			}
			if i == 0 && reply.ID != "ui" {
				result <- fmt.Errorf("UI queued behind analysis")
				return
			}
		}
		result <- nil
	}))
	defer server.Close()
	n := New(
		Config{
			HubURL:       "ws" + strings.TrimPrefix(server.URL, "http"),
			AllowedRoots: []string{dir},
			DataDir:      dir,
			Agents:       []Profile{{Name: "claude", Kind: "claude", Bin: bin}},
		},
	)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	done := make(chan error, 1)
	go func() { done <- n.connect(ctx) }()
	if err := <-result; err != nil {
		t.Fatal(err)
	}
	cancel()
	<-done
	b, err := os.ReadFile(filepath.Join(dir, "note.md"))
	if err != nil || string(b) != "responsive" {
		t.Fatal("UI write lost")
	}
}
func TestCommandOutputBound(t *testing.T) {
	b := &cappedOutput{limit: 5}
	if n, e := b.Write([]byte("123456789")); e != nil || n != 9 || string(b.data) != "12345" ||
		!b.exceeded {
		t.Fatal("output not bounded")
	}
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, "sh", "-c", "echo diagnostic >&2; exit 1")
	_, err := boundedOutput(cmd)
	exit, ok := err.(*exec.ExitError)
	if !ok || !strings.Contains(string(exit.Stderr), "diagnostic") {
		t.Fatal("stderr diagnostics lost")
	}
}

package node

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/example/switchboard/internal/proto"
)

func TestImageRunnerStdin(t *testing.T) {
	dir := t.TempDir()
	bin := filepath.Join(dir, "fake")
	input := filepath.Join(dir, "stdin")
	fakeScript := []byte("#!/bin/sh\nprintf '%s\\n' \"$@\" > \"$ARGS\"\ncat > \"$INPUT\"\n")
	if err := os.WriteFile(bin, fakeScript, 0700); err != nil {
		t.Fatal(err)
	}
	events := make(chan json.RawMessage, 2)
	exited := make(chan struct{})
	image := proto.Image{MediaType: "image/png", DataB64: "aGk="}
	r, err := startRunner(
		context.Background(),
		Profile{
			Kind: "claude",
			Bin:  bin,
			Env:  map[string]string{"INPUT": input, "ARGS": filepath.Join(dir, "args")},
		},
		proto.Message{Cwd: dir, Prompt: "first", Images: []proto.Image{image}},
		func(e json.RawMessage) { events <- e },
		func(int, string) { close(exited) },
	)
	if err != nil {
		t.Fatal(err)
	}
	defer r.Stop()
	if err = r.Input("second", image); err != nil {
		t.Fatal(err)
	}
	p := r.(*processRunner)
	p.stdin.Close()
	select {
	case <-exited:
	case <-time.After(5 * time.Second):
		t.Fatal("runner did not exit")
	}
	b, err := os.ReadFile(input)
	if err != nil {
		t.Fatal(err)
	}
	lines := strings.Split(strings.TrimSpace(string(b)), "\n")
	if len(lines) != 2 {
		t.Fatalf("stdin: %s", b)
	}
	for i, line := range lines {
		var msg struct {
			Message struct {
				Content []struct {
					Type   string
					Text   string
					Source struct {
						Type      string
						MediaType string `json:"media_type"`
						Data      string
					}
				}
			}
		}
		if err = json.Unmarshal([]byte(line), &msg); err != nil {
			t.Fatal(err)
		}
		c := msg.Message.Content
		if len(c) != 2 || c[0].Type != "image" || c[0].Source.Type != "base64" ||
			c[0].Source.MediaType != image.MediaType ||
			c[0].Source.Data != image.DataB64 ||
			c[1].Text != []string{"first", "second"}[i] {
			t.Fatalf("bad stdin: %s", line)
		}
		if string(<-events) != line {
			t.Fatal("echo differs from stdin")
		}
	}
	args, _ := os.ReadFile(filepath.Join(dir, "args"))
	if !strings.Contains(string(args), "--input-format\nstream-json") {
		t.Fatalf("args: %s", args)
	}
}

func TestTerminalCommandValidation(t *testing.T) {
	dir := t.TempDir()
	n := &Node{
		Config: Config{
			AllowedRoots: []string{dir},
			Agents:       []Profile{{Name: "claude", Bin: "claude"}},
		},
	}
	for _, m := range []proto.Message{
		{Cwd: dir, Cmd: []string{"/bin/sh", "-c", "echo bad"}},
		{Cwd: dir, Agent: "unknown"},
		{Cwd: dir, Agent: "claude", Cmd: []string{"other"}},
	} {
		if err := n.openTerm(m); err == nil {
			t.Fatalf("accepted %+v", m)
		}
	}
}

func TestTerminalProfileArgs(t *testing.T) {
	dir := t.TempDir()
	bin := filepath.Join(dir, "fake")
	output := filepath.Join(dir, "args")
	script := "#!/bin/sh\nprintf '%s\\n' \"$CLAUDE_CONFIG_DIR\" \"$@\" > \"$OUTPUT\"\n"
	if err := os.WriteFile(bin, []byte(script), 0700); err != nil {
		t.Fatal(err)
	}
	n := &Node{
		Config: Config{
			AllowedRoots: []string{dir},
			Agents: []Profile{
				{
					Name: "team",
					Bin:  bin,
					Env:  map[string]string{"CLAUDE_CONFIG_DIR": dir, "OUTPUT": output},
				},
			},
		},
		terms:   map[string]*terminal{},
		seq:     map[string]int64{},
		streams: map[string][]proto.Message{},
		notify:  make(chan struct{}, 1),
	}
	if err := n.openTerm(proto.Message{
		TermID: "t",
		Cwd:    dir,
		Agent:  "team",
		Cmd:    []string{bin, "--resume", "cli-id"},
	}); err != nil {
		t.Fatal(err)
	}
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		n.mu.Lock()
		done := len(n.terms) == 0
		n.mu.Unlock()
		if done {
			b, _ := os.ReadFile(output)
			if string(b) != dir+"\n--resume\ncli-id\n" {
				t.Fatalf("args/env: %s", b)
			}
			return
		}
		time.Sleep(time.Millisecond)
	}
	t.Fatal("terminal did not exit")
}

func TestTUIStopWaitsForRunner(t *testing.T) {
	dir := t.TempDir()
	bin := filepath.Join(dir, "fake")
	versionScript := []byte(
		"#!/bin/sh\nif [ \"$1\" = \"--version\" ]; then echo fake; exit; fi\ncat >/dev/null\n",
	)
	if err := os.WriteFile(bin, versionScript, 0700); err != nil {
		t.Fatal(err)
	}
	n := New(
		Config{
			AllowedRoots: []string{dir},
			Agents:       []Profile{{Name: "claude", Kind: "claude", Bin: bin}},
		},
	)
	if _, err := n.handle(context.Background(), proto.Message{
		Type:           "session.start",
		SessionID:      "s",
		Agent:          "claude",
		Cwd:            dir,
		Prompt:         "hi",
		PermissionMode: "bypassPermissions",
	}); err != nil {
		t.Fatal(err)
	}
	defer func() {
		n.mu.Lock()
		r := n.runners["s"]
		n.mu.Unlock()
		if r != nil {
			r.Stop()
		}
	}()
	result, err := n.handle(
		context.Background(),
		proto.Message{Type: "session.stop", SessionID: "s", Reason: "tui"},
	)
	if err != nil {
		t.Fatal(err)
	}
	n.mu.Lock()
	defer n.mu.Unlock()
	if n.runners["s"] != nil {
		t.Fatal("stop acknowledged before runner removed")
	}
	events := n.streams["session:s"]
	last := events[len(events)-1]
	if last.Type != "session.exit" || last.Reason != "tui" || last.Error != "" ||
		result.(map[string]int64)["seq"] != last.Seq {
		t.Fatalf("stop result: %+v, exit: %+v", result, last)
	}
}

package proto

import (
	"encoding/json"
	"reflect"
	"testing"
)

func TestRoundTrip(t *testing.T) {
	messages := []Message{
		{
			Type:      "session.permission",
			SessionID: "s",
			RequestID: "p",
			Behavior:  "allow",
			Always:    true,
		},
		{
			Type:      "session.permission",
			SessionID: "s",
			RequestID: "p",
			Behavior:  "deny",
			Message:   "No",
		},
		{Type: "session.exit", SessionID: "s", Code: 0, Reason: "idle"},
		{
			Type:      "hello",
			NodeID:    "laptop",
			Hostname:  "host",
			OS:        "linux",
			Arch:      "amd64",
			Version:   "dev",
			Agents:    []Agent{{Name: "claude", Kind: "claude", Version: "1"}},
			Sessions:  []LiveSession{{SessionID: "s", Status: "idle", Seq: 10}},
			Terminals: []LiveTerminal{{TermID: "t", Seq: 5}},
		},
		{
			Type:           "session.start",
			ID:             "req",
			SessionID:      "s",
			Agent:          "claude",
			Cwd:            "/tmp",
			Prompt:         "hello",
			ResumeID:       "cli",
			Model:          "sonnet",
			PermissionMode: "default",
			SystemAppend:   "notes",
		},
		{
			Type:      "session.event",
			SessionID: "s",
			Seq:       42,
			Event:     json.RawMessage(`{"type":"assistant","text":"hello"}`),
		},
		{
			Type:  "reply",
			ID:    "r",
			OK:    false,
			Error: "bad",
		}, {Type: "reply", ID: "r", OK: true, Result: json.RawMessage(`{"files":[]}`)},
		{
			Type:    "term.output",
			TermID:  "t",
			Seq:     1,
			DataB64: "aGk=",
		},
		{Type: "session.exit", SessionID: "s", Code: 0},
		{Type: "node.status", NodeID: "n", Online: false, Features: []string{}},
		{Type: "rpc", ID: "r", Method: "fs.list", Params: json.RawMessage(`{"path":"/tmp"}`)},
	}
	for _, m := range messages {
		t.Run(m.Type, func(t *testing.T) {
			b, err := json.Marshal(m)
			if err != nil {
				t.Fatal(err)
			}
			var got Message
			if err = json.Unmarshal(b, &got); err != nil {
				t.Fatal(err)
			}
			if !reflect.DeepEqual(m, got) {
				t.Fatalf("%s: %#v != %#v", b, m, got)
			}
			var fields map[string]any
			json.Unmarshal(b, &fields)
			if m.Type == "reply" {
				if _, ok := fields["ok"]; !ok {
					t.Fatal("missing ok")
				}
			}
			if m.Type == "session.exit" {
				if _, ok := fields["code"]; !ok {
					t.Fatal("missing zero exit code")
				}
			}
		})
	}
}

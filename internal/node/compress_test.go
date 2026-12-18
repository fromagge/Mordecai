package node

import (
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/example/switchboard/internal/proto"
)

// compress shows a card unless the hub asked for the brief; "confirmed" is not on the socket.
func TestCompressCardOnlyWhenNotAsked(t *testing.T) {
	cards := make(chan map[string]any, 4)
	bridge, err := newPermissionBridge(func(raw json.RawMessage) {
		var e map[string]any
		json.Unmarshal(raw, &e)
		if e["type"] == "permission_request" {
			cards <- e
		}
	})
	if err != nil {
		t.Fatal(err)
	}
	defer bridge.Close()
	asked := false
	calls := make(chan string, 8)
	bridge.hub = func(method string, params json.RawMessage) (any, error) {
		calls <- method
		if method == "compress_preview" {
			if asked {
				return json.RawMessage(`{"asked":true}`), nil
			}
			return json.RawMessage(`{"chats":[{"id":"a","title":"Old chat"}]}`), nil
		}
		return map[string]string{"next": "ok"}, nil
	}
	if _, err := forwardKnowledge(bridge.path, "compress_confirmed", nil); err == nil {
		t.Fatal("confirmed reachable from the socket")
	}
	run := func(behavior string) error {
		done := make(chan error, 1)
		go func() {
			_, err := forwardKnowledge(bridge.path, compressTool, json.RawMessage(`{}`))
			done <- err
		}()
		select {
		case card := <-cards:
			if card["tool_name"] != compressCard ||
				!strings.Contains(string(proto.Raw(card["input"])), "Old chat") {
				t.Fatalf("card: %+v", card)
			}
			bridge.Answer(proto.Message{
				RequestID: card["request_id"].(string), Behavior: behavior, Always: true,
			})
		case <-time.After(5 * time.Second):
			t.Fatal("no card")
		}
		return <-done
	}
	if err := run("deny"); err == nil || !strings.Contains(err.Error(), "not compressed") {
		t.Fatalf("deny: %v", err)
	}
	if got := <-calls; got != "compress_preview" || len(calls) != 0 {
		t.Fatalf("deny reached the hub: %s", got)
	}
	if err := run("allow"); err != nil {
		t.Fatal(err)
	}
	<-calls
	if got := <-calls; got != "compress_confirmed" {
		t.Fatalf("got %s", got)
	}
	// Always is never remembered: the next call asks again. Asked chats skip the card.
	asked = true
	if _, err := forwardKnowledge(bridge.path, compressTool, json.RawMessage(`{"brief_md":"x"}`)); err != nil {
		t.Fatal(err)
	}
	select {
	case <-cards:
		t.Fatal("card shown for an asked chat")
	default:
	}
}

package node

import (
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/example/switchboard/internal/proto"
)

// delete_chats always shows a card, even when the caller hits the socket
// directly, and the hub only hears "confirmed" after the user allows it.
func TestDeleteChatsNeedsTheCard(t *testing.T) {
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
	calls := make(chan string, 8)
	bridge.hub = func(method string, params json.RawMessage) (any, error) {
		calls <- method
		if method == "delete_chats_preview" {
			return json.RawMessage(
				`{"chats":[{"id":"a","title":"Old chat"},{"id":"b","title":"Keep"}]}`,
			), nil
		}
		return params, nil
	}
	if _, err := forwardKnowledge(bridge.path, "delete_chats_confirmed",
		json.RawMessage(`{"ids":["a"]}`)); err == nil {
		t.Fatal("confirmed must not be reachable from the socket")
	}
	run := func(behavior string, always bool, answers ...string) (any, error) {
		done := make(chan struct{})
		var out any
		var callErr error
		go func() {
			out, callErr = forwardKnowledge(bridge.path, deleteChatsTool,
				json.RawMessage(`{"ids":["a"]}`))
			close(done)
		}()
		var card map[string]any
		select {
		case card = <-cards:
		case <-time.After(5 * time.Second):
			t.Fatal("no card")
		}
		if card["tool_name"] != deleteChatsCard ||
			!strings.Contains(string(proto.Raw(card["input"])), "Old chat") {
			t.Fatalf("card: %+v", card)
		}
		m := proto.Message{
			RequestID: card["request_id"].(string), Behavior: behavior, Always: always,
		}
		if len(answers) > 0 {
			m.Answers = map[string]string{"ids": answers[0]}
		}
		bridge.Answer(m)
		<-done
		return out, callErr
	}
	if _, err := run("deny", false); err == nil || !strings.Contains(err.Error(), "not deleted") {
		t.Fatalf("deny: %v", err)
	}
	if got := <-calls; got != "delete_chats_preview" || len(calls) != 0 {
		t.Fatalf("deny reached the hub: %s", got)
	}
	if out, err := run("allow", true); err != nil ||
		!strings.Contains(string(proto.Raw(out)), `"a"`) {
		t.Fatalf("allow: %v %v", out, err)
	}
	<-calls
	if got := <-calls; got != "delete_chats_confirmed" {
		t.Fatalf("allow sent %s", got)
	}
	// "Allow always" is ignored: the same request asks again. Unticked chats
	// and ids the card never listed are dropped.
	out, err := run("allow", false, `["a","zzz"]`)
	if err != nil || string(proto.Raw(out)) != `{"ids":["a"]}` {
		t.Fatalf("subset: %s %v", proto.Raw(out), err)
	}
}

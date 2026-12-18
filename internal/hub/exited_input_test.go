package hub

import (
	"context"
	"testing"

	"github.com/example/switchboard/internal/proto"
)

// A hub restart marks chats exited while the node's agent process lives on. Input to such a
// chat must reach that process instead of starting a second one, which the node refuses
// ("session already running") and which left the message pending forever.
func TestInputToStaleExitedChatGoesToLiveProcess(t *testing.T) {
	h, sent := handoffFixture(t)
	metadataExec(t, h.db, "UPDATE sessions SET status='exited' WHERE id='s'")
	if _, err := h.command(context.Background(),
		proto.Message{Type: "session.input", SessionID: "s", Text: "still there?"}); err != nil {
		t.Fatal(err)
	}
	var input, start int
	for _, m := range sent() {
		if m.SessionID != "s" {
			continue
		}
		switch m.Type {
		case "session.input":
			input++
		case "session.start":
			start++
		}
	}
	if input != 1 || start != 0 {
		t.Fatalf("input=%d start=%d, want the live process to get the input", input, start)
	}
}

package node

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"sync"
	"testing"
)

// Presence is asked of Slack per person, then reused for a minute.
func TestSlackPresenceIsCached(t *testing.T) {
	calls := 0
	var mu sync.Mutex
	n := slackPeopleNode(t, func(w http.ResponseWriter, r *http.Request) {
		r.ParseForm()
		mu.Lock()
		calls++
		mu.Unlock()
		state := "away"
		if r.Form.Get("user") == "U1" {
			state = "active"
		}
		fmt.Fprintf(w, `{"ok":true,"presence":%q}`, state)
	})
	for i := 0; i < 2; i++ {
		v, err := n.slackRPC(
			context.Background(),
			"slack.presence",
			json.RawMessage(`{"ids":["U1","U2"]}`),
		)
		if err != nil {
			t.Fatal(err)
		}
		got := v.(map[string]any)["presence"].(map[string]string)
		if got["U1"] != "active" || got["U2"] != "away" {
			t.Fatal(got)
		}
	}
	if calls != 2 {
		t.Fatalf("%d Slack calls, want 2", calls)
	}
}

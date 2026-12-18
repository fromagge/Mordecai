package hub

import (
	"context"
	"testing"
)

func TestSlackNotesKeptReadAndSynced(t *testing.T) {
	h, server, client := testHub(t)
	login(t, client, server.URL)
	h.addSlackNote(
		"laptop",
		map[string]any{"kind": "dm", "channel": "D1", "ts": "1792700000.000100", "text": "hi"},
	)
	h.addSlackNote(
		"laptop",
		map[string]any{
			"kind":    "mention",
			"channel": "C2",
			"ts":      "1792700000.000200",
			"text":    "@me",
		},
	)
	h.addSlackNote("laptop", map[string]any{"kind": "thread", "text": "replies"})
	var notes []SlackNote
	request(t, client, "GET", server.URL+"/api/slack/notes", nil, 200, &notes)
	if len(notes) != 3 || notes[0].Kind != "thread" || notes[2].Channel != "D1" || notes[0].Read {
		t.Fatalf("notes %+v", notes)
	}
	// The machine is offline: read here anyway, and say Slack did not get it.
	var res map[string]any
	request(
		t,
		client,
		"POST",
		server.URL+"/api/slack/notes/read",
		map[string]any{"ids": []int64{notes[2].ID}},
		200,
		&res,
	)
	if res["read"] != float64(1) || res["slack_error"] == nil {
		t.Fatalf("read %v", res)
	}
	request(t, client, "POST", server.URL+"/api/slack/notes/read", map[string]any{}, 400, nil)
	// Read in Slack itself: the poller clears that conversation's notes without calling Slack.
	if n, err := h.markSlackNotesRead(
		context.Background(),
		"node_id=? AND channel IN (?)",
		[]any{"laptop", "C2"},
		false,
	); err != nil ||
		n != 1 {
		t.Fatalf("sync %d %v", n, err)
	}
	request(t, client, "GET", server.URL+"/api/slack/notes", nil, 200, &notes)
	if !notes[1].Read || !notes[2].Read || notes[0].Read {
		t.Fatalf("after %+v", notes)
	}
	for i := 0; i < slackNotesKept+5; i++ {
		h.addSlackNote("laptop", map[string]any{"kind": "dm", "channel": "D9"})
	}
	var count int
	h.db.QueryRow("SELECT COUNT(*) FROM slack_notes WHERE node_id='laptop'").Scan(&count)
	if count != slackNotesKept {
		t.Fatalf("kept %d", count)
	}
}

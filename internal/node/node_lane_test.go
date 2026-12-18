package node

import "testing"

// Slack calls never queue behind Jira or GitHub, and long jobs never hold up either.
func TestRPCLanes(t *testing.T) {
	n := New(Config{})
	for method, want := range map[string]*rpcLane{
		"slack.history":   &n.slackLane,
		"jira.board":      &n.uiLane,
		"github.prs":      &n.uiLane,
		"prboard.refresh": &n.boardLane,
		"analyze":         &n.heavyLane,
		"history.search":  &n.heavyLane,
	} {
		if got := n.lane(method); got != want {
			t.Errorf("%s went to the wrong lane", method)
		}
	}
}

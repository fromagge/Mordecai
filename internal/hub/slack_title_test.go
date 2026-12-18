package hub

import "testing"

func TestSlackLinkIn(t *testing.T) {
	link, ts := slackLinkIn("https://x.slack.com/archives/C092EGWU66T/p1796921990366399" +
		"?thread_ts=1796666128.062169&cid=C092EGWU66T please fix")
	if ts != "1796921990.366399" || link == "" {
		t.Fatalf("got %q %q", link, ts)
	}
	if l, _ := slackLinkIn("no link here"); l != "" {
		t.Fatal("matched text without a link")
	}
}

func TestSlackChatTitle(t *testing.T) {
	got := slackChatTitle("Christian", "Can you rename this\nfunction please?")
	if got != "Slack · Christian: Can you rename this function" {
		t.Fatalf("got %q", got)
	}
	if slackChatTitle("a", "") != "" {
		t.Fatal("empty text should give no title")
	}
}

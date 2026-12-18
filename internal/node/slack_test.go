package node

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
)

func TestBuildPermalink(t *testing.T) {
	if got := buildPermalink(
		"https://gamma.slack.com/",
		"C092EGWU66T",
		"1792700987.335089",
	); got != "https://gamma.slack.com/archives/C092EGWU66T/p1792700987335089" {
		t.Fatal(got)
	}
}

func TestSlackHistoryPaginationAndDetails(t *testing.T) {
	userCalls := 0
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		r.ParseForm()
		switch r.URL.Path {
		case "/conversations.history":
			if r.Form.Get("channel") != "C1" || r.Form.Get("limit") != "200" ||
				r.Form.Get("cursor") != "older-page" ||
				r.Form.Get("latest") != "1792701000.000001" {
				t.Errorf("unexpected history params: %v", r.Form)
			}
			fmt.Fprint(
				w,
				`{"ok":true,"has_more":true,"response_metadata":{"next_cursor":"next-page"},`+
					`"messages":[{"ts":"1792700987.335089","user":"U1","text":"Hi <@U1>",`+
					`"edited":{"ts":"1792700990.000000"},"reply_count":2,"reply_users":["U1"],`+
					`"latest_reply":"1792700999.000000","attachments":[{"title":"Release",`+
					`"title_link":"https://example.com/release","text":"Ready","service_name":"Docs"}],`+
					`"files":[{"name":"report.txt","size":2048}],"reactions":[{"name":"eyes","count":2,`+
					`"users":["U2","UME"]}]}]}`,
			)
		case "/auth.test":
			fmt.Fprint(w, `{"ok":true,"user_id":"UME"}`)
		case "/conversations.open":
			fmt.Fprint(w, `{"ok":true,"channel":{"id":"DME"}}`)
		case "/users.info":
			userCalls++
			fmt.Fprint(
				w,
				`{"ok":true,"user":{"id":"U1","name":"dana","profile":{"display_name":"Dana",`+
					`"image_48":"https://example.com/avatar.png"}}}`,
			)
		default:
			t.Errorf("unexpected method %s", r.URL.Path)
		}
	}))
	defer server.Close()
	env := filepath.Join(t.TempDir(), "slack-env")
	if err := os.WriteFile(env, []byte("SLACK_TOKEN=fake-token\n"), 0600); err != nil {
		t.Fatal(err)
	}
	n := New(Config{Slack: &SlackConfig{EnvFile: env, APIBase: server.URL}})
	for i := 0; i < 2; i++ {
		value, err := n.slackRPC(
			context.Background(),
			"slack.history",
			json.RawMessage(
				`{"channel":"C1","limit":999,"cursor":"older-page","latest":"1792701000.000001"}`,
			),
		)
		if err != nil {
			t.Fatal(err)
		}
		page := value.(map[string]any)
		if page["next_cursor"] != "next-page" || page["has_more"] != true {
			t.Fatalf("pagination: %v", page)
		}
		messages := page["messages"].([]slackMessage)
		m := messages[0]
		if m.UserName != "Dana" || m.UserImage != "https://example.com/avatar.png" || !m.Edited ||
			m.Text != "Hi @Dana" ||
			m.RawText != "Hi <@U1|Dana>" ||
			m.LatestReply != "1792700999.000000" ||
			len(m.ReplyUsers) != 1 ||
			m.ReplyUsers[0].Image48 != m.UserImage ||
			len(m.Attachments) != 1 ||
			len(m.Files) != 1 ||
			len(m.Reactions) != 1 ||
			!m.Reactions[0].Mine {
			t.Fatalf("details: %+v", m)
		}
	}
	if userCalls != 1 {
		t.Fatalf("user lookups not cached: %d", userCalls)
	}
}

func TestSlackChannelsLastRead(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/users.conversations":
			fmt.Fprint(
				w,
				`{"ok":true,"channels":[{"id":"C1","name":"dev","last_read":"123.0"},{"id":"C2",`+
					`"name":"team","last_read":"124.0"}]}`,
			)
		case "/client.counts":
			fmt.Fprint(
				w,
				`{"ok":true,"channels":[{"id":"C1","has_unreads":true,"mention_count":3,"last_read":"125.0"}]}`,
			)
		}
	}))
	defer server.Close()
	env := filepath.Join(t.TempDir(), "slack-env")
	if err := os.WriteFile(env, []byte("SLACK_TOKEN=fake-token\n"), 0600); err != nil {
		t.Fatal(err)
	}
	n := New(Config{Slack: &SlackConfig{EnvFile: env, APIBase: server.URL}})
	value, err := n.slackRPC(context.Background(), "slack.channels", nil)
	if err != nil {
		t.Fatal(err)
	}
	channels := value.(map[string]any)["channels"].([]map[string]any)
	if channels[0]["last_read"] != "125.0" || channels[0]["mentions"] != 3 ||
		channels[1]["last_read"] != "124.0" {
		t.Fatal(channels)
	}
}

func TestSlackPostThreadAndSessionExpiry(t *testing.T) {
	expired := false
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		r.ParseForm()
		if r.Header.Get("Authorization") != "Bearer fake-token" {
			t.Error("missing auth")
		}
		if expired {
			fmt.Fprint(w, `{"ok":false,"error":"token_revoked"}`)
			return
		}
		if r.URL.Path != "/chat.postMessage" || r.Form.Get("channel") != "C1" ||
			r.Form.Get("thread_ts") != "123.456" ||
			r.Form.Get("text") != "Thread reply" {
			t.Errorf("unexpected post %s %v", r.URL.Path, r.Form)
		}
		fmt.Fprint(w, `{"ok":true,"ts":"124.000","channel":"C1"}`)
	}))
	defer server.Close()
	env := filepath.Join(t.TempDir(), "slack-env")
	if err := os.WriteFile(env, []byte("SLACK_TOKEN=fake-token\n"), 0600); err != nil {
		t.Fatal(err)
	}
	n := New(Config{Slack: &SlackConfig{EnvFile: env, APIBase: server.URL}})
	params := json.RawMessage(`{"channel":"C1","thread_ts":"123.456","text":"Thread reply"}`)
	out, err := n.slackRPC(context.Background(), "slack.post", params)
	if err != nil || out.(map[string]string)["ts"] != "124.000" {
		t.Fatalf("post=%v %v", out, err)
	}
	expired = true
	if _, err := n.slackRPC(context.Background(), "slack.post", params); err == nil ||
		!strings.Contains(err.Error(), "session expired") {
		t.Fatalf("expiry=%v", err)
	}
	for _, raw := range []string{`{}`, `{"channel":"C1","text":"  "}`, `{`} {
		if _, err := n.slackRPC(context.Background(), "slack.post", json.RawMessage(raw)); err == nil {
			t.Fatalf("accepted invalid post %s", raw)
		}
	}
}

func TestSlackEditAndBroadcast(t *testing.T) {
	var got []url.Values
	var paths []string
	n := slackTestNode(t, func(w http.ResponseWriter, r *http.Request) {
		r.ParseForm()
		got, paths = append(got, r.Form), append(paths, r.URL.Path)
		fmt.Fprint(w, `{"ok":true,"ts":"124.000","channel":"C1"}`)
	})
	if _, err := n.slackRPC(
		context.Background(),
		"slack.edit",
		json.RawMessage(`{"channel":"C1","ts":"1792700000.000200","text":"Fixed typo"}`),
	); err != nil {
		t.Fatal(err)
	}
	if paths[0] != "/chat.update" || got[0].Get("ts") != "1792700000.000200" ||
		got[0].Get("text") != "Fixed typo" {
		t.Fatalf("edit sent %s %v", paths[0], got[0])
	}
	for _, raw := range []string{
		`{"channel":"C1","ts":"1792700000.000200","text":" "}`,
		`{"channel":"C1","ts":"x","text":"a"}`,
		`{"channel":"bad","ts":"1792700000.000200","text":"a"}`,
	} {
		if _, err := n.slackRPC(context.Background(), "slack.edit", json.RawMessage(raw)); err == nil {
			t.Fatalf("accepted invalid edit %s", raw)
		}
	}
	if _, err := n.slackRPC(
		context.Background(),
		"slack.post",
		json.RawMessage(`{"channel":"C1","thread_ts":"1792700000.000200","text":"Also here",`+
			`"broadcast":true}`),
	); err != nil {
		t.Fatal(err)
	}
	if last := got[len(got)-1]; last.Get("reply_broadcast") != "true" ||
		last.Get("thread_ts") != "1792700000.000200" {
		t.Fatalf("broadcast sent %v", last)
	}
	if _, err := n.slackRPC(
		context.Background(),
		"slack.post",
		json.RawMessage(`{"channel":"C1","text":"Top level","broadcast":true}`),
	); err != nil {
		t.Fatal(err)
	}
	if got[len(got)-1].Has("reply_broadcast") {
		t.Fatal("broadcast without a thread")
	}
}

func slackTestNode(t *testing.T, handler http.HandlerFunc) *Node {
	t.Helper()
	server := httptest.NewServer(handler)
	t.Cleanup(server.Close)
	env := filepath.Join(t.TempDir(), "slack-env")
	if err := os.WriteFile(env, []byte("SLACK_TOKEN=fake-token\n"), 0600); err != nil {
		t.Fatal(err)
	}
	return New(Config{Slack: &SlackConfig{EnvFile: env, APIBase: server.URL}})
}

func TestSlackMentionsCarryThreadRoot(t *testing.T) {
	n := slackTestNode(t, func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/auth.test":
			fmt.Fprint(w, `{"ok":true,"user_id":"U0"}`)
		case "/search.messages":
			fmt.Fprint(
				w,
				`{"ok":true,"messages":{"matches":[{"ts":"1792700999.000200","user":"U1","text":"reply",`+
					`"channel":{"id":"C1","name":"dev"},`+
					`"permalink":"https://x.slack.com/archives/C1/p1792700999000200?`+
					`thread_ts=1792700900.000100&cid=C1"},`+
					`{"ts":"1792700800.000100","user":"U1","text":"top","channel":{"id":"C1","name":"dev"},`+
					`"permalink":"https://x.slack.com/archives/C1/p1792700800000100"}]}}`,
			)
		case "/users.info":
			fmt.Fprint(w, `{"ok":true,"user":{"id":"U1","name":"dana"}}`)
		}
	})
	value, err := n.slackRPC(context.Background(), "slack.mentions", nil)
	if err != nil {
		t.Fatal(err)
	}
	hits := value.(map[string]any)["messages"].([]map[string]any)
	if got := hits[0]["message"].(slackMessage).ThreadTS; got != "1792700900.000100" {
		t.Fatalf("reply thread_ts = %q", got)
	}
	if got := hits[1]["message"].(slackMessage).ThreadTS; got != "" {
		t.Fatalf("top-level thread_ts = %q", got)
	}
}

func TestSlackActivityFeed(t *testing.T) {
	n := slackTestNode(t, func(w http.ResponseWriter, r *http.Request) {
		r.ParseForm()
		switch r.URL.Path {
		case "/auth.test":
			fmt.Fprint(
				w,
				`{"ok":true,"user_id":"U0","url":"https://acme.enterprise.slack.com/","team_id":"T1",`+
					`"enterprise_id":"E1"}`,
			)
		case "/activity.feed":
			// Without SLACK_TEAM in the env file, the route comes from auth.test: the Grid org
			// first.
			if r.Form.Get("slack_route") != "E1:E1" {
				t.Errorf("activity.feed route %q", r.Form.Get("slack_route"))
			}
			// Slack's web client request: chrono_v1 inbox mode and DMs among the types.
			if r.Form.Get("mode") != "chrono_v1" || r.Form.Get("is_activity_inbox") != "true" ||
				!strings.Contains(r.Form.Get("types"), "bot_dm_bundle") ||
				r.Form.Has("snooze_only") {
				t.Errorf("activity.feed params %v", r.Form)
			}
			fmt.Fprint(w, `{"ok":true,"items":[
				{"is_unread":true,"feed_ts":"1792701000.000000","key":"r1",
				"item":{"type":"message_reaction",
					"message":{"ts":"1792700999.000200","channel":"C1","thread_ts":"1792700900.000100"},
					"reaction":{"user":"U1","name":"eyes"}}},
				{"feed_ts":"1792700990.000000","key":"t1","item":{"type":"thread_v2",
					"bundle_info":{"payload":{"thread_entry":{"channel_id":"C2",
						"latest_ts":"1792700980.000300","thread_ts":"1792700970.000100",
						"unread_msg_count":2}}}}},
				{"feed_ts":"1792700950.000000","key":"m1","item":{"type":"at_user",
					"message":{"ts":"1792700950.000000","channel":"C3"}}},
				{"is_unread":true,"feed_ts":"1792700940.000000","key":"d1","item":{"type":"bot_dm_bundle",
					"bundle_info":{"unread_count":1,
						"payload":{"message":{"ts":"1792700940.000000","channel":"D4"}}}}}],
				"response_metadata":{"next_cursor":"more"}}`)
		case "/conversations.replies":
			fmt.Fprintf(
				w,
				`{"ok":true,"messages":[{"ts":%q,"user":"U1","text":"msg in %s"}]}`,
				r.Form.Get("ts"),
				r.Form.Get("channel"),
			)
		case "/users.info":
			fmt.Fprint(
				w,
				`{"ok":true,"user":{"id":"U1","name":"dana","profile":{"display_name":"Dana"}}}`,
			)
		default:
			t.Errorf("unexpected method %s", r.URL.Path)
		}
	})
	value, err := n.slackRPC(context.Background(), "slack.activity", nil)
	if err != nil {
		t.Fatal(err)
	}
	page := value.(map[string]any)
	items := page["items"].([]slackActivityItem)
	if page["next_cursor"] != "more" || len(items) != 4 {
		t.Fatalf("page: %+v", page)
	}
	r, th, m := items[0], items[1], items[2]
	if r.Kind != "reaction" || !r.Unread || r.Reaction == nil || r.Reaction.Name != "eyes" ||
		r.Reaction.UserName != "Dana" ||
		r.ThreadTS != "1792700900.000100" ||
		r.Message == nil ||
		r.Message.TS != "1792700999.000200" {
		t.Fatalf("reaction: %+v", r)
	}
	if th.Kind != "thread" || th.Channel != "C2" || th.ThreadTS != "1792700970.000100" ||
		th.Replies != 2 ||
		th.Message == nil ||
		th.Message.TS != "1792700980.000300" ||
		th.Root == nil ||
		th.Root.TS != "1792700970.000100" {
		t.Fatalf("thread: %+v", th)
	}
	if m.Kind != "mention" || m.Channel != "C3" || m.Message == nil ||
		m.Message.Text != "msg in C3" {
		t.Fatalf("mention: %+v", m)
	}
	if d := items[3]; d.Kind != "dm" || d.Channel != "D4" || !d.Unread || d.Message == nil ||
		d.Message.Text != "msg in D4" {
		t.Fatalf("dm: %+v", d)
	}
}

func TestSlackActivityFallsBackToMentions(t *testing.T) {
	n := slackTestNode(t, func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/activity.feed":
			fmt.Fprint(w, `{"ok":false,"error":"unknown_method"}`)
		case "/auth.test":
			fmt.Fprint(w, `{"ok":true,"user_id":"U0"}`)
		case "/search.messages":
			fmt.Fprint(
				w,
				`{"ok":true,"messages":{"matches":[{"ts":"1792700999.000200","user":"U1","text":"hey",`+
					`"channel":{"id":"C1","name":"dev"},`+
					`"permalink":"https://x.slack.com/archives/C1/p1792700999000200?`+
					`thread_ts=1792700900.000100"}]}}`,
			)
		case "/users.info":
			fmt.Fprint(w, `{"ok":true,"user":{"id":"U1","name":"dana"}}`)
		}
	})
	value, err := n.slackRPC(context.Background(), "slack.activity", nil)
	if err != nil {
		t.Fatal(err)
	}
	page := value.(map[string]any)
	items := page["items"].([]slackActivityItem)
	if page["fallback"] != true || len(items) != 1 || items[0].Kind != "mention" ||
		items[0].ThreadTS != "1792700900.000100" {
		t.Fatalf("fallback: %+v", page)
	}
	if reason, _ := value.(map[string]any)["fallback_reason"].(string); !strings.Contains(
		reason,
		"unknown_method",
	) {
		t.Fatalf("fallback_reason = %q", reason)
	}
}

func TestSlackChannelsStarred(t *testing.T) {
	n := slackTestNode(t, func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/users.conversations":
			fmt.Fprint(
				w,
				`{"ok":true,"channels":[{"id":"C1","name":"dev","is_channel":true},{"id":"C2","name":"ops",`+
					`"is_channel":true}]}`,
			)
		case "/users.channelSections.list":
			fmt.Fprint(
				w,
				`{"ok":true,"channel_sections":[{"type":"standard",`+
					`"channel_ids_page":{"channel_ids":["C1"]}},{"type":"stars",`+
					`"channel_ids_page":{"channel_ids":["C2"]}}]}`,
			)
		default:
			fmt.Fprint(w, `{"ok":true}`)
		}
	})
	value, err := n.slackRPC(context.Background(), "slack.channels", nil)
	if err != nil {
		t.Fatal(err)
	}
	starred := map[string]bool{}
	for _, ch := range value.(map[string]any)["channels"].([]map[string]any) {
		if ch["starred"] == true {
			starred[ch["id"].(string)] = true
		}
	}
	if !starred["C2"] || starred["C1"] {
		t.Fatalf("starred: %v", starred)
	}
}

func TestSlackChatTools(t *testing.T) {
	var posted url.Values
	n := slackTestNode(t, func(w http.ResponseWriter, r *http.Request) {
		r.ParseForm()
		switch r.URL.Path {
		case "/conversations.replies":
			if r.Form.Get("channel") != "C1" || r.Form.Get("ts") != "1700000000.000100" {
				t.Errorf("replies %v", r.Form)
			}
			w.Write(
				[]byte(
					`{"ok":true,"messages":[{"ts":"1700000000.000100","text":"root"},{"ts":"1700000001.000200",` +
						`"text":"reply"}]}`,
				),
			)
		case "/chat.postMessage":
			posted = r.Form
			w.Write([]byte(`{"ok":true,"channel":"C1","ts":"1700000002.000300"}`))
		case "/chat.getPermalink":
			w.Write(
				[]byte(
					`{"ok":true,"permalink":"https://team.slack.com/archives/C1/p1700000002000300"}`,
				),
			)
		default:
			w.Write([]byte(`{"ok":true}`))
		}
	})
	bridge, err := newPermissionBridge(func(json.RawMessage) {})
	if err != nil {
		t.Fatal(err)
	}
	defer bridge.Close()
	bridge.hub = n.sessionTools("s", Profile{})
	input := `{"jsonrpc":"2.0","id":1,"method":"tools/list"}` + "\n" +
		`{"jsonrpc":"2.0","id":2,"method":"tools/call",` +
		`"params":{"name":"slack_read_thread","arguments":{"url":` +
		`"https://team.slack.com/archives/C1/p1700000001000200?thread_ts=1700000000.000100"}}}` +
		"\n" +
		`{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"slack_send_message",` +
		`"arguments":{"text":"on it","reply_to":` +
		`"https://team.slack.com/archives/C1/p1700000001000200?thread_ts=1700000000.000100"}}}` +
		"\n"
	var out strings.Builder
	if err = ServePermissionMCP(strings.NewReader(input), &out, bridge.path); err != nil {
		t.Fatal(err)
	}
	s := out.String()
	for _, want := range []string{
		`"name":"slack_send_message"`,
		`"name":"slack_search"`,
		`reply`,
		`p1700000002000300`,
	} {
		if !strings.Contains(s, want) {
			t.Fatalf("missing %s in %s", want, s)
		}
	}
	if posted.Get("channel") != "C1" || posted.Get("thread_ts") != "1700000000.000100" ||
		posted.Get("text") != "on it" {
		t.Fatalf("post %v", posted)
	}
	n.Config.Slack = nil
	out.Reset()
	if err = ServePermissionMCP(
		strings.NewReader(`{"jsonrpc":"2.0","id":1,"method":"tools/list"}`+"\n"),
		&out,
		bridge.path,
	); err != nil {
		t.Fatal(err)
	}
	if strings.Contains(out.String(), "slack_") {
		t.Fatal("Slack tools listed without Slack configured")
	}
}

func TestSlackMessageChannelStringOrObject(t *testing.T) {
	var ms []rawSlackMessage
	if err := json.Unmarshal(
		[]byte(
			`[{"ts":"1","channel":"C1"},{"ts":"2","channel":{"id":"C2","name":"general"}},`+
				`{"ts":"3"}]`,
		),
		&ms,
	); err != nil {
		t.Fatal(err)
	}
	if ms[0].Channel.ID != "C1" || ms[1].Channel.ID != "C2" || ms[1].Channel.Name != "general" ||
		ms[2].Channel.ID != "" {
		t.Fatalf("%+v", ms)
	}
}

func TestSlackGroupDMsNamedAfterMembers(t *testing.T) {
	memberCalls := 0
	n := slackTestNode(t, func(w http.ResponseWriter, r *http.Request) {
		r.ParseForm()
		switch r.URL.Path {
		case "/users.conversations":
			fmt.Fprint(
				w,
				`{"ok":true,"channels":[{"id":"G1","name":"mpdm-me--ana--ben-1","is_mpim":true},{"id":"D1",`+
					`"is_im":true,"user":"U2"}]}`,
			)
		case "/auth.test":
			fmt.Fprint(w, `{"ok":true,"user_id":"UME"}`)
		case "/conversations.open":
			fmt.Fprint(w, `{"ok":true,"channel":{"id":"DME"}}`)
		case "/conversations.members":
			memberCalls++
			fmt.Fprint(w, `{"ok":true,"members":["UME","U1","U2"]}`)
		case "/users.info":
			names := map[string]string{"UME": "Me", "U1": "Ana Lima", "U2": "Ben Okafor"}
			id := r.Form.Get("user")
			fmt.Fprintf(
				w,
				`{"ok":true,"user":{"id":%q,"name":%q,"real_name":%q,"profile":{"real_name":%q,`+
					`"image_48":"https://img/%s.png"}}}`,
				id,
				id,
				names[id],
				names[id],
				id,
			)
		}
	})
	for range 2 {
		value, err := n.slackRPC(context.Background(), "slack.channels", nil)
		if err != nil {
			t.Fatal(err)
		}
		byID := map[string]map[string]any{}
		for _, ch := range value.(map[string]any)["channels"].([]map[string]any) {
			byID[ch["id"].(string)] = ch
		}
		g, d := byID["G1"], byID["D1"]
		members, _ := g["members"].([]slackParticipant)
		if g["name"] != "Ana Lima, Ben Okafor" || len(members) != 2 ||
			members[0].Image48 != "https://img/U1.png" {
			t.Fatalf("group DM: %+v", g)
		}
		if d["name"] != "Ben Okafor" || d["image"] != "https://img/U2.png" {
			t.Fatalf("DM: %+v", d)
		}
	}
	if memberCalls != 1 {
		t.Fatalf("group members fetched %d times, want once", memberCalls)
	}
}

func TestSlackUnreadAndUserCacheSurvivesRestart(t *testing.T) {
	infoCalls := 0
	handler := func(w http.ResponseWriter, r *http.Request) {
		r.ParseForm()
		switch r.URL.Path {
		case "/client.counts":
			fmt.Fprint(
				w,
				`{"ok":true,"channels":[{"id":"C1","has_unreads":true,"mention_count":2,"latest":"9.1"}],`+
					`"ims":[{"id":"D1","has_unreads":true,"latest":"9.2"}],"mpims":[],`+
					`"threads":{"has_unreads":true,"mention_count":1}}`,
			)
		case "/auth.test":
			fmt.Fprint(w, `{"ok":true,"user_id":"UME"}`)
		case "/conversations.open":
			fmt.Fprint(w, `{"ok":true,"channel":{"id":"DME"}}`)
		case "/users.info":
			infoCalls++
			fmt.Fprint(
				w,
				`{"ok":true,"user":{"id":"U1","name":"ana","real_name":"Ana Lima",`+
					`"profile":{"real_name":"Ana Lima","image_48":"https://img/ana.png"}}}`,
			)
		}
	}
	n := slackTestNode(t, handler)
	v, err := n.slackRPC(context.Background(), "slack.unread", nil)
	if err != nil {
		t.Fatal(err)
	}
	u := v.(map[string]any)
	if u["user_id"] != "UME" || len(u["conversations"].([]map[string]any)) != 2 ||
		u["threads"].(map[string]any)["mentions"] != 1 {
		t.Fatalf("unread: %+v", u)
	}
	if got := n.Config.Slack.user(context.Background(), "U1"); got.RealName != "Ana Lima" {
		t.Fatalf("user: %+v", got)
	}
	again := slackTestNode(t, handler)
	again.Config.Slack.EnvFile = n.Config.Slack.EnvFile
	again.slackRPC(context.Background(), "slack.unread", nil)
	if got := again.Config.Slack.user(context.Background(), "U1"); got.RealName != "Ana Lima" ||
		got.Image48 != "https://img/ana.png" ||
		infoCalls != 1 {
		t.Fatalf("after restart: %+v, users.info called %d times", got, infoCalls)
	}
}

func TestSlackReactAndMark(t *testing.T) {
	calls := []string{}
	n := slackTestNode(t, func(w http.ResponseWriter, r *http.Request) {
		r.ParseForm()
		calls = append(
			calls,
			r.URL.Path+" "+r.Form.Get(
				"channel",
			)+" "+r.Form.Get(
				"timestamp",
			)+r.Form.Get(
				"ts",
			)+" "+r.Form.Get(
				"name",
			),
		)
		if r.URL.Path == "/conversations.info" {
			fmt.Fprint(w, `{"ok":true,"channel":{"last_read":"1792700900.000000"}}`)
			return
		}
		if r.URL.Path == "/reactions.add" {
			fmt.Fprint(w, `{"ok":false,"error":"already_reacted"}`)
			return
		}
		fmt.Fprint(w, `{"ok":true}`)
	})
	for _, p := range []string{
		`{"channel":"C1","ts":"1792700987.335089","name":"thumbsup"}`,
		`{"channel":"C1","ts":"1792700987.335089","name":"eyes","remove":true}`,
	} {
		if _, err := n.slackRPC(context.Background(), "slack.react", json.RawMessage(p)); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := n.slackRPC(
		context.Background(),
		"slack.mark",
		json.RawMessage(`{"channel":"D1","ts":"1792700987.335089"}`),
	); err != nil {
		t.Fatal(err)
	}
	for _, bad := range []string{
		`{"channel":"C1","ts":"1792700987.335089","name":"<script>"}`,
		`{"channel":"x/y","ts":"1","name":"eyes"}`,
	} {
		if _, err := n.slackRPC(context.Background(), "slack.react", json.RawMessage(bad)); err == nil {
			t.Fatalf("accepted %s", bad)
		}
	}
	if _, err := n.slackRPC(
		context.Background(),
		"slack.delete",
		json.RawMessage(`{"channel":"D1","ts":"1792700987.335089"}`),
	); err != nil {
		t.Fatal(err)
	}
	// Already read further: no mark.
	if _, err := n.slackRPC(
		context.Background(),
		"slack.mark",
		json.RawMessage(`{"channel":"D1","ts":"1792700800.000001"}`),
	); err != nil {
		t.Fatal(err)
	}
	want := []string{
		"/reactions.add C1 1792700987.335089 thumbsup",
		"/reactions.remove C1 1792700987.335089 eyes",
		"/conversations.info D1  ",
		"/conversations.mark D1 1792700987.335089 ",
		"/chat.delete D1 1792700987.335089 ",
		"/conversations.info D1  ",
	}
	if strings.Join(calls, "|") != strings.Join(want, "|") {
		t.Fatalf("calls %q", calls)
	}
}

func TestSlackThemeFromPrefs(t *testing.T) {
	n := slackTestNode(t, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/users.prefs.get" {
			t.Errorf("unexpected %s", r.URL.Path)
		}
		fmt.Fprint(
			w,
			`{"ok":true,"prefs":{"sidebar_theme":"default","sidebar_theme_custom_values":"",`+
				`"ia_theme":"{\"primary\":{\"palette\":\"grass\",\"custom\":\"#BEB0FF\"},`+
				`\"useCustomHex\":true}"}}`,
		)
	})
	v, err := n.slackRPC(context.Background(), "slack.theme", nil)
	if err != nil {
		t.Fatal(err)
	}
	b, _ := json.Marshal(v)
	if !strings.Contains(string(b), `"custom":"#BEB0FF"`) ||
		!strings.Contains(string(b), `"useCustomHex":true`) {
		t.Fatalf("theme %s", b)
	}
}

// Enterprise Grid workspaces can refuse client.counts unless it's routed to the workspace; when
// every
// variant is refused the heartbeat still answers instead of failing each poll.
func TestSlackCountsOnRestrictedWorkspace(t *testing.T) {
	for _, tc := range []struct {
		name       string
		allowWeb   bool
		allowTeam  bool
		wantRoute  string
		wantUnread bool
	}{
		{name: "routed", allowWeb: true, wantRoute: "web", wantUnread: true},
		{name: "team id", allowTeam: true, wantRoute: "team", wantUnread: true},
		{name: "restricted", wantRoute: "none"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			calls := 0
			server := httptest.NewServer(
				http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
					r.ParseForm()
					switch r.URL.Path {
					case "/auth.test":
						fmt.Fprint(w, `{"ok":true,"user_id":"UME","team_id":"T9"}`)
					case "/conversations.open":
						fmt.Fprint(w, `{"ok":true,"channel":{"id":"DME"}}`)
					case "/client.counts":
						calls++
						if (tc.allowWeb && r.Form.Get("slack_route") == "T9:T9") ||
							(tc.allowTeam && r.Form.Get("team_id") == "T9") {
							fmt.Fprint(
								w,
								`{"ok":true,"channels":[{"id":"C1","has_unreads":true,"mention_count":1,`+
									`"latest":"1792700000.000100"}],"ims":[],"mpims":[],"threads":{}}`,
							)
							return
						}
						fmt.Fprint(w, `{"ok":false,"error":"team_is_restricted"}`)
					default:
						fmt.Fprint(w, `{"ok":true}`)
					}
				}),
			)
			defer server.Close()
			env := filepath.Join(t.TempDir(), "slack-env")
			os.WriteFile(env, []byte("SLACK_TOKEN=fake-token\nSLACK_TEAM=T9\n"), 0600)
			sc := &SlackConfig{EnvFile: env, APIBase: server.URL}
			n := New(Config{Slack: sc})
			out, err := n.slackRPC(context.Background(), "slack.unread", nil)
			if err != nil {
				t.Fatalf("unread failed: %v", err)
			}
			convs := out.(map[string]any)["conversations"].([]map[string]any)
			if got := len(convs) == 1 && convs[0]["unread"] == true; got != tc.wantUnread {
				t.Fatalf("conversations=%v", convs)
			}
			if sc.countsVia != tc.wantRoute {
				t.Fatalf("countsVia=%q want %q", sc.countsVia, tc.wantRoute)
			}
			// The working route (or "none") is remembered: the next heartbeat makes at most one
			// call.
			before := calls
			n.slackRPC(context.Background(), "slack.unread", nil)
			if calls-before > 1 {
				t.Fatalf("retried every variant again: %d calls", calls-before)
			}
		})
	}
}

// Env files without SLACK_HOST/SLACK_TEAM: web-only methods try the Grid org, then the team, and
// keep
// whichever Slack accepts.
func TestSlackWebRouteDerivedAndRemembered(t *testing.T) {
	var routes []string
	n := slackTestNode(t, func(w http.ResponseWriter, r *http.Request) {
		r.ParseForm()
		switch r.URL.Path {
		case "/auth.test":
			fmt.Fprint(
				w,
				`{"ok":true,"user_id":"U0","url":"https://acme.slack.com/","team_id":"T1",`+
					`"enterprise_id":"E1"}`,
			)
		case "/activity.feed":
			routes = append(routes, r.Form.Get("slack_route"))
			if r.Form.Get("slack_route") != "T1:T1" {
				fmt.Fprint(w, `{"ok":false,"error":"not_allowed_token_type"}`)
				return
			}
			fmt.Fprint(w, `{"ok":true,"items":[]}`)
		}
	})
	for i := 0; i < 2; i++ {
		v, err := n.slackRPC(context.Background(), "slack.activity", nil)
		if err != nil || v.(map[string]any)["fallback"] == true {
			t.Fatalf("activity fell back: %v %v", v, err)
		}
	}
	if strings.Join(routes, ",") != "E1:E1,T1:T1,T1:T1" {
		t.Fatalf("routes tried %v", routes)
	}
}

// slack.file sends the Slack session, so it only ever fetches files.slack.com.
func TestSlackFileOnlyFetchesSlackFiles(t *testing.T) {
	n := slackTestNode(
		t,
		func(w http.ResponseWriter, r *http.Request) { t.Errorf("unexpected request %s", r.URL) },
	)
	for _, raw := range []string{
		"https://evil.example/a.png",
		"http://files.slack.com/a.png",
		"https://files.slack.com.evil.example/a.png",
		"https://user@evil.example/files.slack.com/a.png",
		"",
		"file:///etc/passwd",
	} {
		if _, err := n.slackRPC(
			context.Background(),
			"slack.file",
			json.RawMessage(`{"url":`+strconv.Quote(raw)+`}`),
		); err == nil {
			t.Fatalf("fetched %q", raw)
		}
	}
	for _, ok := range []string{
		"https://files.slack.com/x",
		"https://a.slack-files.com/x",
		"https://b.slack-edge.com/x",
	} {
		u, _ := url.Parse(ok)
		if !slackFileHost(u) {
			t.Fatalf("redirect to %s refused", ok)
		}
	}
	if u, _ := url.Parse("https://slack-edge.com.evil.example/x"); slackFileHost(u) {
		t.Fatal("redirect to a look-alike host allowed")
	}
}

// Enterprise Grid: org-only methods use SLACK_ENTERPRISE_TOKEN (and its cookie), everything else
// the
// workspace token, so Activity and unread counts work without breaking channel listing.
func TestSlackEnterpriseTokenForOrgMethods(t *testing.T) {
	seen := map[string]string{}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		r.ParseForm()
		auth := r.Header.Get("Authorization") + " " + r.Header.Get("Cookie")
		seen[r.URL.Path] = auth
		org := auth == "Bearer org-token d=org-cookie"
		switch r.URL.Path {
		case "/auth.test":
			fmt.Fprint(w, `{"ok":true,"user_id":"UME","team_id":"T1","enterprise_id":"E1"}`)
		case "/activity.feed", "/client.counts":
			if !org {
				fmt.Fprint(w, `{"ok":false,"error":"team_is_restricted"}`)
				return
			}
			fmt.Fprint(
				w,
				`{"ok":true,"items":[],"channels":[{"id":"C1","has_unreads":true}],"ims":[],"mpims":[]}`,
			)
		default:
			if org {
				fmt.Fprint(w, `{"ok":false,"error":"enterprise_is_restricted"}`)
				return
			}
			fmt.Fprint(w, `{"ok":true,"channel":{"id":"DME"}}`)
		}
	}))
	defer server.Close()
	env := filepath.Join(t.TempDir(), "slack-env")
	os.WriteFile(
		env,
		[]byte(
			"SLACK_TOKEN=ws-token\nSLACK_D_COOKIE=ws-cookie\n"+
				"SLACK_ENTERPRISE_TOKEN=org-token\nSLACK_ENTERPRISE_D_COOKIE=org-cookie\n",
		),
		0600,
	)
	n := New(Config{Slack: &SlackConfig{EnvFile: env, APIBase: server.URL}})
	act, err := n.slackRPC(context.Background(), "slack.activity", nil)
	if err != nil || act.(map[string]any)["fallback"] == true {
		t.Fatalf("activity: %v %v", act, err)
	}
	unread, err := n.slackRPC(context.Background(), "slack.unread", nil)
	if err != nil || len(unread.(map[string]any)["conversations"].([]map[string]any)) != 1 {
		t.Fatalf("unread: %v %v", unread, err)
	}
	if seen["/activity.feed"] != "Bearer org-token d=org-cookie" ||
		seen["/client.counts"] != "Bearer org-token d=org-cookie" ||
		seen["/auth.test"] != "Bearer ws-token d=ws-cookie" {
		t.Fatalf("tokens used: %v", seen)
	}
}

// Reading a thread here marks it read in Slack too, so its mention stops counting.
func TestSlackMarkThreadRead(t *testing.T) {
	var got url.Values
	n := slackTestNode(t, func(w http.ResponseWriter, r *http.Request) {
		r.ParseForm()
		if r.URL.Path == "/subscriptions.thread.mark" {
			got = r.Form
		}
		fmt.Fprint(w, `{"ok":true,"user_id":"UME","team_id":"T1"}`)
	})
	if _, err := n.slackRPC(
		context.Background(),
		"slack.mark",
		json.RawMessage(`{"channel":"C1","ts":"1792700999.000300","thread_ts":"1792700900.000100"}`),
	); err != nil {
		t.Fatal(err)
	}
	if got.Get("channel") != "C1" || got.Get("thread_ts") != "1792700900.000100" ||
		got.Get("ts") != "1792700999.000300" ||
		got.Get("read") != "1" {
		t.Fatalf("thread mark sent %v", got)
	}
	if _, err := n.slackRPC(
		context.Background(),
		"slack.mark",
		json.RawMessage(`{"channel":"C1","ts":"1792700999.000300","thread_ts":"bad"}`),
	); err == nil {
		t.Fatal("accepted a bad thread_ts")
	}
}

func TestThreadPermalink(t *testing.T) {
	base := "https://x.slack.com/archives/C1/p1792700987335089"
	cases := []struct{ link, thread, want string }{
		{base, "", base},
		{base, "1792700000.000200", base + "?cid=C1&thread_ts=1792700000.000200"},
		{base + "?thread_ts=1.2&cid=C1", "1792700000.000200", base + "?thread_ts=1.2&cid=C1"},
		{"", "1792700000.000200", ""},
	}
	for _, c := range cases {
		if got := threadPermalink(c.link, "C1", c.thread); got != c.want {
			t.Errorf("threadPermalink(%q, %q) = %q, want %q", c.link, c.thread, got, c.want)
		}
	}
}

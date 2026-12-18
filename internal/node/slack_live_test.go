package node

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/coder/websocket"
	"github.com/example/switchboard/internal/proto"
)

// The live connection connects like Slack's web client and tells the hub what changed, never what
// was said.
func TestSlackLiveConnectsLikeTheClientAndForwardsChanges(t *testing.T) {
	old := slackPingEvery
	slackPingEvery = 20 * time.Millisecond
	t.Cleanup(func() { slackPingEvery = old })
	pinged := make(chan struct{}, 1)
	var dialed http.Header
	var query map[string][]string
	var srv *httptest.Server
	srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.URL.Path == "/client.getWebSocketURL":
			json.NewEncoder(w).
				Encode(map[string]any{
					"ok":                    true,
					"primary_websocket_url": "ws" + strings.TrimPrefix(srv.URL, "http") + "/ws/",
					"routing_context":       "T1-2",
					"ttl_seconds":           604800,
				})
		case r.URL.Path == "/ws/":
			dialed, query = r.Header.Clone(), r.URL.Query()
			c, err := websocket.Accept(
				w,
				r,
				&websocket.AcceptOptions{InsecureSkipVerify: true},
			) // Slack takes app.slack.com's origin
			if err != nil {
				return
			}
			defer c.CloseNow()
			ctx := r.Context()
			c.Write(ctx, websocket.MessageText, []byte(`{"type":"hello"}`))
			c.Write(ctx, websocket.MessageText, []byte(`{"type":"user_typing","channel":"C1"}`))
			c.Write(
				ctx,
				websocket.MessageText,
				[]byte(
					`{"type":"message","channel":"D1","ts":"1.2","text":"secret words","user":"U1"}`,
				),
			)
			for {
				_, b, err := c.Read(ctx)
				if err != nil {
					return
				}
				if strings.Contains(string(b), `"type":"ping"`) {
					select {
					case pinged <- struct{}{}:
					default:
					}
				}
			}
		default: // auth.test and anything else
			json.NewEncoder(w).
				Encode(map[string]any{"ok": true, "user_id": "UME", "enterprise_id": ""})
		}
	}))
	defer srv.Close()
	env := filepath.Join(t.TempDir(), "slack.env")
	envBody := []byte("SLACK_TOKEN=fake-token\nSLACK_D_COOKIE=cookie-d\n")
	if err := os.WriteFile(env, envBody, 0600); err != nil {
		t.Fatal(err)
	}
	c := &SlackConfig{EnvFile: env, APIBase: srv.URL}
	var mu sync.Mutex
	sent := []map[string]any{}
	c.setLive(true, func(m proto.Message) {
		var ev map[string]any
		json.Unmarshal(m.Event, &ev)
		mu.Lock()
		sent = append(sent, ev)
		mu.Unlock()
	})
	defer c.setLive(false, nil)
	select {
	case <-pinged:
	case <-time.After(3 * time.Second):
		t.Fatalf("no ping; status=%v", c.live.status())
	}
	mu.Lock()
	defer mu.Unlock()
	if len(sent) != 2 || sent[0]["connected"] != true || sent[1]["kind"] != "message" ||
		sent[1]["channel"] != "D1" ||
		sent[1]["ts"] != "1.2" {
		t.Fatalf("sent=%v (typing isn't a change)", sent)
	}
	if b, _ := json.Marshal(sent); strings.Contains(string(b), "secret") {
		t.Fatal("message text reached the hub")
	}
	if query["token"][0] != "fake-token" || query["gateway_server"][0] != "T1-2" ||
		query["flannel"][0] != "3" ||
		dialed.Get("Cookie") != "d=cookie-d" ||
		dialed.Get("Origin") != "https://app.slack.com" ||
		!strings.HasPrefix(dialed.Get("User-Agent"), "Mozilla/5.0") {
		t.Fatalf("dialed with %v %v", query, dialed)
	}
	if st := c.live.status(); st["connected"] != true || st["on"] != true {
		t.Fatalf("status=%v", st)
	}
}

func TestSlackMayNotify(t *testing.T) {
	for _, c := range []struct {
		kind, channel, user, text string
		replies                   []string
		want                      bool
	}{
		{"message", "D1", "U1", "hi", nil, true},
		{"message", "D1", "UME", "mine", nil, false},
		{"message", "C1", "U1", "hey <@UME> look", nil, true},
		{"message", "C1", "U1", "<!here> deploy", nil, true},
		{"message", "C1", "U1", "chatter", nil, false},
		{"message", "C1", "U1", "", []string{"U2", "UME"}, true},
		{"reaction_added", "D1", "U1", "", nil, false},
		{"desktop_notification", "", "", "", nil, true},
	} {
		if got := slackMayNotify(c.kind, c.channel, c.user, c.text, c.replies, "UME"); got != c.want {
			t.Errorf("%+v: got %v", c, got)
		}
	}
}

func TestGroupMembersFromHandles(t *testing.T) {
	c := &SlackConfig{
		users: map[string]slackUser{
			"U1":  {ID: "U1", Name: "pquinn", RealName: "Pat Quinn"},
			"UME": {ID: "UME", Name: "alex.morgan", RealName: "Alex"},
		},
		cacheLoaded: true,
	}
	got := c.membersFromHandles("mpdm-pquinn--rsmith.work--alex.morgan-1", "UME")
	if len(got) != 2 || got[0].ID != "U1" || got[0].Name != "Pat Quinn" ||
		got[1].Name != "rsmith.work" {
		t.Fatalf("got %+v", got)
	}
}

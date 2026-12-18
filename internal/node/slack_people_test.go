package node

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func slackPeopleNode(t *testing.T, h http.HandlerFunc) *Node {
	t.Helper()
	server := httptest.NewServer(h)
	t.Cleanup(server.Close)
	env := filepath.Join(t.TempDir(), "slack-env")
	if err := os.WriteFile(env, []byte("SLACK_TOKEN=fake-token\n"), 0600); err != nil {
		t.Fatal(err)
	}
	return New(Config{Slack: &SlackConfig{EnvFile: env, APIBase: server.URL}})
}

// A big workspace lists DMs over several pages; the sidebar gets the recent ones from every page
// and leaves old ones out (they're found by searching people).
func TestSlackChannelsReadsEveryPageAndKeepsRecentDMs(t *testing.T) {
	var looked []string
	n := slackPeopleNode(t, func(w http.ResponseWriter, r *http.Request) {
		r.ParseForm()
		switch r.URL.Path {
		case "/users.conversations":
			if r.Form.Get("cursor") == "" {
				ims := []string{`{"id":"C1","name":"dev","is_channel":true}`}
				for i := 0; i < slackRecentDMs+10; i++ {
					ims = append(
						ims,
						fmt.Sprintf(`{"id":"DOLD%d","is_im":true,"user":"UOLD%d"}`, i, i),
					)
				}
				fmt.Fprintf(
					w,
					`{"ok":true,"channels":[%s],"response_metadata":{"next_cursor":"p2"}}`,
					strings.Join(ims, ","),
				)
				return
			}
			fmt.Fprint(
				w,
				`{"ok":true,"channels":[{"id":"DSAM","is_im":true,"user":"USAM"}],`+
					`"response_metadata":{"next_cursor":""}}`,
			)
		case "/client.counts":
			ims := []string{`{"id":"DSAM","latest":"1792700000.000100"}`}
			for i := 0; i < slackRecentDMs+10; i++ {
				ims = append(
					ims,
					fmt.Sprintf(`{"id":"DOLD%d","latest":"%d.000000"}`, i, 1700000000+i),
				)
			}
			fmt.Fprintf(w, `{"ok":true,"ims":[%s]}`, strings.Join(ims, ","))
		case "/users.info":
			looked = append(looked, r.Form.Get("user"))
			fmt.Fprintf(
				w,
				`{"ok":true,"user":{"id":"%s","name":"%s"}}`,
				r.Form.Get("user"),
				strings.ToLower(r.Form.Get("user")),
			)
		default:
			fmt.Fprint(w, `{"ok":false,"error":"unknown_method"}`)
		}
	})
	v, err := n.slackRPC(context.Background(), "slack.channels", nil)
	if err != nil {
		t.Fatal(err)
	}
	res := v.(map[string]any)
	ids := map[string]bool{}
	for _, c := range res["channels"].([]map[string]any) {
		ids[c["id"].(string)] = true
	}
	if !ids["C1"] || !ids["DSAM"] || ids["DOLD0"] ||
		!ids[fmt.Sprintf("DOLD%d", slackRecentDMs+9)] ||
		res["next_cursor"] != "" {
		t.Fatalf("channels: %v next %v", ids, res["next_cursor"])
	}
	if len(looked) > slackRecentDMs+1 {
		t.Fatalf("looked up %d people for old DMs", len(looked))
	}
}

func TestSlackUserSearchesWholeDirectoryAndOpensDM(t *testing.T) {
	pages := 0
	n := slackPeopleNode(t, func(w http.ResponseWriter, r *http.Request) {
		r.ParseForm()
		switch r.URL.Path {
		case "/users.list":
			pages++
			if r.Form.Get("cursor") == "" {
				fmt.Fprint(
					w,
					`{"ok":true,"members":[{"id":"U1","name":"ana"}],"response_metadata":{"next_cursor":"p2"}}`,
				)
				return
			}
			fmt.Fprint(
				w,
				`{"ok":true,"members":[`+
					`{"id":"U03D2DAE7UK","name":"sam.lee","profile":{"real_name":"Sam Lee"}},`+
					`{"id":"U9","name":"clyde.old","deleted":true}]}`,
			)
		case "/conversations.open":
			if r.Form.Get("users") != "U03D2DAE7UK" {
				t.Errorf("opened %v", r.Form)
			}
			fmt.Fprint(w, `{"ok":true,"channel":{"id":"DSAM"}}`)
		case "/users.info":
			fmt.Fprint(
				w,
				`{"ok":true,"user":{"id":"U03D2DAE7UK","name":"sam.lee",`+
					`"profile":{"real_name":"Sam Lee"}}}`,
			)
		default:
			fmt.Fprint(w, `{"ok":false,"error":"unknown_method"}`)
		}
	})
	for i := 0; i < 2; i++ {
		v, err := n.slackRPC(
			context.Background(),
			"slack.user",
			json.RawMessage(`{"id_or_name":"lee"}`),
		)
		if err != nil {
			t.Fatal(err)
		}
		users := v.(map[string]any)["users"].([]slackUser)
		if len(users) != 1 || users[0].ID != "U03D2DAE7UK" || users[0].RealName != "Sam Lee" {
			t.Fatal(users)
		}
	}
	if pages != 2 {
		t.Fatalf("directory read %d pages, want 2 (once, then cached)", pages)
	}
	v, err := n.slackRPC(
		context.Background(),
		"slack.open",
		json.RawMessage(`{"user":"U03D2DAE7UK"}`),
	)
	if err != nil {
		t.Fatal(err)
	}
	ch := v.(map[string]any)["channel"].(map[string]any)
	if ch["id"] != "DSAM" || ch["name"] != "Sam Lee" || ch["kind"] != "im" {
		t.Fatal(ch)
	}
}

// The emoji list is read from Slack once, then served from memory and from disk (so a restarted
// node doesn't ask again) for a week; "refresh" and an expired copy go back to Slack.
func TestSlackEmojiListIsCachedOnDisk(t *testing.T) {
	calls := 0
	n := slackPeopleNode(t, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/emoji.list" {
			calls++
			fmt.Fprint(w, `{"ok":true,"emoji":{"party":"https://e/p.png","alias":"alias:party"}}`)
			return
		}
		http.NotFound(w, r)
	})
	ctx := context.Background()
	c := n.Config.Slack
	got, err := c.emojiList(ctx, false)
	if err != nil || got["party"] == "" || calls != 1 {
		t.Fatalf("first read: %v %v calls=%d", got, err, calls)
	}
	if _, err := c.emojiList(ctx, false); err != nil || calls != 1 {
		t.Fatalf("second read should be cached: calls=%d err=%v", calls, err)
	}
	// A restarted node (empty memory) reads the file.
	c.mu.Lock()
	c.emoji = nil
	c.mu.Unlock()
	if got, err := c.emojiList(ctx, false); err != nil || got["alias"] != "alias:party" ||
		calls != 1 {
		t.Fatalf("after restart: %v %v calls=%d", got, err, calls)
	}
	// Refresh within 5 minutes still uses the copy.
	if _, err := c.emojiList(ctx, true); err != nil || calls != 1 {
		t.Fatalf("refresh right after a read: calls=%d", calls)
	}
	// An 8-day-old copy is read again and rewritten.
	old, _ := json.Marshal(slackEmojiDisk{
		Emoji: map[string]string{"old": "https://e/o.png"},
		At:    time.Now().Add(-8 * 24 * time.Hour),
	})
	if err := os.WriteFile(c.emojiFile(), old, 0600); err != nil {
		t.Fatal(err)
	}
	c.mu.Lock()
	c.emoji = nil
	c.mu.Unlock()
	if got, err := c.emojiList(ctx, false); err != nil || got["party"] == "" || calls != 2 {
		t.Fatalf("expired copy: %v %v calls=%d", got, err, calls)
	}
	var disk slackEmojiDisk
	b, _ := os.ReadFile(c.emojiFile())
	if json.Unmarshal(b, &disk) != nil || disk.Emoji["party"] == "" ||
		time.Since(disk.At) > time.Minute {
		t.Fatalf("file not rewritten: %s", b)
	}
}

func usersListPage(w http.ResponseWriter, ids []string, next string) {
	var ms []string
	for _, id := range ids {
		ms = append(ms, fmt.Sprintf(`{"id":%q,"name":%q}`, id, strings.ToLower(id)))
	}
	fmt.Fprintf(
		w,
		`{"ok":true,"members":[%s],"response_metadata":{"next_cursor":%q}}`,
		strings.Join(ms, ","),
		next,
	)
}

// A crawl that fails after the first page is not kept as the whole directory, and callers whose
// request ends first still get the pages read so far.
func TestSlackDirectoryPartialCrawlIsNotCached(t *testing.T) {
	old := dirRetryAfter
	dirRetryAfter = 0
	t.Cleanup(func() { dirRetryAfter = old })
	release := make(chan struct{})
	var calls atomic.Int32
	n := slackPeopleNode(t, func(w http.ResponseWriter, r *http.Request) {
		r.ParseForm()
		calls.Add(1)
		if r.Form.Get("cursor") == "" {
			usersListPage(w, []string{"U1", "U2"}, "p2")
			return
		}
		<-release
		fmt.Fprint(w, `{"ok":false,"error":"boom"}`)
	})
	c := n.Config.Slack
	ctx, cancel := context.WithTimeout(context.Background(), 300*time.Millisecond)
	defer cancel()
	got, complete, err := c.directory(ctx)
	if err != nil || complete || len(got) != 2 {
		t.Fatalf("got %d complete=%v err=%v, want the 2 loaded so far", len(got), complete, err)
	}
	close(release)
	for i := 0; i < 200; i++ {
		c.mu.Lock()
		running := c.dirLoad != nil
		c.mu.Unlock()
		if !running {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	c.mu.Lock()
	cached := c.dir
	c.mu.Unlock()
	if cached != nil {
		t.Fatalf("partial crawl cached as complete: %v", cached)
	}
	// The next lookup tries again rather than serving the partial list as complete.
	before := calls.Load()
	if _, complete, _ := c.directory(context.Background()); complete {
		t.Fatal("complete after a failed crawl")
	}
	if calls.Load() == before {
		t.Fatal("no new crawl after failure")
	}
}

// Many callers at once share one crawl.
func TestSlackDirectoryOneCrawlForConcurrentCallers(t *testing.T) {
	var calls atomic.Int32
	n := slackPeopleNode(t, func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		time.Sleep(100 * time.Millisecond)
		usersListPage(w, []string{"U1", "U2", "U3"}, "")
	})
	c := n.Config.Slack
	var wg sync.WaitGroup
	for i := 0; i < 10; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			got, complete, err := c.directory(context.Background())
			if err != nil || !complete || len(got) != 3 {
				t.Errorf("got %d complete=%v err=%v", len(got), complete, err)
			}
		}()
	}
	wg.Wait()
	if calls.Load() != 1 {
		t.Fatalf("%d users.list calls, want 1", calls.Load())
	}
}

// An expired list is served at once while a fresh one loads behind it.
func TestSlackDirectoryServesStaleListWhileRefreshing(t *testing.T) {
	release := make(chan struct{})
	var calls atomic.Int32
	n := slackPeopleNode(t, func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		<-release
		usersListPage(w, []string{"UNEW1", "UNEW2"}, "")
	})
	c := n.Config.Slack
	c.dir = []dirUser{{slackUser: slackUser{ID: "UOLD", Name: "old"}}}
	c.dirAt = time.Now().Add(-2 * dirTTL)
	got, complete, err := c.directory(context.Background())
	if err != nil || !complete || len(got) != 1 || got[0].ID != "UOLD" {
		t.Fatalf("got %v complete=%v err=%v, want the stale list", got, complete, err)
	}
	close(release)
	for i := 0; i < 200; i++ {
		c.mu.Lock()
		n := len(c.dir)
		c.mu.Unlock()
		if n == 2 {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	got, _, _ = c.directory(context.Background())
	if len(got) != 2 || calls.Load() != 1 {
		t.Fatalf("got %d people after %d calls, want 2 after 1", len(got), calls.Load())
	}
}

const peopleListJSON = `{"ok":true,"members":[` +
	`{"id":"U1","name":"sebastian.montes","profile":{"real_name":"Sebastian Montes"}},` +
	`{"id":"U2","name":"seb","profile":{"real_name":"Seb Other"}},` +
	`{"id":"U3","name":"ana","profile":{"real_name":"Ana Montes-Seb"}},` +
	`{"id":"U4","name":"jo_ann","profile":{"real_name":"Joann"}}]}`

func slackTagsNode(t *testing.T) *Node {
	return slackPeopleNode(t, func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/users.list":
			fmt.Fprint(w, peopleListJSON)
		case "/chat.postMessage", "/chat.update":
			fmt.Fprint(w, `{"ok":true,"ts":"1.2","channel":"C1"}`)
		default:
			fmt.Fprint(w, `{"ok":false,"error":"unknown_method"}`)
		}
	})
}

func findPeople(t *testing.T, n *Node, params string) []string {
	t.Helper()
	v, err := n.slackRPC(context.Background(), "slack.user", json.RawMessage(params))
	if err != nil {
		t.Fatal(err)
	}
	var ids []string
	for _, u := range v.(map[string]any)["users"].([]slackUser) {
		ids = append(ids, u.ID)
	}
	return ids
}

func TestSlackUserMatchesEveryWord(t *testing.T) {
	n := slackTagsNode(t)
	if got := findPeople(t, n, `{"id_or_name":"sebastian montes"}`); strings.Join(
		got,
		",",
	) != "U1" {
		t.Fatalf("full name: %v", got)
	}
	// Handle dots and underscores count as spaces; words may be in any order.
	if got := findPeople(t, n, `{"id_or_name":"montes sebastian"}`); strings.Join(
		got,
		",",
	) != "U1" {
		t.Fatalf("reordered: %v", got)
	}
	if got := findPeople(t, n, `{"id_or_name":"jo ann"}`); strings.Join(got, ",") != "U4" {
		t.Fatalf("underscore handle: %v", got)
	}
	if got := findPeople(t, n, `{"id_or_name":"sebastian zzz"}`); len(got) != 0 {
		t.Fatalf("one word missing should not match: %v", got)
	}
	// Names starting with the query come before names that only contain it.
	if got := findPeople(t, n, `{"id_or_name":"seb"}`); strings.Join(got, ",") != "U1,U2,U3" {
		t.Fatalf("prefix order: %v", got)
	}
	if got := findPeople(t, n, `{"id_or_name":"montes"}`); strings.Join(got, ",") != "U3,U1" &&
		strings.Join(got, ",") != "U1,U3" {
		t.Fatalf("montes: %v", got)
	}
}

func TestSlackPostCountsMentionsAndRanksThem(t *testing.T) {
	n := slackTagsNode(t)
	ctx := context.Background()
	post := func(text string) {
		raw, _ := json.Marshal(map[string]string{"channel": "C1", "text": text})
		if _, err := n.slackRPC(ctx, "slack.post", raw); err != nil {
			t.Fatal(err)
		}
	}
	if got := findPeople(t, n, `{"top":true}`); len(got) != 0 {
		t.Fatalf("top before any post: %v", got)
	}
	post("hi <@U3> and <@U3|ana> again <@U4>")
	post("<@U3> ping, plus <!here>")
	if got := findPeople(t, n, `{"top":true}`); strings.Join(got, ",") != "U3,U4" {
		t.Fatalf("top: %v", got)
	}
	// Tagged people lead the search even when another name starts with the query.
	if got := findPeople(t, n, `{"id_or_name":"seb"}`); got[0] != "U3" {
		t.Fatalf("frequent first: %v", got)
	}
	// Equal counts: the most recent wins.
	post("<@U1>")
	post("<@U4>")
	post("<@U1>")
	if got := findPeople(t, n, `{"top":true}`); strings.Join(got, ",") != "U1,U4,U3" {
		t.Fatalf("top after more posts: %v", got)
	}
	// Empty queries without top are still refused.
	if _, err := n.slackRPC(ctx, "slack.user", json.RawMessage(`{"id_or_name":""}`)); err == nil {
		t.Fatal("empty id_or_name should be an error")
	}
	// The counts survive a restart.
	c := n.Config.Slack
	b, err := os.ReadFile(c.cachePath)
	if err != nil {
		t.Fatal(err)
	}
	var d slackDiskCache
	if err := json.Unmarshal(b, &d); err != nil || d.Tagged["U3"].Count != 2 {
		t.Fatalf("saved: %v %+v", err, d.Tagged)
	}
	c2 := &SlackConfig{cachePath: c.cachePath}
	c2.loadCache()
	if c2.tagged["U3"].Count != 2 || c2.tagged["U1"].Count != 2 || c2.tagged["U4"].Count != 2 {
		t.Fatalf("reloaded: %+v", c2.tagged)
	}
}

func TestSlackEditCountsMentions(t *testing.T) {
	n := slackTagsNode(t)
	raw := json.RawMessage(`{"channel":"C1","ts":"1700000000.000100","text":"fixed <@U2>"}`)
	if _, err := n.slackRPC(context.Background(), "slack.edit", raw); err != nil {
		t.Fatal(err)
	}
	if got := findPeople(t, n, `{"top":true}`); strings.Join(got, ",") != "U2" {
		t.Fatalf("top: %v", got)
	}
}

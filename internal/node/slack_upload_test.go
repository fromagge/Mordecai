package node

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
)

func TestSlackUploadFilesPostsThemInOneThreadReply(t *testing.T) {
	var mu sync.Mutex
	uploaded := map[string]string{}
	var completed map[string]string
	var srv *httptest.Server
	srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, "/upload/") {
			if r.Header.Get("Authorization") != "" {
				t.Error("file bytes must go to the pre-signed URL without the user's token")
			}
			b, _ := io.ReadAll(r.Body)
			mu.Lock()
			uploaded[strings.TrimPrefix(r.URL.Path, "/upload/")] = string(b)
			mu.Unlock()
			return
		}
		r.ParseForm()
		switch filepath.Base(r.URL.Path) {
		case "files.getUploadURLExternal":
			id := "F" + r.Form.Get("filename")
			json.NewEncoder(w).
				Encode(map[string]any{"ok": true, "upload_url": srv.URL + "/upload/" + id, "file_id": id})
		case "files.completeUploadExternal":
			completed = map[string]string{
				"files":   r.Form.Get("files"),
				"channel": r.Form.Get("channel_id"),
				"thread":  r.Form.Get("thread_ts"),
				"comment": r.Form.Get("initial_comment"),
			}
			w.Write(
				[]byte(
					`{"ok":true,"files":[` +
						`{"id":"Fa.png","title":"a.png","permalink":"https://x/files/a"},` +
						`{"id":"Fb.mp4","title":"b.mp4","permalink":"https://x/files/b"}]}`,
				),
			)
		default:
			w.Write([]byte(`{"ok":false,"error":"unknown_method"}`))
		}
	}))
	defer srv.Close()
	dir := t.TempDir()
	env := filepath.Join(dir, ".env")
	os.WriteFile(env, []byte("SLACK_TOKEN=xoxc-1\nSLACK_D_COOKIE=cookie\n"), 0600)
	os.WriteFile(filepath.Join(dir, "a.png"), []byte("png bytes"), 0600)
	os.WriteFile(filepath.Join(dir, "b.mp4"), []byte("mp4 bytes"), 0600)
	n := &Node{Config: Config{Slack: &SlackConfig{EnvFile: env, APIBase: srv.URL}}}
	t.Chdir(dir)
	args := absPathArgs(
		json.RawMessage(
			`{"paths":["a.png","b.mp4"],"comment":"1/2 and 2/2",` +
				`"reply_to":"https://acme.slack.com/archives/C1/p1792700000000200"}`,
		),
	)
	v, err := n.slackTool("slack_upload_files", args)
	if err != nil {
		t.Fatal(err)
	}
	if uploaded["Fa.png"] != "png bytes" || uploaded["Fb.mp4"] != "mp4 bytes" {
		t.Fatalf("uploaded: %v", uploaded)
	}
	if completed["channel"] != "C1" || completed["thread"] != "1792700000.000200" ||
		completed["comment"] != "1/2 and 2/2" ||
		completed["files"] != `[{"id":"Fa.png","title":"a.png"},{"id":"Fb.mp4","title":"b.mp4"}]` {
		t.Fatalf("completed: %v", completed)
	}
	if out, _ := json.Marshal(v); !strings.Contains(string(out), "https://x/files/b") {
		t.Fatalf("result: %s", out)
	}
	for _, bad := range []string{
		`{"paths":["rel.png"],"channel":"C1"}`,
		`{"paths":[],"channel":"C1"}`,
		`{"paths":["` + filepath.Join(dir, "a.png") + `"]}`,
		`{"paths":["` + dir + `"],"channel":"C1"}`,
	} {
		if _, err := n.slackTool("slack_upload_files", json.RawMessage(bad)); err == nil {
			t.Fatalf("accepted %s", bad)
		}
	}
}

func TestToolCommandRepeatsArrayArguments(t *testing.T) {
	var def map[string]any
	for _, d := range slackTools() {
		if d.(map[string]any)["name"] == "slack_upload_files" {
			def = d.(map[string]any)
		}
	}
	got, err := cliArgs(def, []string{"paths=a.png", "paths=b.png", "channel=C1"})
	if err != nil || string(got) != `{"channel":"C1","paths":["a.png","b.png"]}` {
		t.Fatalf("%s %v", got, err)
	}
}

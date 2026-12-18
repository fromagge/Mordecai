package node

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

func TestSlackFileName(t *testing.T) {
	for in, want := range map[string]string{
		"https://files.slack.com/files-pri/TM91AJN1K-F0CE8SDNYEN/image.png": "F0CE8SDNYEN-image.png",
		"https://files.slack.com/files-pri/T1-F2/Ed's screen (1).png":       "F2-Ed_s_screen_1_.png",
		"https://files.slack.com/files-pri/T1-F2/..":                        "F2",
		"https://files.slack.com/":                                          "file",
	} {
		if got := slackFileName(in); got != want {
			t.Errorf("slackFileName(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestDownloadedImagesInlinesOnlySmallImages(t *testing.T) {
	dir := t.TempDir()
	png, txt := filepath.Join(dir, "a.png"), filepath.Join(dir, "a.txt")
	os.WriteFile(png, []byte("png"), 0600)
	os.WriteFile(txt, []byte("txt"), 0600)
	raw, _ := json.Marshal([]slackDownloaded{
		{URL: "u1", Path: png, MediaType: "image/png", Bytes: 3},
		{URL: "u2", Path: txt, MediaType: "text/plain", Bytes: 3},
		{URL: "u3", Path: png, MediaType: "image/png", Bytes: inlineImageMax + 1},
		{URL: "u4", Error: "Slack file: HTTP 403"},
	})
	got := downloadedImages(json.RawMessage(raw))
	if len(got) != 1 || got[0].(map[string]string)["data"] != "cG5n" ||
		got[0].(map[string]string)["mimeType"] != "image/png" {
		t.Fatalf("images = %v", got)
	}
}

func TestCodexMCPResultTextDropsImageData(t *testing.T) {
	raw := json.RawMessage(
		`{"content":[{"type":"text","text":"[{\"path\":\"/a.png\"}]"},` +
			`{"type":"image","mimeType":"image/png","data":"QUJD"}],"structured_content":null}`,
	)
	want := "[{\"path\":\"/a.png\"}]\n[1 image(s) shown to the agent]"
	if got := codexMCPResultText(raw); got != want {
		t.Fatalf("got %q", got)
	}
	if got := codexMCPResultText(json.RawMessage(`{"other":1}`)); got != `{"other":1}` {
		t.Fatalf("fallback %q", got)
	}
}

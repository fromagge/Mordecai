package node

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"strings"
	"time"
)

const (
	slackDownloadMax = 50 << 20
	inlineImageMax   = 3_750_000
)

type slackDownloaded struct {
	URL       string `json:"url"`
	Path      string `json:"path,omitempty"`
	MediaType string `json:"media_type,omitempty"`
	Bytes     int    `json:"bytes,omitempty"`
	Error     string `json:"error,omitempty"`
}

func (n *Node) slackDownload(session string, raw json.RawMessage) (any, error) {
	if n.Config.Slack == nil {
		return nil, fmt.Errorf("Slack is not configured on this node; set it up on the Slack page")
	}
	var a struct {
		URLs []string `json:"urls"`
	}
	if json.Unmarshal(raw, &a) != nil || len(a.URLs) == 0 || len(a.URLs) > 10 {
		return nil, fmt.Errorf("urls must list 1 to 10 files.slack.com links")
	}
	dir := filepath.Join(n.attachmentsDir(session), "slack")
	if err := os.MkdirAll(dir, 0700); err != nil {
		return nil, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 45*time.Second)
	defer cancel()
	out := []slackDownloaded{}
	for _, u := range a.URLs {
		d := slackDownloaded{URL: u}
		media, data, err := n.Config.Slack.fetchFile(ctx, u, slackDownloadMax)
		if err == nil {
			d.Path = filepath.Join(dir, slackFileName(u))
			err = os.WriteFile(d.Path, data, 0600)
		}
		if err != nil {
			d.Path, d.Error = "", err.Error()
		} else {
			d.MediaType, d.Bytes = media, len(data)
		}
		out = append(out, d)
	}
	return out, nil
}

var unsafeFileChars = regexp.MustCompile(`[^A-Za-z0-9._-]+`)

// slackFileName turns /files-pri/T…-F…/name.png into F…-name.png.
func slackFileName(raw string) string {
	u, err := url.Parse(raw)
	if err != nil {
		return "file"
	}
	parts := strings.Split(strings.Trim(u.Path, "/"), "/")
	name := path.Base(u.Path)
	if len(parts) >= 3 {
		if _, id, ok := strings.Cut(parts[1], "-"); ok {
			name = id + "-" + name
		}
	}
	name = strings.Trim(unsafeFileChars.ReplaceAllString(name, "_"), "._-")
	if name == "" {
		return "file"
	}
	return name
}

// downloadedImages turns slack_download_files results into MCP image content,
// so agents see the screenshots without opening the files.
func downloadedImages(value any) []any {
	raw, ok := value.(json.RawMessage)
	if !ok {
		return nil
	}
	var files []slackDownloaded
	if json.Unmarshal(raw, &files) != nil {
		return nil
	}
	content := []any{}
	for _, f := range files {
		if f.Path == "" || !slackImageTypes[f.MediaType] || f.Bytes > inlineImageMax {
			continue
		}
		data, err := os.ReadFile(f.Path)
		if err != nil {
			continue
		}
		content = append(
			content,
			map[string]string{
				"type":     "image",
				"mimeType": f.MediaType,
				"data":     base64.StdEncoding.EncodeToString(data),
			},
		)
	}
	return content
}

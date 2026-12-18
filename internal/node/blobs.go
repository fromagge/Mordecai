package node

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"strings"
)

// Large files move between the node and the hub as plain HTTP bodies on the
// hub's origin (the WebSocket's frames are capped at 40 MB): share_media
// uploads with POST /node/blob, attachments come down with GET /node/blob/<id>.

func (n *Node) blobURL(id string) (string, error) {
	u, err := url.Parse(n.Config.HubURL)
	if err != nil {
		return "", err
	}
	switch u.Scheme {
	case "ws":
		u.Scheme = "http"
	case "wss":
		u.Scheme = "https"
	}
	u.Path, u.RawQuery = "/node/blob", ""
	if id != "" {
		u.Path += "/" + id
	}
	return u.String(), nil
}

func hubError(resp *http.Response) error {
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 4096))
	var e struct {
		Error string `json:"error"`
	}
	if json.Unmarshal(body, &e) == nil && e.Error != "" {
		return fmt.Errorf("%s", e.Error)
	}
	if resp.StatusCode == 404 || resp.StatusCode == 405 {
		return fmt.Errorf("the hub does not take file uploads yet (update the hub)")
	}
	return fmt.Errorf("hub answered %s", resp.Status)
}

func (n *Node) uploadBlob(r io.Reader, size int64, mediaType string) (string, error) {
	base, err := n.blobURL("")
	if err != nil {
		return "", err
	}
	req, err := http.NewRequest("POST", base+"?media_type="+url.QueryEscape(mediaType), r)
	if err != nil {
		return "", err
	}
	req.ContentLength = size
	req.Header.Set("Content-Type", "application/octet-stream")
	req.Header.Set("Authorization", "Bearer "+n.Config.Token)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return "", hubError(resp)
	}
	var out struct {
		ID string `json:"id"`
	}
	if err = json.NewDecoder(io.LimitReader(resp.Body, 4096)).Decode(&out); err != nil ||
		out.ID == "" {
		return "", fmt.Errorf("hub gave no file id")
	}
	return out.ID, nil
}

// downloadBlob saves a stored hub file into dir under a temporary name and
// returns its path.
func (n *Node) downloadBlob(ctx context.Context, id, dir string) (string, error) {
	if len(id) != 64 || strings.Trim(id, "0123456789abcdef") != "" {
		return "", fmt.Errorf("invalid file id")
	}
	u, err := n.blobURL(id)
	if err != nil {
		return "", err
	}
	req, err := http.NewRequestWithContext(ctx, "GET", u, nil)
	if err != nil {
		return "", err
	}
	req.Header.Set("Authorization", "Bearer "+n.Config.Token)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return "", hubError(resp)
	}
	f, err := os.CreateTemp(dir, ".download-*")
	if err != nil {
		return "", err
	}
	_, err = io.Copy(f, resp.Body)
	if e := f.Close(); err == nil {
		err = e
	}
	if err != nil {
		os.Remove(f.Name())
		return "", err
	}
	return f.Name(), nil
}

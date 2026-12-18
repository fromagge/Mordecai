package hub

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/example/switchboard/internal/proto"
)

// Slack images (thumbnails, screenshots) live on files.slack.com behind the user's Slack session,
// which only the node has. The hub fetches each one once through the node (slack.file), keeps it on
// disk, and
// serves it with a long browser cache, so scrolling a channel never pulls the same image twice.

const (
	slackFileTTL   = 60 * 24 * time.Hour
	slackFileBytes = 500 << 20 // total kept on disk; oldest go first
	slackFileFetch = 4         // concurrent fetches per node
)

var slackFileMedia = map[string]bool{
	"image/png":  true,
	"image/jpeg": true,
	"image/gif":  true,
	"image/webp": true,
}

type slackFileGate struct {
	mu    sync.Mutex
	nodes map[string]chan struct{}
}

func (g *slackFileGate) slot(node string) chan struct{} {
	g.mu.Lock()
	defer g.mu.Unlock()
	if g.nodes == nil {
		g.nodes = map[string]chan struct{}{}
	}
	if g.nodes[node] == nil {
		g.nodes[node] = make(chan struct{}, slackFileFetch)
	}
	return g.nodes[node]
}

func slackFileURL(raw string) bool {
	u, err := url.Parse(raw)
	return err == nil && u.Scheme == "https" && strings.ToLower(u.Hostname()) == "files.slack.com"
}

func (h *Hub) slackFile(w http.ResponseWriter, r *http.Request, node string) {
	raw := r.URL.Query().Get("url")
	if !slackFileURL(raw) {
		http.Error(w, "only files.slack.com images", http.StatusBadRequest)
		return
	}
	sum := sha256.Sum256([]byte(node + "\x00" + raw))
	id := hex.EncodeToString(sum[:])
	dir := filepath.Join(h.Config.DataDir, "slack-files")
	path := filepath.Join(dir, id)
	var media string
	if h.db.QueryRow("SELECT media_type FROM slack_files WHERE id=?", id).Scan(&media) != nil ||
		fileMissing(path) {
		if h.lowDisk() {
			http.Error(w, "the hub is low on disk", http.StatusServiceUnavailable)
			return
		}
		gate := h.slackFiles.slot(node)
		select {
		case gate <- struct{}{}:
		case <-r.Context().Done():
			return
		}
		media = h.fetchSlackFile(r.Context(), node, raw, id, dir)
		<-gate
		if media == "" {
			http.Error(w, "couldn't load the image from Slack", http.StatusBadGateway)
			return
		}
	}
	w.Header().Set("Content-Type", media)
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Cross-Origin-Resource-Policy", "same-origin")
	// The URL names one Slack file version, so the bytes never change for it.
	w.Header().Set("Cache-Control", "private, max-age=31536000, immutable")
	http.ServeFile(w, r, path)
}

// fetchSlackFile asks the node for the image and stores it; it returns the media type, or "" on
// failure.
func (h *Hub) fetchSlackFile(ctx context.Context, node, raw, id, dir string) string {
	// Another request may have stored it while this one waited for a slot.
	var media string
	if h.db.QueryRow("SELECT media_type FROM slack_files WHERE id=?", id).Scan(&media) == nil &&
		!fileMissing(filepath.Join(dir, id)) {
		return media
	}
	ctx, cancel := context.WithTimeout(ctx, 45*time.Second)
	defer cancel()
	res, err := h.call(
		ctx,
		node,
		proto.Message{
			Type:   "rpc",
			Method: "slack.file",
			Params: proto.Raw(map[string]string{"url": raw}),
		},
	)
	if err != nil {
		return ""
	}
	var out struct {
		MediaType string `json:"media_type"`
		Data      []byte `json:"data"`
	}
	if json.Unmarshal(res, &out) != nil || !slackFileMedia[out.MediaType] || len(out.Data) == 0 {
		return ""
	}
	if os.MkdirAll(dir, 0700) != nil {
		return ""
	}
	f, err := os.CreateTemp(dir, ".slack-*")
	if err != nil {
		return ""
	}
	tmp := f.Name()
	_, err = f.Write(out.Data)
	if cerr := f.Close(); err == nil {
		err = cerr
	}
	if err == nil {
		err = os.Rename(tmp, filepath.Join(dir, id))
	}
	os.Remove(tmp)
	if err != nil {
		return ""
	}
	h.db.Exec(
		"INSERT OR REPLACE INTO slack_files(id,node_id,media_type,size,fetched_at) VALUES(?,?,?,?,?)",
		id,
		node,
		out.MediaType,
		len(out.Data),
		time.Now().Unix(),
	)
	return out.MediaType
}

func fileMissing(path string) bool {
	_, err := os.Stat(path)
	return err != nil
}

// pruneSlackFiles drops images older than slackFileTTL, then the oldest beyond slackFileBytes.
func (h *Hub) pruneSlackFiles() {
	dir := filepath.Join(h.Config.DataDir, "slack-files")
	rows, err := h.db.Query(
		`SELECT id FROM slack_files
		WHERE fetched_at < ? OR id IN
		(SELECT id
		FROM (SELECT id, SUM(size) OVER (ORDER BY fetched_at DESC) AS total FROM slack_files)
		WHERE total > ?)`,
		time.Now().Add(-slackFileTTL).Unix(),
		slackFileBytes,
	)
	if err != nil {
		return
	}
	ids := []string{}
	for rows.Next() {
		var id string
		if rows.Scan(&id) == nil {
			ids = append(ids, id)
		}
	}
	rows.Close()
	for _, id := range ids {
		os.Remove(filepath.Join(dir, id))
		h.db.Exec("DELETE FROM slack_files WHERE id=?", id)
	}
}

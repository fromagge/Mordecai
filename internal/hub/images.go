package hub

import (
	"bytes"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"log/slog"
	"mime"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"

	"github.com/example/switchboard/internal/proto"
)

func validateImages(images []proto.Image) error {
	if len(images) > 5 {
		return fmt.Errorf("at most 5 images allowed")
	}
	for _, img := range images {
		switch img.MediaType {
		case "image/png", "image/jpeg", "image/gif", "image/webp":
		default:
			return fmt.Errorf("unsupported image media_type")
		}
		if len(img.DataB64) > base64.StdEncoding.EncodedLen(5<<20) {
			return fmt.Errorf("image exceeds 5 MB")
		}
		b, err := base64.StdEncoding.DecodeString(img.DataB64)
		if err != nil || len(b) == 0 || len(b) > 5<<20 {
			return fmt.Errorf("invalid image data or image exceeds 5 MB")
		}
	}
	return nil
}

func (h *Hub) storeEventImages(raw json.RawMessage) (json.RawMessage, error) {
	var event map[string]json.RawMessage
	if err := json.Unmarshal(raw, &event); err != nil {
		return nil, err
	}
	if string(event["type"]) == `"switchboard_media"` {
		return h.storeEventMedia(event)
	}
	if string(event["type"]) != `"user"` {
		return raw, nil
	}
	var message map[string]json.RawMessage
	if json.Unmarshal(event["message"], &message) != nil {
		return raw, nil
	}
	var blocks []map[string]json.RawMessage
	if json.Unmarshal(message["content"], &blocks) != nil {
		return raw, nil
	}
	images := []proto.Image{}
	for _, block := range blocks {
		if string(block["type"]) != `"image"` {
			continue
		}
		var source struct {
			Type      string `json:"type"`
			MediaType string `json:"media_type"`
			Data      string `json:"data"`
		}
		if err := json.Unmarshal(block["source"], &source); err != nil {
			return nil, err
		}
		if source.Type == "base64" {
			images = append(images, proto.Image{MediaType: source.MediaType, DataB64: source.Data})
		}
	}
	if err := validateImages(images); err != nil {
		return nil, err
	}
	if len(images) == 0 {
		return raw, nil
	}
	index := 0
	for _, block := range blocks {
		var source struct {
			Type string `json:"type"`
		}
		json.Unmarshal(block["source"], &source)
		if string(block["type"]) != `"image"` || source.Type != "base64" {
			continue
		}
		img := images[index]
		index++
		b, _ := base64.StdEncoding.DecodeString(img.DataB64)
		id, err := h.storeImage(b, img.MediaType)
		if err != nil {
			return nil, err
		}
		block["source"] = proto.Raw(map[string]string{"type": "stored", "id": id})
	}
	message["content"] = proto.Raw(blocks)
	event["message"] = proto.Raw(message)
	return proto.Raw(event), nil
}

// Screenshots, videos, audio and files a chat shares (node share_media) are
// stored like pasted images, so the event log only keeps their ids. Small
// ones arrive inline as base64 (within a frame); bigger ones the node uploads
// first (POST /node/blob) and the event names the stored id.
const (
	sharedImageLimit = 5 << 20  // inline images
	sharedFileLimit  = 25 << 20 // inline anything else
)

func (h *Hub) storeEventMedia(event map[string]json.RawMessage) (json.RawMessage, error) {
	// A rejected event would be replayed by the node on every reconnect, so
	// bad media becomes a visible error line instead of an error here.
	rejected := func(why string) (json.RawMessage, error) {
		return proto.Raw(
			map[string]string{"type": "stderr", "text": "Shared media rejected: " + why},
		), nil
	}
	var media []map[string]json.RawMessage
	if err := json.Unmarshal(event["media"], &media); err != nil || len(media) > 5 {
		return rejected("malformed event")
	}
	for _, item := range media {
		var source struct {
			Type      string `json:"type"`
			MediaType string `json:"media_type"`
			Data      string `json:"data"`
			ID        string `json:"id"`
		}
		if json.Unmarshal(item["source"], &source) != nil {
			return rejected("malformed source")
		}
		var kind string
		json.Unmarshal(item["type"], &kind)
		if source.Type == "stored" {
			mediaType, _, err := h.blobInfo(source.ID)
			if err != nil {
				return rejected("the uploaded file is missing on the hub")
			}
			if kind == "view" && !isHTML(mediaType) {
				return rejected("a view must be text/html")
			}
			item["source"] = proto.Raw(
				map[string]string{"type": "stored", "id": source.ID, "media_type": mediaType},
			)
			continue
		}
		if source.Type != "base64" {
			continue
		}
		limit := sharedFileLimit
		switch kind {
		case "image":
			switch source.MediaType {
			case "image/png", "image/jpeg", "image/gif", "image/webp":
				limit = sharedImageLimit
			default:
				return rejected("unsupported type " + source.MediaType)
			}
		case "video", "audio":
			if !strings.HasPrefix(source.MediaType, kind+"/") {
				return rejected("unsupported type " + source.MediaType)
			}
		case "view":
			if !isHTML(source.MediaType) {
				return rejected("a view must be text/html")
			}
		case "file":
			// Any type: files are only ever served as downloads, never rendered.
		default:
			return rejected("unsupported kind " + kind)
		}
		if len(source.MediaType) >= 200 {
			return rejected("unsupported type")
		}
		b, err := base64.StdEncoding.DecodeString(source.Data)
		if err != nil || len(b) == 0 || len(b) > limit {
			return rejected("invalid data or file too large")
		}
		if h.lowDisk() {
			return rejected("the hub is low on disk space")
		}
		id, err := h.storeImage(b, source.MediaType)
		if err != nil {
			return nil, err
		}
		item["source"] = proto.Raw(
			map[string]string{"type": "stored", "id": id, "media_type": source.MediaType},
		)
	}
	event["media"] = proto.Raw(media)
	return proto.Raw(event), nil
}

// sessionMedia lists every screenshot and video a chat shared, oldest first,
// for the chat's side panel (the transcript may not have them all loaded).
func (h *Hub) sessionMedia(id string) ([]map[string]any, error) {
	rows, err := h.db.Query(
		`SELECT seq,json
			FROM session_events
			WHERE session_id=? AND type='switchboard_media'
			ORDER BY seq`,
		id,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var seq int64
		var raw string
		if err = rows.Scan(&seq, &raw); err != nil {
			return nil, err
		}
		var event map[string]any
		json.Unmarshal([]byte(raw), &event)
		out = append(out, map[string]any{"seq": seq, "event": event})
	}
	return out, rows.Err()
}

func (h *Hub) storeImage(b []byte, mediaType string) (string, error) {
	id, _, err := h.storeBlob(bytes.NewReader(b), mediaType, noBlobLimit)
	return id, err
}

func (h *Hub) image(w http.ResponseWriter, r *http.Request, id string) {
	b, err := hex.DecodeString(id)
	if err != nil || len(b) != 32 || hex.EncodeToString(b) != id {
		http.NotFound(w, r)
		return
	}
	var mediaType string
	if h.db.QueryRow("SELECT media_type FROM images WHERE id=?", id).Scan(&mediaType) != nil {
		http.NotFound(w, r)
		return
	}
	// Only image/video types we render are served as themselves; any other
	// file a node shared is opaque bytes, so it can never act as a script or
	// page on this origin (whatever type the node claimed).
	if !inlineMedia[mediaType] {
		mediaType = "application/octet-stream"
	}
	w.Header().Set("Content-Type", mediaType)
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Cross-Origin-Resource-Policy", "same-origin")
	if name := r.URL.Query().Get("name"); name != "" || !inlineMedia[mediaType] {
		if name == "" {
			name = id
		}
		w.Header().
			Set(
				"Content-Disposition",
				mime.FormatMediaType("attachment", map[string]string{"filename": name}),
			)
		w.Header().Set("Content-Security-Policy", "sandbox")
	}
	http.ServeFile(w, r, filepath.Join(h.Config.DataDir, "images", id))
}

// isHTML reports whether a stored media type is HTML. Uploads keep their
// Content-Type, so a view's blob is often "text/html; charset=utf-8".
func isHTML(mediaType string) bool {
	base, _, _ := strings.Cut(mediaType, ";")
	return strings.EqualFold(strings.TrimSpace(base), "text/html")
}

// viewCSP replaces the app-wide policy on a live view. The sandbox directive
// gives the page an opaque origin, so it can never read hub cookies or call
// the hub API; it may only run its own inline scripts and load fonts/images.
const viewCSP = "sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox; " +
	"default-src 'none'; script-src 'unsafe-inline'; " +
	"style-src 'unsafe-inline' https://fonts.googleapis.com; " +
	"font-src https://fonts.gstatic.com data:; img-src data: https:; " +
	"connect-src 'none'; frame-ancestors 'self'"

// view serves an HTML blob a chat shared with share_media's view argument, for
// the chat's sandboxed iframe. Only blobs stored as text/html are served.
func (h *Hub) view(w http.ResponseWriter, r *http.Request, id string) {
	b, err := hex.DecodeString(id)
	if err != nil || len(b) != 32 || hex.EncodeToString(b) != id {
		http.NotFound(w, r)
		return
	}
	var mediaType string
	if h.db.QueryRow("SELECT media_type FROM images WHERE id=?", id).Scan(&mediaType) != nil ||
		!isHTML(mediaType) {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Content-Security-Policy", viewCSP)
	w.Header().Set("X-Frame-Options", "SAMEORIGIN")
	w.Header().Set("Referrer-Policy", "no-referrer")
	page, err := os.ReadFile(filepath.Join(h.Config.DataDir, "images", id))
	if err != nil {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Content-Length", strconv.Itoa(len(page)+len(viewHeightScript)))
	w.Write(injectViewHeight(page))
}

// viewHeightScript tells the chat how tall the page is, so the card can fit it.
const viewHeightScript = `<script>(function(){function s(){parent.postMessage(` +
	`{mordecaiViewHeight:document.documentElement.scrollHeight},"*")}` +
	`addEventListener("load",s);` +
	`if(window.ResizeObserver)new ResizeObserver(s).observe(document.documentElement);` +
	`})()</script>`

// injectViewHeight puts the height reporter just before </body>, or at the end.
func injectViewHeight(page []byte) []byte {
	at := bytes.LastIndex(bytes.ToLower(page), []byte("</body>"))
	if at < 0 {
		at = len(page)
	}
	out := make([]byte, 0, len(page)+len(viewHeightScript))
	out = append(out, page[:at]...)
	out = append(out, viewHeightScript...)
	return append(out, page[at:]...)
}

// tidyImages runs cleanupImages off the hub lock. Callers fire it in a goroutine after every
// delete; if a tidy is already running it skips, since that run covers the same images.
func (h *Hub) tidyImages() {
	defer recoverJob("tidyImages")
	if !h.imagesMu.TryLock() {
		return
	}
	defer h.imagesMu.Unlock()
	if err := h.cleanupImages(); err != nil {
		slog.Error("clean up images", "error", err)
	}
}

// imageScanBatch is how many session events one cleanup query reads. The hub has a single DB
// connection, so each batch must be short: a whole-table json_tree scan held it for over 30s
// and the lock watchdog restarted the hub.
const imageScanBatch = 500

func (h *Hub) cleanupImages() error {
	rows, err := h.db.Query(`SELECT id FROM images WHERE
 NOT EXISTS (SELECT 1 FROM projects WHERE logo=images.id)
 AND NOT EXISTS (SELECT 1 FROM work_ticket_inputs WHERE blob_id=images.id)
 AND NOT EXISTS (SELECT 1 FROM chat_pending WHERE audio_id=images.id)
 AND NOT EXISTS (SELECT 1 FROM session_archive a, json_each(a.images) j WHERE j.value=images.id)
 AND NOT EXISTS (SELECT 1 FROM settings WHERE key='profile.avatar' AND value=images.id)`)
	if err != nil {
		return err
	}
	unused := map[string]bool{}
	for rows.Next() {
		var id string
		if err = rows.Scan(&id); err != nil {
			break
		}
		if !recentUpload(id) { // just uploaded; the message naming it may not be stored yet
			unused[id] = true
		}
	}
	e := rows.Err()
	rows.Close()
	if err != nil {
		return err
	}
	if e != nil {
		return e
	}
	// Ids are 64-char hex hashes, so finding one anywhere in an event's JSON means it is in use.
	for last := int64(-1); len(unused) > 0; {
		n, err := h.scanEventBatch(&last, unused)
		if err != nil {
			return err
		}
		if n < imageScanBatch {
			break
		}
	}
	for id := range unused {
		path := filepath.Join(h.Config.DataDir, "images", id)
		if err = os.Remove(path); err != nil && !os.IsNotExist(err) {
			return err
		}
		if _, err = h.db.Exec("DELETE FROM images WHERE id=?", id); err != nil {
			return err
		}
	}
	return nil
}

// scanEventBatch reads the next batch of session events after rowid *last, drops every id in
// unused that appears in one, and returns how many rows it read.
func (h *Hub) scanEventBatch(last *int64, unused map[string]bool) (int, error) {
	rows, err := h.db.Query(
		"SELECT rowid,json FROM session_events WHERE rowid>? ORDER BY rowid LIMIT ?",
		*last,
		imageScanBatch,
	)
	if err != nil {
		return 0, err
	}
	defer rows.Close()
	n := 0
	for rows.Next() {
		var text string
		if err = rows.Scan(last, &text); err != nil {
			return n, err
		}
		n++
		for id := range unused {
			if strings.Contains(text, id) {
				delete(unused, id)
			}
		}
	}
	return n, rows.Err()
}

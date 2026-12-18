package hub

import (
	"bufio"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"syscall"
	"time"
)

// Files too big for a WebSocket frame (40 MB) travel as plain HTTP bodies,
// streamed straight into the image store: the browser uploads attachments
// with POST /api/uploads, a node uploads what share_media hands over with
// POST /node/blob and downloads attachments with GET /node/blob/<id>. Messages
// then carry only the stored id.
const (
	// maxTransferBytes caps one upload from a browser, and any file a chat
	// shares that is not video or audio.
	maxTransferBytes = 1 << 30
	// uploadGrace keeps a freshly uploaded file that nothing references yet
	// (the message naming it is still on its way) out of cleanupImages.
	uploadGrace = time.Hour
)

var uploads = struct {
	sync.Mutex
	at map[string]time.Time
}{at: map[string]time.Time{}}

func markUpload(id string) {
	uploads.Lock()
	defer uploads.Unlock()
	for k, t := range uploads.at {
		if time.Since(t) > uploadGrace {
			delete(uploads.at, k)
		}
	}
	uploads.at[id] = time.Now()
}

func recentUpload(id string) bool {
	uploads.Lock()
	defer uploads.Unlock()
	t, ok := uploads.at[id]
	return ok && time.Since(t) < uploadGrace
}

var errBlobTooLarge = errors.New("file too large")
var errBlobLowDisk = errors.New("the hub is low on disk space")

// noBlobLimit lets a node's video and audio through at any size; the hub's
// free-disk floor still applies.
const noBlobLimit = -1

// storeBlob streams r into the image store under its SHA-256 and returns the
// id and size. limit < 0 means no cap.
func (h *Hub) storeBlob(r io.Reader, mediaType string, limit int64) (string, int64, error) {
	dir := filepath.Join(h.Config.DataDir, "images")
	if err := os.MkdirAll(dir, 0700); err != nil {
		return "", 0, err
	}
	f, err := os.CreateTemp(dir, ".image-*")
	if err != nil {
		return "", 0, err
	}
	name := f.Name()
	defer os.Remove(name)
	if limit >= 0 {
		r = io.LimitReader(r, limit+1)
	}
	sum := sha256.New()
	n, err := io.Copy(io.MultiWriter(sum, &diskGuard{w: f, dir: dir}), r)
	closeErr := f.Close()
	if err == nil {
		err = closeErr
	}
	if err == nil && limit >= 0 && n > limit {
		err = errBlobTooLarge
	}
	if err != nil {
		return "", n, err
	}
	id := hex.EncodeToString(sum.Sum(nil))
	if err = os.Rename(name, filepath.Join(dir, id)); err != nil {
		return "", n, err
	}
	if _, err = h.db.Exec(
		"INSERT OR IGNORE INTO images(id,media_type) VALUES(?,?)", id, mediaType,
	); err != nil {
		return "", n, err
	}
	return id, n, nil
}

// diskGuard stops a long upload before it eats the hub's free-disk floor.
type diskGuard struct {
	w       io.Writer
	dir     string
	written int64
}

func (g *diskGuard) Write(p []byte) (int, error) {
	g.written += int64(len(p))
	if g.written >= 64<<20 {
		g.written = 0
		var st syscall.Statfs_t
		if syscall.Statfs(g.dir, &st) == nil && st.Bavail*uint64(st.Bsize) < minFreeDisk {
			return 0, errBlobLowDisk
		}
	}
	return g.w.Write(p)
}

// blobInfo reports a stored file's media type and size.
func (h *Hub) blobInfo(id string) (mediaType string, size int64, err error) {
	if !validBlobID(id) {
		return "", 0, fmt.Errorf("invalid file id")
	}
	if err = h.db.QueryRow(
		"SELECT media_type FROM images WHERE id=?", id,
	).Scan(&mediaType); err != nil {
		return "", 0, fmt.Errorf("uploaded file not found; attach it again")
	}
	info, err := os.Stat(filepath.Join(h.Config.DataDir, "images", id))
	if err != nil {
		return "", 0, fmt.Errorf("uploaded file not found; attach it again")
	}
	return mediaType, info.Size(), nil
}

func validBlobID(id string) bool {
	b, err := hex.DecodeString(id)
	return err == nil && len(b) == 32 && hex.EncodeToString(b) == id
}

func blobFailure(w http.ResponseWriter, err error, limit string) {
	var tooBig *http.MaxBytesError
	switch {
	case errors.Is(err, errBlobTooLarge), errors.As(err, &tooBig):
		fail(w, 413, fmt.Errorf("file is larger than %s", limit))
	case errors.Is(err, errBlobLowDisk):
		fail(w, 507, err)
	default:
		fail(w, 500, err)
	}
}

// upload stores one attachment the browser sends as the raw request body
// (POST /api/uploads?name=…); the message then names it by id.
func (h *Hub) upload(w http.ResponseWriter, r *http.Request) {
	if h.lowDisk() {
		fail(w, 507, errBlobLowDisk)
		return
	}
	if r.ContentLength > maxTransferBytes {
		fail(w, 413, fmt.Errorf("file is larger than 1 GB"))
		return
	}
	body := bufio.NewReaderSize(r.Body, 4096)
	head, _ := body.Peek(512)
	if len(head) == 0 {
		fail(w, 400, fmt.Errorf("empty file"))
		return
	}
	mediaType := fileMediaType(r.URL.Query().Get("name"), r.Header.Get("Content-Type"), head)
	id, size, err := h.storeBlob(body, mediaType, maxTransferBytes)
	if err != nil {
		blobFailure(w, err, "1 GB")
		return
	}
	markUpload(id)
	respond(w, 200, map[string]any{"id": id, "size": size, "media_type": mediaType})
}

// requestNode returns the node a request's bearer token belongs to, or "".
func (h *Hub) requestNode(r *http.Request) string {
	auth := r.Header.Get("Authorization")
	if !strings.HasPrefix(auth, "Bearer ") {
		return ""
	}
	token := strings.TrimPrefix(auth, "Bearer ")
	id := ""
	for _, n := range h.Config.Nodes {
		if subtle.ConstantTimeCompare([]byte(token), []byte(n.Token)) == 1 {
			id = n.ID
		}
	}
	return id
}

// nodeBlob lets a node upload a file a chat shares (POST /node/blob?media_type=…)
// and download a file attached to a message (GET /node/blob/<id>).
func (h *Hub) nodeBlob(w http.ResponseWriter, r *http.Request) {
	if h.requestNode(r) == "" {
		fail(w, 401, fmt.Errorf("invalid node token"))
		return
	}
	switch id := strings.TrimPrefix(strings.TrimPrefix(r.URL.Path, "/node/blob"), "/"); {
	case r.Method == "GET" && id != "":
		if !validBlobID(id) {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Content-Type", "application/octet-stream")
		http.ServeFile(w, r, filepath.Join(h.Config.DataDir, "images", id))
	case r.Method == "POST" && id == "":
		mediaType := r.URL.Query().Get("media_type")
		if mediaType == "" || len(mediaType) > 200 || !strings.Contains(mediaType, "/") {
			fail(w, 400, fmt.Errorf("media_type required"))
			return
		}
		if h.lowDisk() {
			fail(w, 507, errBlobLowDisk)
			return
		}
		limit := int64(maxTransferBytes)
		if unlimitedMedia(mediaType) {
			limit = noBlobLimit
		} else if r.ContentLength > limit {
			fail(w, 413, fmt.Errorf("file is larger than 1 GB"))
			return
		}
		id, size, err := h.storeBlob(r.Body, mediaType, limit)
		if err != nil {
			blobFailure(w, err, "1 GB")
			return
		}
		if size == 0 {
			fail(w, 400, fmt.Errorf("empty file"))
			return
		}
		markUpload(id)
		respond(w, 200, map[string]any{"id": id, "size": size})
	default:
		http.Error(w, "method not allowed", 405)
	}
}

// unlimitedMedia: video and audio a chat shares have no size cap.
func unlimitedMedia(mediaType string) bool {
	return strings.HasPrefix(mediaType, "video/") || strings.HasPrefix(mediaType, "audio/")
}

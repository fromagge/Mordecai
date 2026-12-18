package node

import (
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"mime"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"

	"github.com/example/switchboard/internal/proto"
)

// share_media lets a chat post a screenshot, screen recording, audio clip or
// any other file it made (CSV, PDF, spreadsheet, log, archive…) into its own
// transcript. The MCP server resolves the path against the agent's working
// directory; the node reads the file (too big for the bridge socket) and
// emits it as a switchboard_media event, which the hub stores like pasted
// images. Small files ride the event as base64; bigger ones are streamed to
// the hub first (POST /node/blob) and the event carries the stored id.
const (
	inlineShareMax = 4 << 20 // above this, upload instead of base64
	maxSharedFile  = 1 << 30 // images and other files; video and audio have no cap
)

var viewSlug = regexp.MustCompile(`^[a-z0-9-]{1,40}$`)

func shareMediaTool() any {
	return map[string]any{
		"name": "share_media",
		"description": "Show the user a screenshot, video or any file in this chat. " +
			"Use it on your own whenever a picture helps: the UI you changed, " +
			"a bug you reproduced, a test run. " +
			"Make the file first (macOS `screencapture -x /tmp/shot.png`, " +
			"a Playwright/browser screenshot or video, " +
			"`screencapture -v` or ffmpeg for recordings), then pass its path. " +
			"Also use it to hand over files you produced: " +
			"CSV or Excel exports, PDFs, reports, logs, archives; they appear as downloads. " +
			"Video and audio of any format and size " +
			"(MP4, WebM, MOV, MKV, MP3, WAV, M4A, OGG, FLAC…); " +
			"images and any other file up to 1 GB.",
		"inputSchema": map[string]any{
			"type": "object",
			"properties": map[string]any{
				"path": map[string]any{
					"type":        "string",
					"description": "The file; absolute, or relative to your working directory.",
				},
				"caption": map[string]any{
					"type":        "string",
					"description": "One line on what it shows.",
				},
				"view": map[string]any{
					"type": "string",
					"description": "Show an .html file as a live view inside the chat instead of a " +
						"download. Give it a short id; share the same id again after each edit " +
						"and the chat updates that view in place.",
				},
			},
			"required":             []string{"path"},
			"additionalProperties": false,
		},
	}
}

// absPathArgs makes a tool's path / paths arguments absolute in the MCP
// server (or tool command), which runs in the agent's working directory; the
// node process does not.
func absPathArgs(raw json.RawMessage) json.RawMessage {
	var a map[string]any
	if json.Unmarshal(raw, &a) != nil {
		return raw
	}
	abs := func(p string) string {
		if strings.HasPrefix(p, "~/") {
			if home, err := os.UserHomeDir(); err == nil {
				p = filepath.Join(home, p[2:])
			}
		}
		if v, err := filepath.Abs(p); err == nil {
			return v
		}
		return p
	}
	if p, ok := a["path"].(string); ok && p != "" {
		a["path"] = abs(p)
	}
	if list, ok := a["paths"].([]any); ok {
		for i, p := range list {
			if s, ok := p.(string); ok && s != "" {
				list[i] = abs(s)
			}
		}
	}
	return proto.Raw(a)
}

// takesPaths names the tools whose path arguments absPathArgs resolves.
func takesPaths(name string) bool { return name == "share_media" || name == "slack_upload_files" }

func (n *Node) shareMedia(session string, raw json.RawMessage) (any, error) {
	var a struct {
		Path    string `json:"path"`
		Caption string `json:"caption"`
		View    string `json:"view"`
	}
	if json.Unmarshal(raw, &a) != nil || !filepath.IsAbs(a.Path) {
		return nil, fmt.Errorf("path must be an absolute file path")
	}
	event, err := mediaEvent(a.Path, a.Caption, a.View, n.uploadBlob)
	if err != nil {
		return nil, err
	}
	n.emit(proto.Message{Type: "session.event", SessionID: session, Event: event})
	return "Shared " + filepath.Base(a.Path) + " in the chat.", nil
}

// blobUploader streams size bytes of a file to the hub and returns its id.
type blobUploader func(r io.Reader, size int64, mediaType string) (string, error)

func mediaEvent(path, caption, view string, upload blobUploader) (json.RawMessage, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil {
		return nil, err
	}
	if !info.Mode().IsRegular() {
		return nil, fmt.Errorf("%s is not a file", path)
	}
	size := info.Size()
	if size == 0 {
		return nil, fmt.Errorf("%s is empty", path)
	}
	head := make([]byte, 512)
	k, err := io.ReadFull(f, head)
	if err != nil && err != io.ErrUnexpectedEOF {
		return nil, err
	}
	mediaType, kind := mediaKind(path, head[:k])
	if view != "" {
		if !viewSlug.MatchString(view) {
			return nil, fmt.Errorf("view must be a short id of a-z, 0-9 and dashes (up to 40)")
		}
		if ext := strings.ToLower(filepath.Ext(path)); ext != ".html" && ext != ".htm" {
			return nil, fmt.Errorf("a view must be an .html or .htm file")
		}
		mediaType, kind = "text/html", "view"
	}
	if !unlimitedMedia(mediaType) && size > maxSharedFile {
		return nil, fmt.Errorf(
			"file is over 1 GB; compress or split it (zip, gzip), or share a smaller extract",
		)
	}
	if _, err = f.Seek(0, io.SeekStart); err != nil {
		return nil, err
	}
	var source map[string]string
	if size <= inlineShareMax || upload == nil {
		if size > inlineShareMax {
			return nil, fmt.Errorf("file is too large to share without a hub connection")
		}
		b, err := io.ReadAll(io.LimitReader(f, inlineShareMax+1))
		if err != nil {
			return nil, err
		}
		source = map[string]string{
			"type":       "base64",
			"media_type": mediaType,
			"data":       base64.StdEncoding.EncodeToString(b),
		}
	} else {
		id, err := upload(io.LimitReader(f, size), size, mediaType)
		if err != nil {
			return nil, fmt.Errorf("could not upload %s to the hub: %w", filepath.Base(path), err)
		}
		source = map[string]string{"type": "stored", "media_type": mediaType, "id": id}
	}
	item := map[string]any{"type": kind, "source": source}
	if kind != "image" {
		item["name"], item["size"] = filepath.Base(path), size
	}
	if view != "" {
		item["view"] = view
	}
	return proto.Raw(map[string]any{
		"type":    "switchboard_media",
		"caption": strings.TrimSpace(caption),
		"name":    filepath.Base(path),
		"media":   []any{item},
	}), nil
}

// unlimitedMedia: video and audio a chat shares have no size cap.
func unlimitedMedia(mediaType string) bool {
	return strings.HasPrefix(mediaType, "video/") || strings.HasPrefix(mediaType, "audio/")
}

// Video and audio types by extension (the system MIME table often lacks
// them); the browser plays the playable ones, the rest are downloads.
var avTypes = map[string]string{
	".mp4": "video/mp4", ".m4v": "video/mp4", ".mov": "video/quicktime",
	".webm": "video/webm", ".ogv": "video/ogg",
	".mkv": "video/x-matroska", ".mka": "audio/x-matroska", ".avi": "video/x-msvideo",
	".wmv": "video/x-ms-wmv", ".flv": "video/x-flv",
	".mpg": "video/mpeg", ".mpeg": "video/mpeg", ".ts": "video/mp2t", ".m2ts": "video/mp2t",
	".3gp": "video/3gpp", ".3g2": "video/3gpp2",
	".mp3": "audio/mpeg", ".m4a": "audio/mp4", ".m4b": "audio/mp4", ".aac": "audio/aac",
	".wav": "audio/wav",
	".ogg": "audio/ogg", ".oga": "audio/ogg", ".opus": "audio/ogg", ".flac": "audio/flac",
	".weba": "audio/webm",
	".aif":  "audio/aiff", ".aiff": "audio/aiff", ".wma": "audio/x-ms-wma", ".amr": "audio/amr",
	".mid": "audio/midi", ".midi": "audio/midi",
}

// playable are the video and audio types the hub serves inline (and browsers play).
var playable = map[string]bool{
	"video/mp4": true, "video/webm": true, "video/quicktime": true, "video/ogg": true,
	"audio/mpeg": true, "audio/mp4": true, "audio/aac": true, "audio/ogg": true,
	"audio/wav": true, "audio/webm": true, "audio/flac": true,
}

// mediaKind trusts the file's bytes over its name, except for QuickTime,
// which content sniffing does not recognise.
func mediaKind(path string, b []byte) (mediaType, kind string) {
	ext := strings.ToLower(filepath.Ext(path))
	av := func(t string) (string, string) {
		if !playable[t] {
			return t, "file"
		}
		return t, strings.SplitN(t, "/", 2)[0]
	}
	switch sniffed := http.DetectContentType(b); sniffed {
	case "image/png", "image/jpeg", "image/gif", "image/webp":
		return sniffed, "image"
	case "video/mp4":
		return sniffed, "video"
	case "video/webm": // any Matroska file sniffs as WebM
		if ext == ".mkv" || ext == ".mka" {
			return av(avTypes[ext])
		}
		if strings.HasPrefix(avTypes[ext], "audio/") {
			return "audio/webm", "audio"
		}
		return sniffed, "video"
	case "audio/mpeg":
		return sniffed, "audio"
	case "audio/wave":
		return "audio/wav", "audio"
	case "application/ogg":
		if t := avTypes[ext]; t == "video/ogg" {
			return t, "video"
		}
		return "audio/ogg", "audio"
	case "audio/aiff", "audio/midi", "audio/basic", "video/avi":
		return av(sniffed)
	}
	if len(b) >= 12 && string(b[4:8]) == "ftyp" {
		switch brand := string(b[8:12]); {
		case brand[:2] == "qt" || ext == ".mov":
			return "video/quicktime", "video"
		case brand == "M4A " || brand == "M4B " || strings.HasPrefix(avTypes[ext], "audio/"):
			return "audio/mp4", "audio"
		}
		return "video/mp4", "video"
	}
	if t, ok := avTypes[ext]; ok {
		return av(t)
	}
	// 3D models are files on the wire; the chat UI shows them in a viewer by extension.
	if ext == ".stl" {
		return "model/stl", "file"
	}
	// Anything else is handed over as a download, typed by its extension when
	// the bytes alone don't say (CSV, JSON and plain text all sniff as text).
	if t := mime.TypeByExtension(ext); t != "" {
		if base, _, err := mime.ParseMediaType(t); err == nil &&
			(strings.HasPrefix(base, "video/") || strings.HasPrefix(base, "audio/")) {
			return av(base)
		}
		return t, "file"
	}
	return sniffedType(b), "file"
}

func sniffedType(b []byte) string {
	if t := http.DetectContentType(b); t != "" {
		return t
	}
	return "application/octet-stream"
}

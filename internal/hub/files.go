package hub

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"mime"
	"net/http"
	"path/filepath"
	"strings"

	"github.com/example/switchboard/internal/proto"
)

// Files attached to a chat message (any type: PDF, Excel, CSV, video…). The
// browser uploads each one first (POST /api/uploads) and the message names it
// by id; the chat's node downloads it (GET /node/blob/<id>), saves it to disk
// and posts a switchboard_files event, and the message the agent receives
// ends with attachedFilesNote listing where they are. Files sent inline as
// base64 still work but must fit the 40 MB frame.
const (
	maxAttachedFiles  = 10
	attachedFilesNote = "Attached files (saved on this machine; open them with your tools):"
)

// maxAttachedBytes caps one message's attachments; a var so tests can lower it.
var maxAttachedBytes int64 = maxTransferBytes

func (h *Hub) validateFiles(files []proto.File, images []proto.Image) error {
	if len(files) == 0 {
		return nil
	}
	if len(files) > maxAttachedFiles {
		return fmt.Errorf("at most %d files per message", maxAttachedFiles)
	}
	var total int64
	for _, img := range images {
		total += int64(base64.StdEncoding.DecodedLen(len(img.DataB64)))
	}
	for _, f := range files {
		if strings.TrimSpace(f.Name) == "" || len(f.Name) > 255 {
			return fmt.Errorf("every file needs a name (up to 255 bytes)")
		}
		if f.DataB64 == "" && f.ID != "" {
			_, size, err := h.blobInfo(f.ID)
			if err != nil {
				return fmt.Errorf("%s: %w", f.Name, err)
			}
			total += size
			continue
		}
		// Reject by encoded size first so an oversized file is never decoded.
		if total+int64(base64.StdEncoding.DecodedLen(len(f.DataB64))) > maxAttachedBytes+2 {
			return fmt.Errorf("attachments add up to more than 1 GB")
		}
		b, err := base64.StdEncoding.DecodeString(f.DataB64)
		if err != nil {
			return fmt.Errorf("%s: invalid file data", f.Name)
		}
		total += int64(len(b))
	}
	if total > maxAttachedBytes {
		return fmt.Errorf("attachments add up to more than 1 GB")
	}
	return nil
}

// withFiles stores files, has the chat's node save them for the agent and
// returns text with the note listing their paths.
func (h *Hub) withFiles(
	ctx context.Context,
	s Session,
	text string,
	files []proto.File,
) (string, error) {
	if len(files) == 0 {
		return text, nil
	}
	stored := make([]proto.File, 0, len(files))
	for _, f := range files {
		if f.DataB64 == "" && f.ID != "" {
			mediaType, size, err := h.blobInfo(f.ID)
			if err != nil {
				return text, err
			}
			// The node downloads it from the hub; nothing big rides the frame.
			stored = append(
				stored,
				proto.File{Name: f.Name, MediaType: mediaType, ID: f.ID, Size: size},
			)
			continue
		}
		b, err := base64.StdEncoding.DecodeString(f.DataB64)
		if err != nil {
			return text, err
		}
		mediaType := fileMediaType(f.Name, f.MediaType, b)
		id, err := h.storeImage(b, mediaType)
		if err != nil {
			return text, err
		}
		stored = append(
			stored,
			proto.File{
				Name:      f.Name,
				MediaType: mediaType,
				DataB64:   f.DataB64,
				ID:        id,
				Size:      int64(len(b)),
			},
		)
	}
	raw, err := h.call(
		ctx,
		s.NodeID,
		proto.Message{Type: "files.save", SessionID: s.ID, Files: stored},
	)
	if err != nil {
		return text, fmt.Errorf("could not save the attached files on the chat's machine: %w", err)
	}
	var saved struct {
		Paths []string `json:"paths"`
	}
	if err = json.Unmarshal(raw, &saved); err != nil || len(saved.Paths) != len(stored) {
		return text, fmt.Errorf("the chat's machine did not save the attached files")
	}
	var b strings.Builder
	b.WriteString(strings.TrimRight(text, "\n"))
	if text != "" {
		b.WriteString("\n\n")
	}
	b.WriteString(attachedFilesNote)
	for i, f := range stored {
		fmt.Fprintf(&b, "\n- %s (%s, %s)", saved.Paths[i], f.MediaType, byteSize(f.Size))
	}
	return b.String(), nil
}

// fileMediaType keeps a well-formed type the browser sent, otherwise guesses
// from the extension, then the bytes.
func fileMediaType(name, sent string, b []byte) string {
	if t, _, err := mime.ParseMediaType(sent); err == nil && strings.Contains(t, "/") {
		return t
	}
	if t := mime.TypeByExtension(strings.ToLower(filepath.Ext(name))); t != "" {
		if base, _, err := mime.ParseMediaType(t); err == nil {
			return base
		}
	}
	t, _, _ := mime.ParseMediaType(http.DetectContentType(b))
	return t
}

func byteSize(n int64) string {
	switch {
	case n >= 1<<30:
		return fmt.Sprintf("%.1f GB", float64(n)/(1<<30))
	case n >= 1<<20:
		return fmt.Sprintf("%.1f MB", float64(n)/(1<<20))
	case n >= 1<<10:
		return fmt.Sprintf("%.0f KB", float64(n)/(1<<10))
	}
	return fmt.Sprintf("%d bytes", n)
}

// inlineMedia are the stored types the hub lets the browser render; anything
// else (an uploaded HTML or SVG file, say) is only ever downloaded.
var inlineMedia = map[string]bool{
	"image/png": true, "image/jpeg": true, "image/gif": true, "image/webp": true,
	"video/mp4": true, "video/webm": true, "video/quicktime": true, "video/ogg": true,
	"audio/mpeg": true, "audio/mp4": true, "audio/aac": true, "audio/ogg": true, "audio/opus": true,
	"audio/wav": true, "audio/x-wav": true, "audio/wave": true, "audio/webm": true,
	"audio/flac": true, "audio/x-flac": true,
}

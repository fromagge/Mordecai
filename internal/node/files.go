package node

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/example/switchboard/internal/proto"
)

// Files the user attaches to a message (PDF, Excel, CSV, anything) are saved
// per chat under the data dir, which the agent is given with --add-dir so it
// can open them without asking. Chats untouched for attachmentsKeep are
// removed the next time files are saved.
const attachmentsKeep = 30 * 24 * time.Hour

func (n *Node) attachmentsRoot() string {
	dir := n.Config.DataDir
	if dir == "" {
		dir = "~/.local/share/switchboard"
	}
	return filepath.Join(Expand(dir), "attachments")
}

func (n *Node) attachmentsDir(session string) string {
	return filepath.Join(n.attachmentsRoot(), filepath.Base(session))
}

func (n *Node) saveFiles(ctx context.Context, m proto.Message) (any, error) {
	if m.SessionID == "" || strings.ContainsAny(m.SessionID, `/\.`) {
		return nil, fmt.Errorf("invalid session")
	}
	n.pruneAttachments()
	dir := n.attachmentsDir(m.SessionID)
	if err := os.MkdirAll(dir, 0700); err != nil {
		return nil, err
	}
	paths := make([]string, 0, len(m.Files))
	shown := make([]map[string]any, 0, len(m.Files))
	for _, f := range m.Files {
		var tmp string
		var err error
		if f.DataB64 == "" && f.ID != "" {
			// Uploaded to the hub on its own; fetch it rather than ride the frame.
			tmp, err = n.downloadBlob(ctx, f.ID, dir)
			if err != nil {
				return nil, fmt.Errorf("%s: %w", f.Name, err)
			}
		} else {
			b, e := base64.StdEncoding.DecodeString(f.DataB64)
			if e != nil {
				return nil, fmt.Errorf("%s: invalid file data", f.Name)
			}
			if tmp, err = writeTemp(dir, b); err != nil {
				return nil, err
			}
		}
		info, err := os.Stat(tmp)
		if err != nil {
			os.Remove(tmp)
			return nil, err
		}
		path, err := placeAttachment(dir, f.Name, tmp)
		if err != nil {
			return nil, err
		}
		paths = append(paths, path)
		shown = append(
			shown,
			map[string]any{
				"name":       filepath.Base(path),
				"id":         f.ID,
				"media_type": f.MediaType,
				"size":       info.Size(),
				"path":       path,
			},
		)
	}
	os.Chtimes(dir, time.Now(), time.Now())
	n.emit(
		proto.Message{
			Type:      "session.event",
			SessionID: m.SessionID,
			Event:     proto.Raw(map[string]any{"type": "switchboard_files", "files": shown}),
		},
	)
	return map[string]any{"paths": paths}, nil
}

func writeTemp(dir string, b []byte) (string, error) {
	f, err := os.CreateTemp(dir, ".download-*")
	if err != nil {
		return "", err
	}
	_, err = f.Write(b)
	if e := f.Close(); err == nil {
		err = e
	}
	if err != nil {
		os.Remove(f.Name())
		return "", err
	}
	return f.Name(), nil
}

// placeAttachment moves the temporary file tmp to name in dir. The same file
// sent again reuses its path; a different file with a taken name becomes
// "name (2).ext". tmp is gone afterwards either way.
func placeAttachment(dir, name, tmp string) (string, error) {
	defer os.Remove(tmp)
	name = safeFileName(name)
	ext := filepath.Ext(name)
	stem := strings.TrimSuffix(name, ext)
	for i := 1; ; i++ {
		candidate := name
		if i > 1 {
			candidate = fmt.Sprintf("%s (%d)%s", stem, i, ext)
		}
		path := filepath.Join(dir, candidate)
		same, err := sameContent(path, tmp)
		if err == nil {
			if same {
				return path, nil
			}
			continue
		}
		if !os.IsNotExist(err) {
			return "", err
		}
		// Link fails if the name was taken meanwhile, so nothing is overwritten.
		if err = os.Link(tmp, path); os.IsExist(err) {
			continue
		} else if err != nil {
			return "", err
		}
		return path, nil
	}
}

// sameContent compares two files by size, then SHA-256.
func sameContent(a, b string) (bool, error) {
	ia, err := os.Stat(a)
	if err != nil {
		return false, err
	}
	ib, err := os.Stat(b)
	if err != nil {
		return false, err
	}
	if !ia.Mode().IsRegular() || ia.Size() != ib.Size() {
		return false, nil
	}
	ha, err := fileHash(a)
	if err != nil {
		return false, err
	}
	hb, err := fileHash(b)
	return err == nil && bytes.Equal(ha, hb), err
}

func fileHash(path string) ([]byte, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	h := sha256.New()
	if _, err = io.Copy(h, f); err != nil {
		return nil, err
	}
	return h.Sum(nil), nil
}

func safeFileName(name string) string {
	name = strings.Map(func(r rune) rune {
		if r < 0x20 || r == 0x7f || strings.ContainsRune(`/\:`, r) {
			return '_'
		}
		return r
	}, filepath.Base(strings.ReplaceAll(name, `\`, "/")))
	name = strings.TrimLeft(strings.TrimSpace(name), ".")
	if name == "" {
		return "file"
	}
	return name
}

func (n *Node) pruneAttachments() {
	entries, _ := os.ReadDir(n.attachmentsRoot())
	for _, e := range entries {
		if info, err := e.Info(); err == nil && e.IsDir() &&
			time.Since(info.ModTime()) > attachmentsKeep {
			os.RemoveAll(filepath.Join(n.attachmentsRoot(), e.Name()))
		}
	}
}

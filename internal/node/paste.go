package node

import (
	"encoding/base64"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"time"
)

func pasteImage(raw json.RawMessage) (any, error) {
	var p struct {
		MediaType string `json:"media_type"`
		DataB64   string `json:"data_b64"`
	}
	if err := json.Unmarshal(raw, &p); err != nil {
		return nil, err
	}
	ext := map[string]string{
		"image/png":  ".png",
		"image/jpeg": ".jpg",
		"image/gif":  ".gif",
		"image/webp": ".webp",
	}[p.MediaType]
	if ext == "" {
		return nil, fmt.Errorf("unsupported image type %q", p.MediaType)
	}
	data, err := base64.StdEncoding.DecodeString(p.DataB64)
	if err != nil || len(data) == 0 || len(data) > 10<<20 {
		return nil, fmt.Errorf("image must be valid base64 up to 10 MiB")
	}
	dir := filepath.Join(os.TempDir(), "switchboard-paste")
	if err := os.MkdirAll(dir, 0700); err != nil {
		return nil, err
	}
	if entries, err := os.ReadDir(dir); err == nil {
		for _, e := range entries {
			if info, err := e.Info(); err == nil && time.Since(info.ModTime()) > 24*time.Hour {
				os.Remove(filepath.Join(dir, e.Name()))
			}
		}
	}
	f, err := os.CreateTemp(dir, "paste-*"+ext)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	if _, err := f.Write(data); err != nil {
		return nil, err
	}
	return map[string]string{"path": f.Name()}, nil
}

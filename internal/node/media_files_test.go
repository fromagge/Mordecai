package node

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

func TestShareMediaHandsOverAnyFile(t *testing.T) {
	dir := t.TempDir()
	for name, want := range map[string]string{
		"report.csv":  "text/csv",
		"summary.pdf": "application/pdf",
		"dump.bin":    "application/octet-stream",
	} {
		path := filepath.Join(dir, name)
		data := []byte("sku,qty\nA,1\n")
		if name == "summary.pdf" {
			data = []byte("%PDF-1.4\n1 0 obj<<>>endobj\n")
		}
		if name == "dump.bin" {
			data = []byte{0, 1, 2, 3, 0xff}
		}
		os.WriteFile(path, data, 0o600)
		raw, err := mediaEvent(path, "", "", nil)
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		var e struct {
			Media []struct {
				Type   string `json:"type"`
				Name   string `json:"name"`
				Size   int    `json:"size"`
				Source struct {
					MediaType string `json:"media_type"`
				} `json:"source"`
			} `json:"media"`
		}
		json.Unmarshal(raw, &e)
		m := e.Media[0]
		if m.Type != "file" || m.Name != name || m.Size != len(data) ||
			len(m.Source.MediaType) < len(want) ||
			m.Source.MediaType[:len(want)] != want {
			t.Fatalf("%s: %+v", name, m)
		}
	}
}

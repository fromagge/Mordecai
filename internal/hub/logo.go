package hub

import (
	"database/sql"
	"errors"
	"fmt"
	"io"
	"mime"
	"net/http"
)

const maxLogoBytes = 2 << 20

var logoTypes = map[string]bool{
	"image/png":  true,
	"image/jpeg": true,
	"image/gif":  true,
	"image/webp": true,
}

func (h *Hub) projectLogo(w http.ResponseWriter, r *http.Request, id string) {
	if _, err := h.project(id); err == sql.ErrNoRows {
		fail(w, 404, fmt.Errorf("project not found"))
		return
	} else if err != nil {
		fail(w, 500, err)
		return
	}
	if r.Method == "POST" {
		b, sniffed, ok := readImageUpload(w, r, "logo")
		if !ok {
			return
		}
		h.mu.Lock()
		logo, err := h.storeImage(b, sniffed)
		if err == nil {
			err = h.setLogo(id, logo)
		}
		h.mu.Unlock()
		if err != nil {
			fail(w, 500, err)
			return
		}
	} else if err := h.setLogo(id, ""); err != nil {
		fail(w, 500, err)
		return
	}
	p, err := h.project(id)
	if err == sql.ErrNoRows {
		fail(w, 404, fmt.Errorf("project not found"))
		return
	} else if err != nil {
		fail(w, 500, err)
		return
	}
	respond(w, 200, p)
}

func (h *Hub) setLogo(id, logo string) error {
	_, err := h.db.Exec("UPDATE projects SET logo=? WHERE id=?", logo, id)
	return err
}

func readImageUpload(w http.ResponseWriter, r *http.Request, what string) ([]byte, string, bool) {
	mediaType, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if !logoTypes[mediaType] {
		fail(w, 415, fmt.Errorf("%s must be image/png, image/jpeg, image/gif or image/webp", what))
		return nil, "", false
	}
	b, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxLogoBytes))
	var tooBig *http.MaxBytesError
	if errors.As(err, &tooBig) {
		fail(w, 413, fmt.Errorf("%s exceeds 2 MiB", what))
		return nil, "", false
	} else if err != nil {
		fail(w, 400, err)
		return nil, "", false
	}
	if len(b) == 0 {
		fail(w, 400, fmt.Errorf("empty %s", what))
		return nil, "", false
	}
	sniffed := http.DetectContentType(b)
	if !logoTypes[sniffed] {
		fail(w, 415, fmt.Errorf("%s content is not a supported raster image", what))
		return nil, "", false
	}
	return b, sniffed, true
}

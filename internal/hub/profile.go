package hub

import (
	"database/sql"
	"fmt"
	"net/http"
	"strings"
	"unicode/utf8"
)

func (h *Hub) setting(key string) string {
	var v string
	if err := h.db.QueryRow("SELECT value FROM settings WHERE key=?", key).Scan(&v); err != nil &&
		err != sql.ErrNoRows {
		return ""
	}
	return v
}

func (h *Hub) putSetting(key, value string) error {
	if value == "" {
		_, err := h.db.Exec("DELETE FROM settings WHERE key=?", key)
		return err
	}
	_, err := h.db.Exec(
		"INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
		key,
		value,
	)
	return err
}

func (h *Hub) patchMe(w http.ResponseWriter, r *http.Request) {
	var body struct {
		DisplayName *string `json:"display_name"`
	}
	if err := decode(w, r, &body); err != nil {
		fail(w, 400, err)
		return
	}
	if body.DisplayName != nil {
		name := strings.TrimSpace(*body.DisplayName)
		if utf8.RuneCountInString(name) > 80 {
			fail(w, 400, fmt.Errorf("display name is longer than 80 characters"))
			return
		}
		if err := h.putSetting("profile.name", name); err != nil {
			fail(w, 500, err)
			return
		}
	}
	h.me(w, r)
}

func (h *Hub) meAvatar(w http.ResponseWriter, r *http.Request) {
	if r.Method == "POST" {
		b, sniffed, ok := readImageUpload(w, r, "profile picture")
		if !ok {
			return
		}
		h.mu.Lock()
		id, err := h.storeImage(b, sniffed)
		if err == nil {
			err = h.putSetting("profile.avatar", id)
		}
		h.mu.Unlock()
		if err != nil {
			fail(w, 500, err)
			return
		}
	} else {
		h.mu.Lock()
		err := h.putSetting("profile.avatar", "")
		h.mu.Unlock()
		if err != nil {
			fail(w, 500, err)
			return
		}
		go h.tidyImages()
	}
	h.me(w, r)
}

package hub

import (
	"bytes"
	"encoding/base64"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestProfileNameAndAvatar(t *testing.T) {
	h, server, client := testHub(t)
	login(t, client, server.URL)
	var me identity
	request(
		t,
		client,
		"PATCH",
		server.URL+"/api/me",
		map[string]string{"display_name": "  Alex  "},
		200,
		&me,
	)
	if me.DisplayName != "Alex" {
		t.Fatalf("display name %q", me.DisplayName)
	}
	request(
		t,
		client,
		"PATCH",
		server.URL+"/api/me",
		map[string]string{"display_name": strings.Repeat("x", 81)},
		400,
		nil,
	)
	png, _ := base64.StdEncoding.DecodeString(
		"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5E" +
			"rkJggg==",
	)
	upload := func(body []byte, ctype string, want int) {
		req, _ := http.NewRequest("POST", server.URL+"/api/me/avatar", bytes.NewReader(body))
		req.Header.Set("Content-Type", ctype)
		req.Header.Set("Origin", server.URL)
		res, err := client.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		res.Body.Close()
		if res.StatusCode != want {
			t.Fatalf("upload status %d, want %d", res.StatusCode, want)
		}
	}
	upload([]byte("<svg/>"), "image/svg+xml", 415)
	upload(png, "image/png", 200)
	request(t, client, "GET", server.URL+"/api/me", nil, 200, &me)
	if me.Avatar == "" || me.DisplayName != "Alex" {
		t.Fatalf("me = %+v", me)
	}
	if err := h.cleanupImages(); err != nil {
		t.Fatal(err)
	}
	file := filepath.Join(h.Config.DataDir, "images", me.Avatar)
	if _, err := os.Stat(file); err != nil {
		t.Fatal("avatar removed by cleanup", err)
	}
	me = identity{}
	request(t, client, "DELETE", server.URL+"/api/me/avatar", nil, 200, &me)
	if me.Avatar != "" {
		t.Fatal("avatar not cleared")
	}
	eventually(t, func() bool { // images are tidied in the background, off the hub lock
		_, err := os.Stat(file)
		return os.IsNotExist(err)
	})
}

func TestMintSessionSignsInAndPasswordOffDropsPasswordSessions(t *testing.T) {
	h, server, client := testHub(t)
	login(t, client, server.URL)
	token, _, err := MintSession(h.Config, "ops", time.Hour)
	if err != nil {
		t.Fatal(err)
	}
	req, _ := http.NewRequest("GET", server.URL+"/api/me", nil)
	req.AddCookie(&http.Cookie{Name: "switchboard", Value: token})
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if res.StatusCode != 200 {
		t.Fatalf("minted session status %d", res.StatusCode)
	}
	off := false
	c := h.Config
	c.Auth.PasswordLogin = &off
	c.Auth.OIDC = &OIDCConfig{
		Issuer:           "https://auth.example/",
		ClientID:         "x",
		ClientSecretFile: "/nonexistent",
		RedirectURL:      "https://hub.example/api/auth/oidc/callback",
	}
	h.Close()
	h2, err := New(c, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer h2.Close()
	var methods []string
	rows, _ := h2.db.Query("SELECT method FROM ui_sessions")
	for rows.Next() {
		var m string
		rows.Scan(&m)
		methods = append(methods, m)
	}
	rows.Close()
	if len(methods) != 1 || methods[0] != "shell" {
		t.Fatalf("sessions after password off: %v", methods)
	}
}

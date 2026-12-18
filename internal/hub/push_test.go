package hub

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/ecdh"
	"crypto/hkdf"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

// decryptPush is the browser's side of RFC 8291.
func decryptPush(t *testing.T, body []byte, ua *ecdh.PrivateKey, secret []byte) []byte {
	salt, idlen := body[:16], int(body[20])
	asPub, ct := body[21:21+idlen], body[21+idlen:]
	as, err := ecdh.P256().NewPublicKey(asPub)
	if err != nil {
		t.Fatal(err)
	}
	shared, _ := ua.ECDH(as)
	prkKey, _ := hkdf.Extract(sha256.New, shared, secret)
	ikm, _ := hkdf.Expand(
		sha256.New,
		prkKey,
		"WebPush: info\x00"+string(ua.PublicKey().Bytes())+string(asPub),
		32,
	)
	prk, _ := hkdf.Extract(sha256.New, ikm, salt)
	cek, _ := hkdf.Expand(sha256.New, prk, "Content-Encoding: aes128gcm\x00", 16)
	nonce, _ := hkdf.Expand(sha256.New, prk, "Content-Encoding: nonce\x00", 12)
	block, _ := aes.NewCipher(cek)
	gcm, _ := cipher.NewGCM(block)
	plain, err := gcm.Open(nil, nonce, ct, nil)
	if err != nil {
		t.Fatal(err)
	}
	if plain[len(plain)-1] != 2 {
		t.Fatalf("missing last-record delimiter")
	}
	return plain[:len(plain)-1]
}

func TestPushSlackNoteWhenNoPageIsOnScreen(t *testing.T) {
	h, server, client := testHub(t)
	login(t, client, server.URL)
	h.pushAnyHost = true
	ua, _ := ecdh.P256().GenerateKey(rand.Reader)
	secret := make([]byte, 16)
	rand.Read(secret)
	got := make(chan pushMessage, 4)
	push := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		auth := r.Header.Get("Authorization")
		if r.Header.Get("Content-Encoding") != "aes128gcm" ||
			!strings.HasPrefix(auth, "vapid t=") ||
			!strings.Contains(auth, ", k=") {
			t.Errorf("headers %v", r.Header)
		}
		body, _ := io.ReadAll(r.Body)
		var m pushMessage
		json.Unmarshal(decryptPush(t, body, ua, secret), &m)
		got <- m
		w.WriteHeader(201)
	}))
	defer push.Close()

	var key map[string]any
	request(t, client, "GET", server.URL+"/api/push", nil, 200, &key)
	if k, _ := key["key"].(string); len(k) != 87 {
		t.Fatalf("public key %v", key)
	}
	b64 := base64.RawURLEncoding.EncodeToString
	request(
		t,
		client,
		"POST",
		server.URL+"/api/push/subscribe",
		map[string]any{
			"endpoint": "https://evil.example/x",
			"keys": map[string]string{
				"p256dh": b64(ua.PublicKey().Bytes()),
				"auth":   b64(secret),
			},
		},
		200,
		nil,
	)
	h.pushAnyHost = false
	request(
		t,
		client,
		"POST",
		server.URL+"/api/push/subscribe",
		map[string]any{
			"endpoint": "https://evil.example/y",
			"keys": map[string]string{
				"p256dh": b64(ua.PublicKey().Bytes()),
				"auth":   b64(secret),
			},
		},
		400,
		nil,
	)
	h.pushAnyHost = true
	metadataExec(t, h.db, "DELETE FROM push_subscriptions")
	request(
		t,
		client,
		"POST",
		server.URL+"/api/push/subscribe",
		map[string]any{
			"endpoint": push.URL + "/sub",
			"keys": map[string]string{
				"p256dh": b64(ua.PublicKey().Bytes()),
				"auth":   b64(secret),
			},
			"label": "Phone",
		},
		200,
		nil,
	)

	metadataExec(t, h.db, "INSERT INTO projects(id,name,node_id) VALUES('p1','Work','laptop')")
	h.addSlackNote(
		"laptop",
		map[string]any{
			"kind":         "dm",
			"channel":      "D1",
			"ts":           "1.5",
			"text":         "lunch?",
			"user_name":    "Dana",
			"channel_kind": "im",
		},
	)
	select {
	case m := <-got:
		if m.Title != "Dana" || m.Body != "lunch?" || m.URL != "/l/p1?open=D1&ts=1.5" ||
			m.Tag != "slack:laptop:D1:1.5" {
			t.Fatalf("push %+v", m)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("no push sent")
	}
	// Quiet hours and an open page on screen don't push.
	h.addSlackNote(
		"laptop",
		map[string]any{"kind": "dm", "channel": "D2", "ts": "2.5", "text": "hi", "quiet": true},
	)
	p := &peer{visible: true}
	h.mu.Lock()
	h.browsers[p] = true
	h.mu.Unlock()
	h.addSlackNote(
		"laptop",
		map[string]any{"kind": "dm", "channel": "D3", "ts": "3.5", "text": "hi"},
	)
	h.mu.Lock()
	delete(h.browsers, p)
	h.mu.Unlock()
	select {
	case m := <-got:
		t.Fatalf("unexpected push %+v", m)
	case <-time.After(300 * time.Millisecond):
	}

	push.Config.Handler = http.HandlerFunc(
		func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(410) },
	)
	var res map[string]any
	request(t, client, "POST", server.URL+"/api/push/test", nil, 200, &res)
	var n int
	h.db.QueryRow("SELECT COUNT(*) FROM push_subscriptions").Scan(&n)
	if n != 0 {
		t.Fatalf("gone subscription kept: %d %v", n, res)
	}
}

func TestSessionAlerts(t *testing.T) {
	for event, want := range map[string]string{
		`{"type":"permission_request","tool_name":"Bash"}`: "Permission requested: Bash",
		`{"type":"auth_required","agent":"codex"}`:         "Codex needs you to sign in again",
		`{"type":"stalled","waiting_on":["the model"]}`:    "Stuck on the model",
		`{"type":"stalled","resolved":true}`:               "",
		`{"type":"result"}`:                                "Finished its turn",
		`{"type":"assistant","message":{"content":[]}}`:    "",
	} {
		if got, _ := sessionAlert([]byte(event)); got != want {
			t.Errorf("%s: %q", event, got)
		}
	}
	if _, attention := sessionAlert([]byte(`{"type":"result"}`)); attention {
		t.Error("a finished turn doesn't need you")
	}
}

func TestPushAgentsSetting(t *testing.T) {
	h, server, client := testHub(t)
	login(t, client, server.URL)
	if h.pushAgents() != pushAgentsAll {
		t.Fatal("default should push every agent alert")
	}
	request(
		t,
		client,
		"POST",
		server.URL+"/api/push/settings",
		map[string]string{"agents": "attention"},
		200,
		nil,
	)
	request(
		t,
		client,
		"POST",
		server.URL+"/api/push/settings",
		map[string]string{"agents": "loud"},
		400,
		nil,
	)
	var info map[string]any
	request(t, client, "GET", server.URL+"/api/push", nil, 200, &info)
	if info["agents"] != "attention" {
		t.Fatalf("info %v", info)
	}
}

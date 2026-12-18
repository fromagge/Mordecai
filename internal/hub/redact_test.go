package hub

import (
	"encoding/json"
	"strings"
	"testing"
	"time"
)

func TestRedactSecrets(t *testing.T) {
	for in, want := range map[string]string{
		`{"text":"token xoxc-1234567890-abcdef and d=xoxd-AbC%2Fdef%2B123456%3D;"}`:       `{"text":"token [REDACTED] and d=[REDACTED];"}`,
		`{"text":"token\\nxoxc-1234567890-1234567890-abcdef"}`:                            `{"text":"token\\n[REDACTED]"}`,
		`{"text":"export GH=ghp_abcdefghijklmnop1234"}`:                                   `{"text":"export GH=[REDACTED]"}`,
		`{"text":"-----BEGIN RSA PRIVATE KEY-----\nMIIE\n-----END RSA PRIVATE KEY-----"}`: `{"text":"[REDACTED]"}`,
		`{"text":"curl -H 'Authorization: Bearer abcdefghijklmnopqrstu'"}`:                `{"text":"curl -H 'Authorization: [REDACTED]'"}`,
		`{"text":"max_tokens: 1024, the task-runner and a desk-sharing plan"}`:            `{"text":"max_tokens: 1024, the task-runner and a desk-sharing plan"}`,
	} {
		if got := string(redactSecrets(json.RawMessage(in))); got != want {
			t.Errorf("redact(%s)\n got %s\nwant %s", in, got, want)
		}
	}
}

func TestScrubStoredSecrets(t *testing.T) {
	h, _, _ := testHub(t)
	deadline := time.Now().Add(5 * time.Second)
	for {
		var done string
		if h.db.QueryRow("SELECT value FROM settings WHERE key='secrets_scrubbed_2'").
			Scan(&done) ==
			nil {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("startup scrub did not finish")
		}
		time.Sleep(time.Millisecond)
	}
	metadataExec(t, h.db, "DELETE FROM settings WHERE key='secrets_scrubbed_2'")
	metadataExec(t, h.db, "INSERT INTO projects(id,name,node_id) VALUES('p','P','laptop')")
	metadataExec(
		t,
		h.db,
		"INSERT INTO sessions(id,project_id,node_id,agent,cwd,title,status) "+
			"VALUES('s','p','laptop','claude','/r','Chat','idle')",
	)
	metadataExec(
		t,
		h.db,
		"INSERT INTO session_events(session_id,seq,json) VALUES('s',1,?)",
		`{"type":"user","text":"use xoxc-1111111111-2222222222-abcdef"}`,
	)
	metadataExec(
		t,
		h.db,
		"INSERT INTO session_events(session_id,seq,json) VALUES('s',2,?)",
		`{"type":"user","text":"nothing here"}`,
	)
	h.scrubStoredSecrets()
	var all string
	h.db.QueryRow("SELECT group_concat(json,'') FROM session_events").Scan(&all)
	if strings.Contains(all, "xoxc") || !strings.Contains(all, "[REDACTED]") ||
		!strings.Contains(all, "nothing here") {
		t.Fatalf("events after scrub: %s", all)
	}
}

// Megabytes of base64 nearly always contain a "secret" by chance; shared media must be
// stored before redaction runs, or the data is mangled and rejected.
func TestSharedMediaSurvivesRedaction(t *testing.T) {
	h, _, _ := testHub(t)
	// Valid base64 (32 chars per chunk) that contains an Atlassian-token look-alike, as real
	// video data does by chance.
	data := strings.Repeat("ATATTqwertyuiopasdfghjklzxcvbnm1", 1<<16)
	raw, _ := json.Marshal(map[string]any{
		"type": "switchboard_media",
		"media": []any{map[string]any{
			"type": "video",
			"source": map[string]string{
				"type":       "base64",
				"media_type": "video/mp4",
				"data":       data,
			},
		}},
	})
	// The old order (redact, then store) rejects it.
	if old, _ := h.storeEventImages(redactSecrets(raw)); !strings.Contains(
		string(old),
		"rejected",
	) {
		t.Log("redaction left this payload intact; the regression check is weaker this run")
	}
	stored, err := h.storeEventImages(raw)
	if err != nil {
		t.Fatal(err)
	}
	out := string(redactSecrets(stored))
	if strings.Contains(out, "rejected") || !strings.Contains(out, `"type":"stored"`) {
		t.Fatalf("media not stored: %.300s", out)
	}
}

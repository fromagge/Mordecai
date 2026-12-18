package hub

import (
	"bytes"
	"compress/gzip"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"regexp"
)

// Credentials turn up in chats: pasted, printed by a command, read from a file. Ones with a
// recognizable shape are replaced before an event is kept or sent to browsers, and
// scrubStoredSecrets goes once over what was stored before this existed.
//
// Only sk- needs a word boundary; the other prefixes are distinctive, and a boundary would miss
// them right after an escaped newline in stored JSON ("\\nxoxc-…").
var credentialPattern = regexp.MustCompile(
	`(?i)(?:\bsk-(?:ant-)?[a-z0-9_-]{16,}|gh[pousr]_[a-z0-9_]{16,}|github_pat_[a-z0-9_]{16,}` +
		`|AKIA[A-Z0-9]{16}|xox[a-z]-[a-z0-9%/+=._-]{10,}|ATATT[a-z0-9_=-]{20,}` +
		`|eyJ[a-z0-9_-]{8,}\.[a-z0-9_-]+\.[a-z0-9_-]+)`,
)

var chatSecretPatterns = []*regexp.Regexp{
	regexp.MustCompile(
		`(?s)-----BEGIN [A-Z ]*PRIVATE KEY-----.*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)`,
	),
	credentialPattern,
	regexp.MustCompile(`(?i)\bBearer\s+[a-z0-9._~+/-]{16,}=*`),
}

const redacted = "[REDACTED]"

// redactSecrets replaces credentials in a stored event; the result is still valid JSON, since
// the replacement has nothing that needs escaping.
func redactSecrets(raw json.RawMessage) json.RawMessage {
	out := []byte(raw)
	for _, re := range chatSecretPatterns {
		out = re.ReplaceAllLiteral(out, []byte(redacted))
	}
	if !json.Valid(out) {
		return raw
	}
	return out
}

// secretHint narrows the one-time scrub to rows that may hold a credential.
const secretHint = `(%[1]s LIKE '%%xox%%'
 OR %[1]s LIKE '%%sk-%%'
 OR %[1]s LIKE '%%gh_\_%%' ESCAPE '\'
 OR %[1]s LIKE '%%github_pat_%%'
 OR %[1]s LIKE '%%AKIA%%'
 OR %[1]s LIKE '%%ATATT%%'
 OR %[1]s LIKE '%%eyJ%%'
 OR %[1]s LIKE '%%PRIVATE KEY%%'
 OR %[1]s LIKE '%%Bearer %%')`

// scrubStoredSecrets redacts credentials already in chat history, analyses, archived chats and
// Slack notifications and cached node answers. It runs once per hub (again when the patterns grow).
func (h *Hub) scrubStoredSecrets() {
	var done string
	if h.db.QueryRow("SELECT value FROM settings WHERE key='secrets_scrubbed_2'").
		Scan(&done) ==
		nil {
		return
	}
	total := 0
	for _, t := range []struct{ table, key, col string }{
		{"session_events", "rowid", "json"},
		{"session_analysis", "session_id", "result"},
		{"slack_notes", "id", "note"},
		{"rpc_cache", "rowid", "result"},
	} {
		n, err := h.scrubColumn(t.table, t.key, t.col)
		if err != nil {
			slog.Error("scrub stored secrets", "table", t.table, "error", err)
			return
		}
		total += n
	}
	n, err := h.scrubArchive()
	if err != nil {
		slog.Error("scrub stored secrets", "table", "session_archive", "error", err)
		return
	}
	total += n
	h.db.Exec("INSERT OR REPLACE INTO settings(key,value) VALUES('secrets_scrubbed_2','1')")
	slog.Info("scrubbed stored secrets", "rows", total)
}

func (h *Hub) scrubColumn(table, key, col string) (int, error) {
	rows, err := h.db.Query(
		"SELECT " + key + "," + col + " FROM " + table + " WHERE " + fmt.Sprintf(secretHint, col),
	)
	if err != nil {
		return 0, err
	}
	type row struct {
		key any
		val string
	}
	changed := []row{}
	for rows.Next() {
		var r row
		if rows.Scan(&r.key, &r.val) != nil {
			continue
		}
		if clean := string(redactSecrets(json.RawMessage(r.val))); clean != r.val {
			changed = append(changed, row{r.key, clean})
		}
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return 0, err
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	for _, r := range changed {
		if _, err := h.db.Exec(
			"UPDATE "+table+" SET "+col+"=? WHERE "+key+"=?",
			r.val,
			r.key,
		); err != nil {
			return 0, err
		}
	}
	return len(changed), nil
}

// scrubArchive redacts deleted chats' events, which are kept gzipped.
func (h *Hub) scrubArchive() (int, error) {
	rows, err := h.db.Query(
		"SELECT session_id,events FROM session_archive WHERE events IS NOT NULL",
	)
	if err != nil {
		return 0, err
	}
	changed := map[string][]byte{}
	for rows.Next() {
		var id string
		var blob []byte
		if rows.Scan(&id, &blob) != nil {
			continue
		}
		zr, err := gzip.NewReader(bytes.NewReader(blob))
		if err != nil {
			continue
		}
		plain, err := io.ReadAll(zr)
		if err != nil {
			continue
		}
		clean := redactSecrets(plain)
		if bytes.Equal(clean, plain) {
			continue
		}
		var buf bytes.Buffer
		zw := gzip.NewWriter(&buf)
		zw.Write(clean)
		zw.Close()
		changed[id] = buf.Bytes()
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return 0, err
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	for id, blob := range changed {
		if _, err := h.db.Exec(
			"UPDATE session_archive SET events=? WHERE session_id=?",
			blob,
			id,
		); err != nil {
			return 0, err
		}
	}
	return len(changed), nil
}

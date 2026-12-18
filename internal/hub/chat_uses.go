package hub

import (
	"bytes"
	"compress/gzip"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"strings"
	"time"
)

const (
	useSkill   = "skill"
	useToolbox = "toolbox"
	useMCP     = "mcp"

	backfillChunk = 300
	backfillPause = 150 * time.Millisecond
)

type chatUse struct{ kind, name string }

// chatUsesIn lists the uses in one event. It mirrors the session_events_chat_uses trigger
// (068): assistant events only; Skill, mcp__ tools, and get_tool's toolbox name.
func chatUsesIn(raw string) []chatUse {
	if !strings.Contains(raw, `"tool_use"`) {
		return nil
	}
	var ev struct {
		Type    string `json:"type"`
		Message struct {
			Content json.RawMessage `json:"content"`
		} `json:"message"`
	}
	if json.Unmarshal([]byte(raw), &ev) != nil || ev.Type != "assistant" {
		return nil
	}
	var blocks []struct {
		Type  string `json:"type"`
		Name  string `json:"name"`
		Input struct {
			Skill any `json:"skill"`
			Name  any `json:"name"`
		} `json:"input"`
	}
	if json.Unmarshal(ev.Message.Content, &blocks) != nil {
		return nil
	}
	var out []chatUse
	for _, b := range blocks {
		if b.Type != "tool_use" {
			continue
		}
		if s, ok := b.Input.Skill.(string); ok && b.Name == "Skill" && s != "" {
			out = append(out, chatUse{useSkill, s[strings.LastIndex(s, ":")+1:]})
		}
		if strings.HasPrefix(b.Name, "mcp__") {
			out = append(out, chatUse{useMCP, b.Name})
		}
		if s, ok := b.Input.Name.(string); ok && b.Name == "mcp__switchboard__get_tool" && s != "" {
			out = append(out, chatUse{useToolbox, s})
		}
	}
	return out
}

type useKey struct{ session, kind, name string }
type useSpan struct {
	count       int
	first, last int64
}

func addUses(m map[useKey]*useSpan, session, raw string, at int64) {
	for _, u := range chatUsesIn(raw) {
		k := useKey{session, u.kind, u.name}
		s := m[k]
		if s == nil {
			s = &useSpan{first: at, last: at}
			m[k] = s
		}
		s.count++
		s.first, s.last = min(s.first, at), max(s.last, at)
	}
}

func writeUses(tx *sql.Tx, m map[useKey]*useSpan) error {
	for k, s := range m {
		if _, err := tx.Exec(
			`INSERT INTO chat_uses(session_id,kind,name,count,first_at,last_at)
			VALUES(?,?,?,?,?,?)
			ON CONFLICT(session_id,kind,name) DO UPDATE SET count=count+excluded.count,
			first_at=CASE WHEN first_at=0 THEN excluded.first_at
			 ELSE min(first_at,excluded.first_at) END,
			last_at=max(last_at,excluded.last_at)`,
			k.session, k.kind, k.name, s.count, s.first, s.last,
		); err != nil {
			return err
		}
	}
	return nil
}

// commitUses writes one batch and its progress in a short transaction under the hub lock.
func (h *Hub) commitUses(m map[useKey]*useSpan, progress string, args ...any) error {
	h.mu.Lock()
	defer h.mu.Unlock()
	tx, err := h.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err := writeUses(tx, m); err != nil {
		return err
	}
	if _, err := tx.Exec(progress, args...); err != nil {
		return err
	}
	return tx.Commit()
}

// backfillChatUses fills chat_uses from history that predates the trigger. It reads without the
// hub lock, writes one small transaction per chunk, and resumes from saved progress.
func (h *Hub) backfillChatUses(ctx context.Context) {
	var upto, done int64
	var before, after string
	var finished int
	if h.db.QueryRow(
		`SELECT events_upto,events_done,archive_before,archive_after,done
		FROM chat_uses_backfill WHERE id=1`,
	).Scan(&upto, &done, &before, &after, &finished) != nil || finished == 1 {
		return
	}
	pause := func() bool {
		select {
		case <-ctx.Done():
			return false
		case <-time.After(backfillPause):
			return true
		}
	}
	events, chats := 0, 0
	for done < upto {
		rows, err := h.db.QueryContext(ctx,
			`SELECT rowid,session_id,json,created_at FROM session_events
			WHERE rowid>? AND rowid<=? AND type='assistant' AND instr(json,'"tool_use"')>0
			ORDER BY rowid LIMIT ?`, done, upto, backfillChunk)
		if err != nil {
			slog.Error("chat uses backfill", "error", err)
			return
		}
		m := map[useKey]*useSpan{}
		last, n := done, 0
		for rows.Next() {
			var id, at int64
			var sid, raw string
			if rows.Scan(&id, &sid, &raw, &at) != nil {
				continue
			}
			addUses(m, sid, raw, at)
			last, n = id, n+1
		}
		rows.Close()
		if n < backfillChunk {
			last = upto
		}
		if err := h.commitUses(m, `UPDATE chat_uses_backfill SET events_done=? WHERE id=1`,
			last); err != nil {
			slog.Error("chat uses backfill", "error", err)
			return
		}
		done, events = last, events+n
		if !pause() {
			return
		}
	}
	for {
		var sid string
		var blob []byte
		var at string
		err := h.db.QueryRowContext(ctx,
			`SELECT session_id,events,deleted_at FROM session_archive
			WHERE deleted_at<? AND session_id>? ORDER BY session_id LIMIT 1`, before, after,
		).Scan(&sid, &blob, &at)
		if err == sql.ErrNoRows {
			break
		}
		if err != nil {
			slog.Error("chat uses backfill", "error", err)
			return
		}
		m := map[useKey]*useSpan{}
		stamp := time.Now().Unix()
		if t, e := time.Parse(time.RFC3339, at); e == nil {
			stamp = t.Unix()
		}
		var evs []json.RawMessage
		if zr, e := gzip.NewReader(bytes.NewReader(blob)); e == nil {
			json.NewDecoder(zr).Decode(&evs)
			zr.Close()
		}
		for _, ev := range evs {
			addUses(m, sid, string(ev), stamp)
		}
		if err := h.commitUses(m,
			`UPDATE chat_uses_backfill SET archive_after=? WHERE id=1`, sid); err != nil {
			slog.Error("chat uses backfill", "error", err)
			return
		}
		after, chats = sid, chats+1
		if !pause() {
			return
		}
	}
	h.mu.Lock()
	h.db.Exec(`UPDATE chat_uses_backfill SET done=1 WHERE id=1`)
	h.mu.Unlock()
	slog.Info("chat uses backfilled", "events", events, "archived_chats", chats)
}

type chatUseRow struct {
	ChatID    string `json:"chat_id"`
	Title     string `json:"title"`
	ProjectID string `json:"project_id"`
	Count     int    `json:"count"`
	FirstAt   string `json:"first_at"`
	LastAt    string `json:"last_at"`
	Deleted   bool   `json:"deleted"`
}

// chatUsesFor lists chats that used a skill or tool, newest first. Titles fall back from the
// live chat to the chat log to the archive, so deleted chats still read.
func (h *Hub) chatUsesFor(kind, name string, limit int) ([]chatUseRow, error) {
	rows, err := h.db.Query(
		`SELECT u.session_id,
		COALESCE(NULLIF(s.title,''),NULLIF(l.title,''),a.title,''),
		COALESCE(s.project_id,l.project_id,a.project_id,''),
		u.count,u.first_at,u.last_at,s.id IS NULL
		FROM chat_uses u
		LEFT JOIN sessions s ON s.id=u.session_id
		LEFT JOIN chat_log l ON l.session_id=u.session_id
		LEFT JOIN session_archive a ON a.session_id=u.session_id
		WHERE u.kind=? AND u.name=? ORDER BY u.last_at DESC LIMIT ?`, kind, name, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []chatUseRow{}
	for rows.Next() {
		var r chatUseRow
		var first, last int64
		if err := rows.Scan(&r.ChatID, &r.Title, &r.ProjectID, &r.Count, &first, &last,
			&r.Deleted); err != nil {
			return nil, err
		}
		r.FirstAt = time.Unix(first, 0).UTC().Format(time.RFC3339)
		r.LastAt = time.Unix(last, 0).UTC().Format(time.RFC3339)
		out = append(out, r)
	}
	return out, rows.Err()
}

func (h *Hub) skillUsesAPI(w http.ResponseWriter, r *http.Request) {
	name := r.URL.Query().Get("name")
	if name == "" {
		fail(w, 400, errors.New("name required"))
		return
	}
	out, err := h.chatUsesFor(useSkill, name[strings.LastIndex(name, ":")+1:], 200)
	if err != nil {
		fail(w, 500, err)
		return
	}
	respond(w, 200, out)
}

package hub

import (
	"bytes"
	"compress/gzip"
	"database/sql"
	"encoding/json"
)

func archiveSession(tx *sql.Tx, s Session) error {
	analysis := "{}"
	if err := tx.QueryRow(
		"SELECT result FROM session_analysis WHERE session_id=? AND result<>'{}'",
		s.ID,
	).Scan(&analysis); err != nil &&
		err != sql.ErrNoRows {
		return err
	}
	images := "[]"
	if err := tx.QueryRow(`SELECT COALESCE(json_group_array(DISTINCT j.value),'[]')
 FROM session_events e, json_tree(e.json) j
 WHERE e.session_id=? AND j.key='id' AND j.value IN (SELECT id FROM images)`,
		s.ID,
	).Scan(&images); err != nil {
		return err
	}
	rows, err := tx.Query("SELECT json FROM session_events WHERE session_id=? ORDER BY seq", s.ID)
	if err != nil {
		return err
	}
	var buf bytes.Buffer
	zw := gzip.NewWriter(&buf)
	zw.Write([]byte("["))
	n := 0
	for rows.Next() {
		var ev string
		if err = rows.Scan(&ev); err != nil {
			rows.Close()
			return err
		}
		if n > 0 {
			zw.Write([]byte(","))
		}
		zw.Write([]byte(ev))
		n++
	}
	rows.Close()
	if err = rows.Err(); err != nil {
		return err
	}
	zw.Write([]byte("]"))
	if err = zw.Close(); err != nil {
		return err
	}
	row, err := json.Marshal(s)
	if err != nil {
		return err
	}
	_, err = tx.Exec(
		`INSERT OR REPLACE INTO session_archive(
 session_id,project_id,workstream_id,title,cli_session_id,created_at,deleted_at,
 session,analysis,event_count,images,events)
 VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,
		s.ID,
		s.ProjectID,
		s.WorkstreamID,
		s.Title,
		s.CLISessionID,
		s.CreatedAt,
		now(),
		string(row),
		analysis,
		n,
		images,
		buf.Bytes(),
	)
	return err
}

func (h *Hub) archivedEvents(id string) ([]json.RawMessage, error) {
	var blob []byte
	if err := h.db.QueryRow(
		"SELECT events FROM session_archive WHERE session_id=?", id,
	).Scan(&blob); err != nil {
		return nil, err
	}
	zr, err := gzip.NewReader(bytes.NewReader(blob))
	if err != nil {
		return nil, err
	}
	defer zr.Close()
	var out []json.RawMessage
	return out, json.NewDecoder(zr).Decode(&out)
}

// forgetSession drops what a chat added beyond its own rows, for incinerated
// (test) chats: memories only it produced that nobody edited or pinned, its
// mention in other memories' sources, the notes it posted and its todos.
// Recorded spend (background_usage) stays: that money was spent.
func forgetSession(tx *sql.Tx, s Session) error {
	for _, q := range []string{
		`DELETE FROM memories WHERE project_id=?1 AND user_edited=0 AND pinned=0 AND source<>'user'
 AND (session_id=?2
   OR (json_array_length(source_session_ids)=1
       AND json_extract(source_session_ids,'$[0]')=?2))`,
		`UPDATE memories SET source_session_ids=(
   SELECT COALESCE(json_group_array(j.value),'[]')
   FROM json_each(memories.source_session_ids) j
   WHERE j.value<>?2)
 WHERE project_id=?1
 AND EXISTS(SELECT 1 FROM json_each(memories.source_session_ids) j WHERE j.value=?2)`,
		`DELETE FROM board_notes WHERE project_id=?1 AND author_session_id=?2`,
		`DELETE FROM todos WHERE project_id=?1 AND session_id=?2`,
	} {
		if _, err := tx.Exec(q, s.ProjectID, s.ID); err != nil {
			return err
		}
	}
	return nil
}

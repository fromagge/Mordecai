package hub

import (
	"database/sql"
	"encoding/json"

	"github.com/example/switchboard/internal/proto"
)

func mergeMemoryRows(tx *sql.Tx, source, target string) error {
	rows, err := tx.Query(
		"SELECT "+memoryCols+" FROM memories WHERE scope='workstream' AND workstream_id=?",
		source,
	)
	if err != nil {
		return err
	}
	memories := []Memory{}
	for rows.Next() {
		m, e := scanMemory(rows)
		if e != nil {
			rows.Close()
			return e
		}
		memories = append(memories, m)
	}
	err = rows.Err()
	rows.Close()
	if err != nil {
		return err
	}
	for _, m := range memories {
		var id, ids string
		var pinned, edited bool
		err = sql.ErrNoRows
		if m.SourcePath == "" {
			err = tx.QueryRow(
				`SELECT id,source_session_ids,pinned,user_edited FROM memories
				WHERE workstream_id=?
				AND scope='workstream'
				AND hash=?
				AND source_path=''`,
				target,
				m.Hash,
			).Scan(&id, &ids, &pinned, &edited)
		}
		if err == nil {
			var sources []string
			json.Unmarshal([]byte(ids), &sources)
			sources = unique(append(sources, m.SourceSessionIDs...))
			_, err = tx.Exec(
				"UPDATE memories SET source_session_ids=?,pinned=?,user_edited=?,updated_at=? WHERE id=?",
				string(proto.Raw(sources)),
				pinned || m.Pinned,
				edited || m.UserEdited,
				now(),
				id,
			)
			if err == nil {
				_, err = tx.Exec("DELETE FROM memories WHERE id=?", m.ID)
			}
		} else if err == sql.ErrNoRows {
			_, err = tx.Exec("UPDATE memories SET workstream_id=? WHERE id=?", target, m.ID)
		}
		if err != nil {
			return err
		}
	}
	_, err = tx.Exec(
		`UPDATE roles
		SET workstream_ids=(
		SELECT json_group_array(value) FROM json_each(roles.workstream_ids) WHERE value<>?)
		WHERE EXISTS(
		SELECT 1 FROM roles r,json_each(r.workstream_ids) j
		WHERE r.enabled=1 AND j.value=?)
		AND EXISTS(SELECT 1 FROM json_each(roles.workstream_ids) WHERE value=?)`,
		source,
		target,
		source,
	)
	if err != nil {
		return err
	}
	_, err = tx.Exec(
		`UPDATE roles
		SET workstream_ids=(
		SELECT json_group_array(value) FROM (
		SELECT DISTINCT CASE WHEN value=? THEN ? ELSE value END AS value
		FROM json_each(roles.workstream_ids)))
		WHERE EXISTS(SELECT 1 FROM json_each(roles.workstream_ids) WHERE value=?)`,
		source,
		target,
		source,
	)
	return err
}

package hub

import (
	"encoding/json"
	"path/filepath"

	"github.com/example/switchboard/internal/proto"
)

func (h *Hub) siblingPaths(project string, paths []string) ([]string, error) {
	rows, err := h.records(
		"SELECT match_paths FROM workstream_candidates WHERE project_id=?",
		project,
	)
	if err != nil {
		return nil, err
	}
	out := append([]string{}, paths...)
	p, err := h.project(project)
	if err != nil {
		return nil, err
	}
	for _, row := range rows {
		var repos []string
		json.Unmarshal([]byte(row["match_paths"].(string)), &repos)
		for _, repo := range repos {
			for _, path := range paths {
				if !filepath.IsAbs(path) {
					path = filepath.Join(p.DefaultCwd, path)
				}
				if candidateName(repo) == candidateName(path) {
					out = append(out, repo)
					break
				}
			}
		}
	}
	return unique(out), nil
}
func (h *Hub) backfillSiblingPaths(project string) error {
	ws, err := h.workstreams(project)
	if err != nil {
		return err
	}
	for _, w := range ws {
		paths, err := h.siblingPaths(project, w.MatchPaths)
		if err != nil {
			return err
		}
		if _, err = h.db.Exec(
			"UPDATE workstreams SET match_paths=? WHERE id=?",
			string(proto.Raw(paths)),
			w.ID,
		); err != nil {
			return err
		}
	}
	return nil
}
func (h *Hub) backfillAllSiblingPaths() error {
	rows, err := h.records("SELECT id FROM projects")
	if err != nil {
		return err
	}
	for _, row := range rows {
		if err = h.backfillSiblingPaths(row["id"].(string)); err != nil {
			return err
		}
	}
	return nil
}

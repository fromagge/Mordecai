package hub

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"path/filepath"
	"sort"
	"strings"

	"github.com/example/switchboard/internal/proto"
)

func rankedTickets(a Analysis) []string {
	keys := []string{}
	if a.PrimaryTicket != nil {
		keys = append(keys, *a.PrimaryTicket)
	}
	keys = unique(append(keys, a.Tickets...))
	if len(keys) > 8 {
		keys = keys[:8]
	}
	return keys
}

func normalizedWorkstream(s string) string {
	words := strings.Fields(strings.ReplaceAll(slug(s), "-", " "))
	out := []string{}
	for _, word := range words {
		switch word {
		case "the", "project", "app", "service", "svc", "ui":
			continue
		}
		out = append(out, word)
	}
	return strings.Join(out, " ")
}
func sameWorkstream(a, b string) bool {
	a, b = normalizedWorkstream(a), normalizedWorkstream(b)
	if a == "" || b == "" {
		return false
	}
	if strings.ReplaceAll(a, " ", "") == strings.ReplaceAll(b, " ", "") {
		return true
	}
	x, y := map[string]bool{}, map[string]bool{}
	for _, w := range strings.Fields(a) {
		x[w] = true
	}
	for _, w := range strings.Fields(b) {
		y[w] = true
	}
	shared := 0
	for w := range x {
		if y[w] {
			shared++
		}
	}
	return shared >= 2 && (shared == len(x) || shared == len(y))
}
func (h *Hub) matchingWorkstream(project, name string) (string, error) {
	ws, err := h.workstreams(project)
	if err != nil {
		return "", err
	}
	for _, w := range ws {
		for _, alias := range append([]string{w.Name, w.Slug}, w.Aliases...) {
			if sameWorkstream(name, alias) {
				return w.ID, nil
			}
		}
	}
	return "", nil
}

func candidateName(repo string) string {
	base := strings.ToLower(filepath.Base(repo))
	for prefix, name := range map[string]string{
		"newstore":           "NewStore",
		"aptos":              "Aptos",
		"endless-aisle":      "Endless Aisle",
		"labor-optimization": "Labor Optimization",
	} {
		if base == prefix || strings.HasPrefix(base, prefix+"-") {
			return name
		}
	}
	name, _ := repoName(repo, []string{filepath.Dir(repo)})
	return name
}
func (h *Hub) saveCandidates(project string, repos, roots []string) error {
	groups := map[string][]string{}
	for _, repo := range repos {
		for _, root := range roots {
			if pathUnder(repo, root) {
				name := candidateName(repo)
				if name != "" {
					groups[name] = append(groups[name], repo)
				}
				break
			}
		}
	}
	tx, err := h.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err = tx.Exec("DELETE FROM workstream_candidates WHERE project_id=?", project); err != nil {
		return err
	}
	for name, paths := range groups {
		sort.Strings(paths)
		if _, err = tx.Exec(
			`INSERT INTO workstream_candidates(project_id,name,match_paths)
			VALUES(?,?,?)`,
			project,
			name,
			string(proto.Raw(unique(paths))),
		); err != nil {
			return err
		}
	}
	if err = tx.Commit(); err != nil {
		return err
	}
	return h.backfillSiblingPaths(project)
}
func (h *Hub) ensureCandidateWorkstream(project, name string) (string, error) {
	id, err := h.matchingWorkstream(project, name)
	if err != nil {
		return "", err
	}
	if id == "" {
		id, err = h.ensureWorkstream(project, name, "")
	}
	if err != nil || id == "" {
		return id, err
	}
	candidates, err := h.records(
		"SELECT name,match_paths FROM workstream_candidates WHERE project_id=?",
		project,
	)
	if err != nil {
		return "", err
	}
	for _, c := range candidates {
		if !sameWorkstream(name, c["name"].(string)) {
			continue
		}
		var paths []string
		json.Unmarshal([]byte(c["match_paths"].(string)), &paths)
		for _, path := range paths {
			_, err = h.db.Exec(
				`UPDATE workstreams
				SET match_paths=json_insert(match_paths,'$[#]',?)
				WHERE id=?
				AND NOT EXISTS(SELECT 1 FROM json_each(workstreams.match_paths) WHERE value=?)`,
				path,
				id,
				path,
			)
			if err != nil {
				return "", err
			}
		}
	}
	return id, nil
}

func ticketWorkstream(keys []string, workstreams map[string]string) string {
	if len(keys) > 0 && workstreams[keys[0]] != "" {
		return workstreams[keys[0]]
	}
	counts := map[string]int{}
	for _, key := range keys {
		if id := workstreams[key]; id != "" {
			counts[id]++
		}
	}
	best, maxCount, tied := "", 0, false
	for id, n := range counts {
		if n > maxCount {
			best, maxCount, tied = id, n, false
		} else if n == maxCount {
			tied = true
		}
	}
	if tied {
		return ""
	}
	return best
}

func (h *Hub) reclassifyStored(project string) error {
	h.mu.Lock()
	defer h.mu.Unlock()
	tickets, err := h.records(
		"SELECT key,summary,workstream_id FROM tickets WHERE project_id=? ORDER BY key",
		project,
	)
	if err != nil {
		return err
	}
	byTicket := map[string]string{}
	for _, t := range tickets {
		id := t["workstream_id"].(string)
		summary := t["summary"].(string)
		if prefix, _, ok := strings.Cut(summary, " | "); ok {
			prefix = strings.TrimSpace(prefix)
			match, e := h.matchingWorkstream(project, prefix)
			if e != nil {
				return e
			}
			if match == "" && len(strings.Fields(prefix)) > 0 && len(strings.Fields(prefix)) <= 4 &&
				len(prefix) <= 120 {
				match, e = h.ensureCandidateWorkstream(project, prefix)
				if e != nil {
					return e
				}
			}
			if match != "" {
				id = match
			}
		}
		byTicket[t["key"].(string)] = id
		if _, err = h.db.Exec(
			"UPDATE tickets SET workstream_id=? WHERE project_id=? AND key=?",
			id,
			project,
			t["key"],
		); err != nil {
			return err
		}
	}
	homes, err := h.records(
		"SELECT key,workstream_id FROM ticket_homes WHERE project_id=?",
		project,
	)
	if err != nil {
		return err
	}
	for _, t := range homes {
		if byTicket[t["key"].(string)] == "" {
			byTicket[t["key"].(string)] = t["workstream_id"].(string)
		}
	}
	sessions, err := h.sessionList(project, "")
	if err != nil {
		return err
	}
	p, err := h.project(project)
	if err != nil {
		return err
	}
	for _, s := range sessions {
		if s.ClassificationLocked {
			continue
		}
		byCwd, _, err := h.classify(p, "", []string{}, s.Cwd, "", false)
		if err != nil {
			return err
		}
		var keys []string
		json.Unmarshal(s.TicketKeys, &keys)
		var a Analysis
		var raw string
		if e := h.db.QueryRow(
			"SELECT result FROM session_analysis WHERE session_id=? AND result<>'{}'",
			s.ID,
		).Scan(&raw); e == nil {
			if err = json.Unmarshal([]byte(raw), &a); err != nil {
				return err
			}
			keys = rankedTickets(a)
		} else if !errors.Is(e, sql.ErrNoRows) {
			return e
		}
		id := s.WorkstreamID
		if byCwd != "" {
			id = byCwd
		}
		if id == "" {
			id = ticketWorkstream(keys, byTicket)
		}
		if id == "" && a.Workstream != "" {
			id, err = h.ensureCandidateWorkstream(project, a.Workstream)
			if err != nil {
				return err
			}
		}
		if id == s.WorkstreamID && string(proto.Raw(keys)) == string(s.TicketKeys) {
			continue
		}
		if _, err = h.db.Exec(
			"UPDATE sessions SET workstream_id=?,ticket_keys=? WHERE id=?",
			id,
			string(proto.Raw(keys)),
			s.ID,
		); err != nil {
			return err
		}
		h.scheduleMetadata(metadataKey{id: s.ID})
	}
	return nil
}

func (h *Hub) completeAnalysisJob(id string, err error) {
	k := &h.knowledgeJobs
	k.mu.Lock()
	j := k.jobs[id]
	j.Done++
	if err != nil {
		j.Error = fmt.Sprint(err)
	}
	if j.Done == j.Total {
		j.Status = "done"
		if j.Error != "" {
			j.Status = "error"
		}
	}
	k.jobs[id] = j
	k.mu.Unlock()
	h.publishJob(j)
}

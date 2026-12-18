package hub

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
)

func (h *Hub) writeKnowledge(project string) error {
	k := &h.knowledgeJobs
	k.fileMu.Lock()
	defer k.fileMu.Unlock()
	p, err := h.project(project)
	if err != nil {
		return err
	}
	ws, err := h.workstreams(project)
	if err != nil {
		return err
	}
	sessions, err := h.sessionList(project, "")
	if err != nil {
		return err
	}
	projectSlug := slug(p.Name)
	projects, err := h.projects()
	if err != nil {
		return err
	}
	for _, other := range projects {
		if other.ID != p.ID && slug(other.Name) == projectSlug {
			suffix := slug(p.ID)
			if len(suffix) > 8 {
				suffix = suffix[:8]
			}
			projectSlug += "-" + suffix
			break
		}
	}
	root := filepath.Join(h.Config.DataDir, "knowledge", projectSlug)
	paths := map[string]string{}
	dirs := map[string]string{"": "unsorted"}
	for _, w := range ws {
		dirs[w.ID] = w.Slug
		body := w.DigestMD
		if strings.TrimSpace(body) == "" {
			t := digestTarget{
				kind:        "workstream",
				id:          w.ID,
				name:        w.Name,
				description: w.Description,
			}
			matched, _ := digestSessions(t, sessions)
			body = deterministicDigest(t, matched)
		}
		paths[filepath.Join(w.Slug, "README.md")] = body
	}
	tickets, err := h.records(
		"SELECT key,workstream_id,summary,status,digest_md FROM tickets WHERE project_id=?",
		project,
	)
	if err != nil {
		return err
	}
	for _, t := range tickets {
		dir := dirs[t["workstream_id"].(string)]
		if dir == "" {
			dir = "unsorted"
		}
		body := t["digest_md"].(string)
		if strings.TrimSpace(body) == "" {
			target := digestTarget{
				kind:        "ticket",
				id:          t["key"].(string),
				name:        t["key"].(string),
				description: t["summary"].(string),
				status:      t["status"].(string),
			}
			matched, _ := digestSessions(target, sessions)
			body = deterministicDigest(target, matched)
		}
		paths[filepath.Join(dir, "tickets", t["key"].(string)+".md")] = body
	}
	for _, s := range sessions {
		var raw string
		if err = h.db.QueryRow(
			"SELECT result FROM session_analysis WHERE session_id=? AND result<>'{}'",
			s.ID,
		).Scan(&raw); err != nil {
			if err == sql.ErrNoRows {
				continue
			}
			return err
		}
		var a Analysis
		if err = json.Unmarshal([]byte(raw), &a); err != nil {
			return err
		}
		dir := dirs[s.WorkstreamID]
		if dir == "" {
			dir = "unsorted"
		}
		date := s.CreatedAt
		if len(date) > 10 {
			date = date[:10]
		}
		id := s.ID
		if len(id) > 8 {
			id = id[:8]
		}
		name := date + "-" + clip(slug(s.Title), 100) + "-" + id + ".md"
		var b strings.Builder
		fmt.Fprintf(
			&b,
			"# %s\n\nSession: %s\nProject: %s\nWorkstream: %s\nTickets: %s\n"+
				"CLI session: %s\nSource: %s\nCwd: %s\nUpdated: %s\nOutcome: %s\n\n%s\n",
			s.Title,
			s.ID,
			p.Name,
			dir,
			string(s.TicketKeys),
			s.CLISessionID,
			s.Source,
			s.Cwd,
			s.UpdatedAt,
			a.Outcome,
			a.SummaryMD,
		)
		for _, section := range []struct {
			name  string
			items []string
		}{
			{"Decisions", a.Decisions},
			{"Files", a.Files},
			{"Learnings", a.Learnings},
			{"Open questions", a.OpenQuestions},
			{"Tags", a.Tags},
		} {
			if len(section.items) > 0 {
				b.WriteString("\n## " + section.name + "\n\n")
				for _, item := range section.items {
					b.WriteString("- " + item + "\n")
				}
			}
		}
		paths[filepath.Join(dir, "chats", name)] = b.String()
	}
	archived, err := h.records(
		`SELECT session_id,workstream_id,title,cli_session_id,created_at,deleted_at,analysis
		FROM session_archive
		WHERE project_id=? AND analysis<>'{}'`,
		project,
	)
	if err != nil {
		return err
	}
	for _, r := range archived {
		var a Analysis
		if json.Unmarshal([]byte(r["analysis"].(string)), &a) != nil {
			continue
		}
		dir := dirs[r["workstream_id"].(string)]
		if dir == "" {
			dir = "unsorted"
		}
		title, id, date := r["title"].(string), r["session_id"].(string), r["created_at"].(string)
		if len(date) > 10 {
			date = date[:10]
		}
		if len(id) > 8 {
			id = id[:8]
		}
		var b strings.Builder
		fmt.Fprintf(
			&b,
			"# %s\n\nSession: %s (deleted %s)\nProject: %s\nWorkstream: %s\n"+
				"CLI session: %s\nOutcome: %s\n\n%s\n",
			title,
			r["session_id"],
			r["deleted_at"],
			p.Name,
			dir,
			r["cli_session_id"],
			a.Outcome,
			a.SummaryMD,
		)
		for _, section := range []struct {
			name  string
			items []string
		}{
			{"Decisions", a.Decisions},
			{"Files", a.Files},
			{"Learnings", a.Learnings},
			{"Open questions", a.OpenQuestions},
			{"Tags", a.Tags},
		} {
			if len(section.items) > 0 {
				b.WriteString("\n## " + section.name + "\n\n")
				for _, item := range section.items {
					b.WriteString("- " + item + "\n")
				}
			}
		}
		paths[filepath.Join(dir, "chats", "deleted", date+"-"+clip(slug(title), 100)+"-"+id+".md")] =
			b.String()
	}
	if err = h.memoryFiles(project, ws, paths); err != nil {
		return err
	}
	base := filepath.Join(h.Config.DataDir, "knowledge")
	manifest := filepath.Join(base, "."+project+".json")
	previous := []string{}
	if b, e := os.ReadFile(manifest); e == nil {
		if e = json.Unmarshal(b, &previous); e != nil {
			return e
		}
	} else if !os.IsNotExist(e) {
		return e
	}
	current := []string{}
	keep := map[string]bool{}
	for rel, body := range paths {
		path := filepath.Join(root, rel)
		if err = atomicKnowledge(path, []byte(body)); err != nil {
			return err
		}
		relBase, _ := filepath.Rel(base, path)
		current = append(current, relBase)
		keep[relBase] = true
	}
	for _, old := range previous {
		if keep[old] {
			continue
		}
		if filepath.IsAbs(old) || !pathUnder(filepath.Join(base, old), base) {
			return fmt.Errorf("invalid knowledge manifest path")
		}
		if err = os.Remove(filepath.Join(base, old)); err != nil && !os.IsNotExist(err) {
			return err
		}
	}
	return atomicKnowledge(manifest, func() []byte { b, _ := json.Marshal(current); return b }())
}
func atomicKnowledge(path string, data []byte) error {
	if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
		return err
	}
	f, err := os.CreateTemp(filepath.Dir(path), ".knowledge-*")
	if err != nil {
		return err
	}
	name := f.Name()
	defer os.Remove(name)
	if _, err = f.Write(data); err == nil {
		err = f.Sync()
	}
	closeErr := f.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	return os.Rename(name, path)
}

func (h *Hub) removeKnowledge(project string) error {
	k := &h.knowledgeJobs
	k.fileMu.Lock()
	defer k.fileMu.Unlock()
	base := filepath.Join(h.Config.DataDir, "knowledge")
	manifest := filepath.Join(base, "."+project+".json")
	b, err := os.ReadFile(manifest)
	if os.IsNotExist(err) {
		return nil
	}
	if err != nil {
		return err
	}
	var paths []string
	if err = json.Unmarshal(b, &paths); err != nil {
		return err
	}
	for _, path := range paths {
		if filepath.IsAbs(path) || !pathUnder(filepath.Join(base, path), base) {
			return fmt.Errorf("invalid knowledge manifest path")
		}
		if err = os.Remove(filepath.Join(base, path)); err != nil && !os.IsNotExist(err) {
			return err
		}
	}
	return os.Remove(manifest)
}

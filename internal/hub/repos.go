package hub

import (
	"encoding/json"
	"path/filepath"
	"regexp"
	"sort"
	"strings"

	"github.com/example/switchboard/internal/proto"
)

type repoInfo struct {
	Path       string   `json:"path"`
	Parent     string   `json:"parent"`
	Branch     string   `json:"branch"`
	RefTickets []string `json:"ref_tickets"`
}

func (h *Hub) seedRepoWorkstreams(project string, infos []repoInfo) (map[string]string, error) {
	children := map[string][]string{}
	for _, r := range infos {
		parent := r.Parent
		if parent == "" {
			parent = r.Path
		}
		children[parent] = append(children[parent], r.Path)
	}
	parents := make([]string, 0, len(children))
	for p := range children {
		parents = append(parents, p)
	}
	sort.Strings(parents)
	ids := map[string]string{}
	for _, parent := range parents {
		id, err := h.ensureWorkstream(project, filepath.Base(parent), parent)
		if err != nil {
			return nil, err
		}
		ws, err := h.workstreams(project)
		if err != nil {
			return nil, err
		}
		for _, w := range ws {
			if w.ID != id {
				continue
			}
			paths := unique(
				append(
					append([]string{}, w.MatchPaths...),
					append([]string{parent}, children[parent]...)...),
			)
			sort.Strings(paths)
			if strings.Join(paths, "\n") != strings.Join(w.MatchPaths, "\n") {
				w.MatchPaths = paths
				if _, err = h.saveWorkstream(w); err != nil {
					return nil, err
				}
			}
		}
		if _, err = h.db.Exec("UPDATE workstreams SET manual=1 WHERE id=?", id); err != nil {
			return nil, err
		}
		ids[parent] = id
	}
	distinct := map[string]bool{}
	prefixes := map[string]int{}
	for _, r := range infos {
		for _, k := range append(branchKeys(r.Branch), r.RefTickets...) {
			if !distinct[k] {
				distinct[k] = true
				prefixes[strings.SplitN(k, "-", 2)[0]]++
			}
		}
	}
	rows, err := h.db.Query(
		`SELECT DISTINCT substr(key,1,instr(key,'-')-1)
		FROM tickets
		WHERE project_id=?
		AND (summary<>'' OR status<>'')`,
		project,
	)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var prefix string
		if rows.Scan(&prefix) == nil {
			prefixes[prefix] += 2
		}
	}
	rows.Close()
	for _, r := range infos {
		for _, k := range r.RefTickets {
			if prefixes[strings.SplitN(k, "-", 2)[0]] < 2 {
				continue
			}
			if _, err := h.db.Exec(
				`INSERT INTO ticket_homes(project_id,key,workstream_id)
				VALUES(?,?,?)
				ON CONFLICT(project_id,key) DO NOTHING`,
				project, k, ids[r.Path],
			); err != nil {
				return nil, err
			}
		}
	}
	if _, err := h.db.Exec(
		`DELETE FROM tickets
		WHERE project_id=? AND summary='' AND status='' AND digest_md=''
		AND key IN (SELECT key FROM ticket_homes WHERE project_id=?)
		AND NOT EXISTS(
			SELECT 1 FROM sessions s, json_each(s.ticket_keys) j
			WHERE s.project_id=tickets.project_id AND j.value=tickets.key
		)`,
		project, project,
	); err != nil {
		return nil, err
	}
	for k := range distinct {
		if prefixes[strings.SplitN(k, "-", 2)[0]] < 2 {
			if _, err := h.db.Exec(
				`DELETE FROM tickets
				WHERE project_id=? AND key=? AND summary='' AND status='' AND digest_md=''`,
				project, k,
			); err != nil {
				return nil, err
			}
		}
	}
	tickets := map[string]string{}
	for _, r := range infos {
		keys := []string{}
		for _, k := range branchKeys(r.Branch) {
			if prefixes[strings.SplitN(k, "-", 2)[0]] >= 2 {
				keys = append(keys, k)
			}
		}
		if len(keys) == 0 {
			continue
		}
		parent := r.Parent
		if parent == "" {
			parent = r.Path
		}
		tickets[r.Path] = keys[0]
		for _, key := range keys {
			if _, err := h.db.Exec(
				`INSERT INTO ticket_homes(project_id,key,workstream_id)
				VALUES(?,?,?)
				ON CONFLICT(project_id,key) DO UPDATE SET workstream_id=excluded.workstream_id`,
				project, key, ids[parent],
			); err != nil {
				return nil, err
			}
			if _, err := h.db.Exec(
				`INSERT INTO tickets(project_id,key,workstream_id,updated_at)
				VALUES(?,?,?,?)
				ON CONFLICT(project_id,key) DO UPDATE
				SET workstream_id=excluded.workstream_id,updated_at=excluded.updated_at`,
				project, key, ids[parent], now(),
			); err != nil {
				return nil, err
			}
		}
	}
	return tickets, nil
}

var branchKey = regexp.MustCompile(`(?i)(?:^|[^A-Za-z0-9])([A-Za-z][A-Za-z0-9]+-\d+)(?:[^0-9]|$)`)

func branchKeys(branch string) []string {
	out := []string{}
	for _, m := range branchKey.FindAllStringSubmatch(branch, -1) {
		out = append(out, strings.ToUpper(m[1]))
	}
	return unique(out)
}

func branchTicketFor(tickets map[string]string, cwd string) string {
	best, key := "", ""
	for path, k := range tickets {
		if pathUnder(cwd, path) && len(path) > len(best) {
			best, key = path, k
		}
	}
	return key
}

func (h *Hub) workstreamFromText(
	project string,
	ws []Workstream,
	tickets []string,
	text string,
) string {
	for _, key := range tickets {
		var id string
		if h.db.QueryRow(
			`SELECT workstream_id FROM tickets
			WHERE project_id=? AND key=? AND workstream_id<>''
			UNION ALL
			SELECT workstream_id FROM ticket_homes
			WHERE project_id=? AND key=?
			LIMIT 1`,
			project, key, project, key,
		).
			Scan(&id) ==
			nil &&
			id != "" {
			return id
		}
	}
	if strings.TrimSpace(text) == "" || len(ws) == 0 {
		return ""
	}
	words := func(s string) []string {
		return strings.FieldsFunc(
			strings.ToLower(s),
			func(r rune) bool { return !(r >= 'a' && r <= 'z' || r >= '0' && r <= '9') },
		)
	}
	count := map[string]int{}
	for _, w := range ws {
		seen := map[string]bool{}
		for _, t := range words(strings.Join(append([]string{w.Name}, w.Aliases...), " ")) {
			if !seen[t] {
				seen[t] = true
				count[t]++
			}
		}
	}
	in := map[string]bool{}
	for _, t := range words(text) {
		in[t] = true
	}
	best, bestScore, tie := "", 0, false
	for _, w := range ws {
		score := 0
		seen := map[string]bool{}
		for _, t := range words(strings.Join(append([]string{w.Name}, w.Aliases...), " ")) {
			if seen[t] || len(t) < 3 || (len(ws) > 1 && count[t] == len(ws)) || !in[t] {
				continue
			}
			seen[t] = true
			score += 2 / count[t]
			if count[t] == 1 {
				score++
			}
		}
		switch {
		case score > bestScore:
			best, bestScore, tie = w.ID, score, false
		case score == bestScore && score > 0:
			tie = true
		}
	}
	if tie || bestScore < 2 {
		return ""
	}
	return best
}

func (h *Hub) sortUnsorted(s Session, text string) {
	if s.WorkstreamID != "" || s.ClassificationLocked {
		return
	}
	p, err := h.project(s.ProjectID)
	if err != nil {
		return
	}
	id, tickets, err := h.classify(p, "", nil, s.Cwd, text, false)
	if err != nil || id == "" {
		return
	}
	var keys []string
	json.Unmarshal(s.TicketKeys, &keys)
	keys = unique(append(keys, tickets...))
	if _, err = h.db.Exec(
		"UPDATE sessions SET workstream_id=?,ticket_keys=? WHERE id=? AND workstream_id=''",
		id, string(proto.Raw(keys)), s.ID,
	); err == nil {
		h.scheduleMetadata(metadataKey{id: s.ID})
	}
}

func repoMention(text string, repos []string) string {
	prefix := repoPrefix(repos)
	if prefix == "" {
		return ""
	}
	re := regexp.MustCompile(`(?i)\b` + regexp.QuoteMeta(prefix) + `[a-z0-9]+(?:-[a-z0-9]+)*`)
	counts := map[string]int{}
	best, max := "", 0
	for _, m := range re.FindAllString(text, -1) {
		m = strings.ToLower(m)
		for _, r := range repos {
			if strings.HasPrefix(m, strings.ToLower(r)+"-") {
				m = r
			}
		}
		counts[m]++
		if counts[m] > max || (counts[m] == max && m < best) {
			best, max = m, counts[m]
		}
	}
	return best
}

func repoPrefix(repos []string) string {
	best := ""
	for _, r := range repos {
		parts := strings.Split(strings.ToLower(r), "-")
		for i := len(parts) - 1; i >= 1; i-- {
			p := strings.Join(parts[:i], "-") + "-"
			if len(p) <= len(best) {
				break
			}
			n := 0
			for _, o := range repos {
				if strings.HasPrefix(strings.ToLower(o), p) {
					n++
				}
			}
			if n >= 2 && n*2 >= len(repos) {
				best = p
				break
			}
		}
	}
	return best
}

func hasWorkstream(names []string, name string) bool {
	for _, n := range names {
		if sameWorkstream(n, name) {
			return true
		}
	}
	return false
}

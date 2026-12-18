package hub

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"sort"
	"strings"
	"unicode"

	"github.com/example/switchboard/internal/proto"
)

type YouMemory struct {
	ID        string   `json:"id"`
	Kind      string   `json:"kind"`
	Title     string   `json:"title"`
	BodyMD    string   `json:"body_md"`
	Status    string   `json:"status"`
	Source    string   `json:"source"`
	SourceIDs []string `json:"source_ids"`
	SeenIn    []string `json:"seen_in"`
	Hash      string   `json:"hash"`
	Enabled   bool     `json:"enabled"`
	CreatedAt string   `json:"created_at"`
	UpdatedAt string   `json:"updated_at"`
}

type YouSuggestion struct {
	Key       string   `json:"key"`
	Title     string   `json:"title"`
	BodyMD    string   `json:"body_md"`
	Kind      string   `json:"kind"`
	SeenIn    []string `json:"seen_in"`
	Copies    int      `json:"copies"`
	MemberIDs []string `json:"member_ids"`
}

const (
	youSimilarity = 0.5
	youShare      = 1500
	youBodyMax    = 4096
)

var youStop = map[string]bool{}

func init() {
	for _, w := range strings.Fields(`the and for that this with from have has had are was were
		not but you your use using used when then than into over also any all can will would
		should could its it's don't dont them they their there here what which who how why
		only just more most some such each per via out off one two too very always never`) {
		youStop[w] = true
	}
}

func youWords(s string) []string {
	return strings.FieldsFunc(
		strings.ToLower(s),
		func(r rune) bool { return !unicode.IsLetter(r) && !unicode.IsDigit(r) },
	)
}

func youTokens(s string) map[string]bool {
	out := map[string]bool{}
	for _, w := range youWords(s) {
		if len(w) >= 3 && !youStop[w] {
			out[w] = true
		}
	}
	return out
}

func jaccard(a, b map[string]bool) float64 {
	if len(a) == 0 || len(b) == 0 {
		return 0
	}
	shared := 0
	for w := range a {
		if b[w] {
			shared++
		}
	}
	return float64(shared) / float64(len(a)+len(b)-shared)
}

func youKey(title string) string { return memoryHash("you", strings.Join(youWords(title), " ")) }

const youCols = "id,kind,title,body_md,status,source,source_ids,seen_in,hash,enabled," +
	"created_at,updated_at"

func scanYou(row interface{ Scan(...any) error }) (YouMemory, error) {
	var m YouMemory
	var ids, seen string
	err := row.Scan(
		&m.ID,
		&m.Kind,
		&m.Title,
		&m.BodyMD,
		&m.Status,
		&m.Source,
		&ids,
		&seen,
		&m.Hash,
		&m.Enabled,
		&m.CreatedAt,
		&m.UpdatedAt,
	)
	json.Unmarshal([]byte(ids), &m.SourceIDs)
	json.Unmarshal([]byte(seen), &m.SeenIn)
	if m.SourceIDs == nil {
		m.SourceIDs = []string{}
	}
	if m.SeenIn == nil {
		m.SeenIn = []string{}
	}
	return m, err
}

func (h *Hub) youMemory(id string) (YouMemory, error) {
	return scanYou(h.db.QueryRow("SELECT "+youCols+" FROM you_memories WHERE id=?", id))
}

func (h *Hub) youMemories(where string, args ...any) ([]YouMemory, error) {
	rows, err := h.db.Query(
		"SELECT "+youCols+" FROM you_memories "+where+" ORDER BY updated_at DESC,id",
		args...,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []YouMemory{}
	for rows.Next() {
		m, e := scanYou(rows)
		if e != nil {
			return nil, e
		}
		out = append(out, m)
	}
	return out, rows.Err()
}

func (h *Hub) youPush() {
	h.mu.Lock()
	h.broadcast(proto.Message{Type: "memory.updated"})
	h.mu.Unlock()
}

// youInsert stores m unless an equal or similar row already exists (of any status, so a
// dismissed suggestion stays dismissed). It reports whether a row was created.
func (h *Hub) youInsert(m YouMemory) (YouMemory, bool, error) {
	h.knowledgeJobs.memoryMu.Lock()
	defer h.knowledgeJobs.memoryMu.Unlock()
	if m.Kind == "" {
		m.Kind = "preference"
	}
	if !validKind(m.Kind) {
		return m, false, fmt.Errorf("invalid memory kind")
	}
	m.Title = scrubMemory(strings.TrimSpace(m.Title))
	m.BodyMD = scrubMemory(strings.TrimSpace(m.BodyMD))
	if m.Title == "" || len(m.Title) > 240 || m.BodyMD == "" || len(m.BodyMD) > youBodyMax {
		return m, false, fmt.Errorf(
			"needs a title (1–240 bytes) and details (1–%d bytes)",
			youBodyMax,
		)
	}
	if m.Status == "" {
		m.Status = "active"
	}
	if m.Hash == "" {
		m.Hash = youKey(m.Title)
	}
	all, err := h.youMemories("")
	if err != nil {
		return m, false, err
	}
	tokens := youTokens(m.Title + " " + m.BodyMD)
	for _, old := range all {
		if old.Hash == m.Hash ||
			jaccard(tokens, youTokens(old.Title+" "+old.BodyMD)) >= youSimilarity {
			return old, false, nil
		}
	}
	m.ID, m.Enabled, m.CreatedAt = newID(), true, now()
	m.UpdatedAt = m.CreatedAt
	m.SourceIDs, m.SeenIn = unique(m.SourceIDs), unique(m.SeenIn)
	_, err = h.db.Exec(
		`INSERT INTO you_memories(`+youCols+`) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,
		m.ID,
		m.Kind,
		m.Title,
		m.BodyMD,
		m.Status,
		m.Source,
		string(proto.Raw(m.SourceIDs)),
		string(proto.Raw(m.SeenIn)),
		m.Hash,
		m.Enabled,
		m.CreatedAt,
		m.UpdatedAt,
	)
	return m, err == nil, err
}

func (h *Hub) youUpdate(id string, title, body *string, enabled *bool) (YouMemory, error) {
	h.knowledgeJobs.memoryMu.Lock()
	defer h.knowledgeJobs.memoryMu.Unlock()
	m, err := h.youMemory(id)
	if err != nil {
		return m, err
	}
	if title != nil {
		m.Title = scrubMemory(strings.TrimSpace(*title))
		m.Hash = youKey(m.Title)
	}
	if body != nil {
		m.BodyMD = scrubMemory(strings.TrimSpace(*body))
	}
	if enabled != nil {
		m.Enabled = *enabled
	}
	if m.Title == "" || len(m.Title) > 240 || m.BodyMD == "" || len(m.BodyMD) > youBodyMax {
		return m, fmt.Errorf("needs a title (1–240 bytes) and details (1–%d bytes)", youBodyMax)
	}
	m.UpdatedAt = now()
	_, err = h.db.Exec(
		"UPDATE you_memories SET title=?,body_md=?,hash=?,enabled=?,updated_at=? WHERE id=?",
		m.Title,
		m.BodyMD,
		m.Hash,
		m.Enabled,
		m.UpdatedAt,
		id,
	)
	if err != nil && strings.Contains(err.Error(), "UNIQUE") {
		err = fmt.Errorf("another entry already has this title")
	}
	return m, err
}

// youRepeats finds enabled preference-like memories that several projects each wrote down.
func (h *Hub) youRepeats() ([]YouSuggestion, error) {
	rows, err := h.records(
		`SELECT m.id,m.kind,m.title,m.body_md,p.name AS project
		FROM memories m JOIN projects p ON p.id=m.project_id
		WHERE m.enabled=1 AND m.scope IN ('project','workstream')
			AND m.kind IN ('preference','rule','gotcha','procedure')
		ORDER BY m.updated_at DESC,m.id`,
	)
	if err != nil {
		return nil, err
	}
	known, err := h.youMemories("")
	if err != nil {
		return nil, err
	}
	hashes := map[string]bool{}
	active := []map[string]bool{}
	for _, y := range known {
		hashes[y.Hash] = true
		if y.Status == "active" {
			active = append(active, youTokens(y.Title+" "+y.BodyMD))
		}
	}
	type cluster struct {
		tokens   map[string]bool
		rows     []map[string]any
		projects []string
	}
	var clusters []*cluster
	for _, row := range rows {
		tokens := youTokens(fmt.Sprint(row["title"]) + " " + fmt.Sprint(row["body_md"]))
		var c *cluster
		for _, existing := range clusters {
			if jaccard(tokens, existing.tokens) >= youSimilarity {
				c = existing
				break
			}
		}
		if c == nil {
			c = &cluster{tokens: tokens}
			clusters = append(clusters, c)
		}
		c.rows = append(c.rows, row)
		c.projects = unique(append(c.projects, fmt.Sprint(row["project"])))
	}
	out := []YouSuggestion{}
next:
	for _, c := range clusters {
		if len(c.projects) < 2 {
			continue
		}
		first := c.rows[0]
		key := youKey(fmt.Sprint(first["title"]))
		if hashes[key] {
			continue
		}
		for _, t := range active {
			if jaccard(c.tokens, t) >= youSimilarity {
				continue next
			}
		}
		s := YouSuggestion{
			Key:       key,
			Title:     fmt.Sprint(first["title"]),
			BodyMD:    fmt.Sprint(first["body_md"]),
			Kind:      fmt.Sprint(first["kind"]),
			SeenIn:    c.projects,
			Copies:    len(c.rows),
			MemberIDs: []string{},
		}
		for _, r := range c.rows {
			s.MemberIDs = append(s.MemberIDs, fmt.Sprint(r["id"]))
		}
		out = append(out, s)
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].Copies > out[j].Copies })
	return out, nil
}

func (h *Hub) youState() (map[string]any, error) {
	rows, err := h.youMemories("WHERE status<>'dismissed'")
	if err != nil {
		return nil, err
	}
	memories, generated := []YouMemory{}, []YouMemory{}
	for _, m := range rows {
		if m.Status == "active" {
			memories = append(memories, m)
		} else {
			generated = append(generated, m)
		}
	}
	repeats, err := h.youRepeats()
	if err != nil {
		return nil, err
	}
	return map[string]any{
		"memories":    memories,
		"suggestions": generated,
		"repeats":     repeats,
	}, nil
}

func (h *Hub) youAccept(key string) (YouMemory, error) {
	if m, err := h.youMemory(key); err == nil {
		if _, err = h.db.Exec(
			"UPDATE you_memories SET status='active',enabled=1,updated_at=? WHERE id=?",
			now(),
			m.ID,
		); err != nil {
			return m, err
		}
		m.Status, m.Enabled = "active", true
		return m, nil
	} else if err != sql.ErrNoRows {
		return m, err
	}
	s, err := h.youRepeat(key)
	if err != nil {
		return YouMemory{}, err
	}
	m, _, err := h.youInsert(YouMemory{
		Kind:      s.Kind,
		Title:     s.Title,
		BodyMD:    s.BodyMD,
		Source:    "promoted",
		SourceIDs: s.MemberIDs,
		SeenIn:    s.SeenIn,
		Hash:      s.Key,
	})
	if err != nil {
		return m, err
	}
	projects := map[string]bool{}
	for _, id := range s.MemberIDs {
		var p string
		if h.db.QueryRow("SELECT project_id FROM memories WHERE id=?", id).Scan(&p) == nil {
			projects[p] = true
		}
		if _, err = h.db.Exec("UPDATE memories SET enabled=0 WHERE id=?", id); err != nil {
			return m, err
		}
	}
	for p := range projects {
		h.memoryPush(p, false)
		h.writeKnowledge(p)
	}
	return m, nil
}

func (h *Hub) youRepeat(key string) (YouSuggestion, error) {
	repeats, err := h.youRepeats()
	if err != nil {
		return YouSuggestion{}, err
	}
	for _, s := range repeats {
		if s.Key == key {
			return s, nil
		}
	}
	return YouSuggestion{}, sql.ErrNoRows
}

func (h *Hub) youDismiss(key string) error {
	res, err := h.db.Exec(
		"UPDATE you_memories SET status='dismissed',updated_at=? WHERE id=? AND status='suggested'",
		now(),
		key,
	)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n > 0 {
		return nil
	}
	s, err := h.youRepeat(key)
	if err != nil {
		return err
	}
	_, _, err = h.youInsert(YouMemory{
		Kind:      s.Kind,
		Title:     s.Title,
		BodyMD:    s.BodyMD,
		Status:    "dismissed",
		Source:    "promoted",
		SourceIDs: s.MemberIDs,
		SeenIn:    s.SeenIn,
		Hash:      s.Key,
	})
	return err
}

func (h *Hub) youSetup(style, work, tools string) ([]YouMemory, error) {
	rows := []YouMemory{}
	switch style {
	case "brief":
		rows = append(rows, YouMemory{
			Kind:   "preference",
			Title:  "Reply briefly",
			BodyMD: "Straight to the point, no walls of text; technical detail only when needed.",
		})
	case "balanced":
		rows = append(rows, YouMemory{
			Kind:   "preference",
			Title:  "Balanced replies",
			BodyMD: "Explain the key reasoning, then the result; skip filler and long preambles.",
		})
	case "detailed":
		rows = append(rows, YouMemory{
			Kind:   "preference",
			Title:  "Detailed replies",
			BodyMD: "Explain reasoning and trade-offs in full, with context and examples.",
		})
	case "":
	default:
		return nil, fmt.Errorf("reply_style must be brief, balanced or detailed")
	}
	if work = strings.TrimSpace(work); work != "" {
		rows = append(rows, YouMemory{Kind: "fact", Title: "Works on", BodyMD: work})
	}
	if tools = strings.TrimSpace(tools); tools != "" {
		rows = append(rows, YouMemory{Kind: "fact", Title: "Daily tools", BodyMD: tools})
	}
	out := []YouMemory{}
	for _, m := range rows {
		m.Source = "setup"
		saved, created, err := h.youInsert(m)
		if err != nil {
			return out, err
		}
		if created {
			out = append(out, saved)
		}
	}
	return out, nil
}

func (h *Hub) rememberYou(s Session, kind, text string) (YouMemory, error) {
	m, _, err := h.youInsert(YouMemory{
		Kind:      kind,
		Title:     clip(strings.SplitN(strings.TrimSpace(text), "\n", 2)[0], 120),
		BodyMD:    text,
		Source:    "tool",
		SourceIDs: []string{s.ID},
	})
	if err == nil {
		h.youPush()
	}
	return m, err
}

func (h *Hub) searchYou(q string) ([]YouMemory, error) {
	all, err := h.youMemories("WHERE status='active'")
	if err != nil {
		return nil, err
	}
	q = strings.ToLower(q)
	out := []YouMemory{}
	for _, m := range all {
		if strings.Contains(strings.ToLower(m.Title+" "+m.BodyMD), q) {
			out = append(out, m)
		}
	}
	return out, nil
}

// agentYou loads an About-you entry an agent may rewrite or delete: one it or the
// generator wrote, not one the user wrote or set up.
func (h *Hub) agentYou(id string) (YouMemory, error) {
	m, err := h.youMemory(id)
	if err != nil {
		return m, err
	}
	if m.Source == "user" || m.Source == "setup" {
		return m, fmt.Errorf("the user wrote this memory; ask them to change it")
	}
	return m, nil
}

func (h *Hub) youAsMemories(where string) []Memory {
	rows, err := h.youMemories(where)
	if err != nil {
		return nil
	}
	out := []Memory{}
	for _, y := range rows {
		out = append(out, Memory{
			ID:      y.ID,
			Scope:   "you",
			Kind:    y.Kind,
			Title:   y.Title,
			BodyMD:  y.BodyMD,
			Source:  y.Source,
			Enabled: true,
		})
	}
	return out
}

func (h *Hub) updateYouTool(id, title, text string) (any, error) {
	if _, err := h.agentYou(id); err != nil {
		return nil, err
	}
	text = strings.TrimSpace(text)
	if text == "" {
		return nil, fmt.Errorf("text required")
	}
	if title = strings.TrimSpace(title); title == "" {
		title = clip(strings.SplitN(text, "\n", 2)[0], 120)
	}
	m, err := h.youUpdate(id, &title, &text, nil)
	if err == nil {
		h.youPush()
	}
	return m, err
}

func (h *Hub) forgetYouTool(id string) (map[string]bool, error) {
	if _, err := h.agentYou(id); err != nil {
		return nil, err
	}
	if _, err := h.db.Exec("DELETE FROM you_memories WHERE id=?", id); err != nil {
		return nil, err
	}
	h.youPush()
	return map[string]bool{"ok": true}, nil
}

package hub

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"
	"unicode"
)

const (
	maxProjectResearch = 5000
	maxResearchReport  = 512 << 10
	researchSnippet    = 200
)

var errResearchScope = fmt.Errorf("research tools are only available in the Personal project")

// The JSON shapes below match web/src/types/research.ts.

type ResearchPick struct {
	Name            string `json:"name"`
	Why             string `json:"why"`
	Price           string `json:"price"`
	Checked         string `json:"checked"`
	Source          string `json:"source"`
	SourceURL       string `json:"source_url"`
	Confidence      string `json:"confidence"`
	InvestigationID string `json:"investigation_id"`
}

type ResearchPickBrief struct {
	Name  string `json:"name"`
	Price string `json:"price"`
}

type ResearchRunning struct {
	ID        string `json:"id"`
	StartedAt string `json:"started_at"`
}

type ResearchSummary struct {
	Slug           string             `json:"slug"`
	Name           string             `json:"name"`
	Category       string             `json:"category"`
	Match          string             `json:"match,omitempty"`
	Pick           *ResearchPickBrief `json:"pick"`
	Videos         int                `json:"videos"`
	Investigations int                `json:"investigations"`
	Running        *ResearchRunning   `json:"running"`
	UpdatedAt      string             `json:"updated_at"`
}

type ResearchPrice struct {
	Item      string `json:"item"`
	Price     string `json:"price"`
	Checked   string `json:"checked"`
	Source    string `json:"source"`
	SourceURL string `json:"source_url"`
}

type ResearchFindings struct {
	Agreed    []string        `json:"agreed"`
	Disagreed []string        `json:"disagreed"`
	RedFlags  []string        `json:"red_flags"`
	Prices    []ResearchPrice `json:"prices"`
}

type ResearchChangedPick struct {
	From string `json:"from"`
	To   string `json:"to"`
}

type InvestigationSummary struct {
	ID          string               `json:"id"`
	Question    string               `json:"question"`
	Status      string               `json:"status"`
	Model       string               `json:"model"`
	At          string               `json:"at"`
	DurationS   *int                 `json:"duration_s"`
	Summary     string               `json:"summary"`
	ChangedPick *ResearchChangedPick `json:"changed_pick"`
}

type ResearchVideo struct {
	ID            string `json:"id"`
	Title         string `json:"title"`
	Channel       string `json:"channel"`
	Views         int    `json:"views"`
	Uploaded      string `json:"uploaded"`
	Duration      string `json:"duration"`
	Take          string `json:"take"`
	HasTranscript bool   `json:"has_transcript"`
}

// Research is GET /api/research/{slug}.
type Research struct {
	ResearchSummary
	Brief             string                 `json:"brief"`
	PickCard          *ResearchPick          `json:"pick_card"`
	Findings          ResearchFindings       `json:"findings"`
	VideosList        []ResearchVideo        `json:"videos_list"`
	NotesMD           string                 `json:"notes_md"`
	InvestigationList []InvestigationSummary `json:"investigation_list"`
}

type ReportRow struct {
	Cells      []string `json:"cells"`
	Confidence string   `json:"confidence"`
	Note       string   `json:"note"`
}

type ReportSource struct {
	Kind    string `json:"kind"`
	Title   string `json:"title"`
	Detail  string `json:"detail"`
	URL     string `json:"url"`
	Blocked bool   `json:"blocked,omitempty"`
}

type FoldedFact struct {
	Section string `json:"section"`
	Text    string `json:"text"`
}

type InvestigationStep struct {
	Text  string `json:"text"`
	State string `json:"state"`
}

// Investigation is GET /api/research/{slug}/investigations/{id}.
type Investigation struct {
	InvestigationSummary
	Slug        string              `json:"slug"`
	TopicName   string              `json:"topic_name"`
	CostUSD     float64             `json:"cost_usd"`
	ChatID      string              `json:"chat_id"`
	Answer      string              `json:"answer"`
	MethodMD    string              `json:"method_md"`
	Columns     []string            `json:"columns"`
	Rows        []ReportRow         `json:"rows"`
	Sources     []ReportSource      `json:"sources"`
	NotVerified []string            `json:"not_verified"`
	Folded      []FoldedFact        `json:"folded"`
	Steps       []InvestigationStep `json:"steps"`
}

type researchTopic struct {
	ID        int64
	Slug      string
	Name      string
	Category  string
	Brief     string
	NotesMD   string
	Pick      *ResearchPick
	Findings  ResearchFindings
	CreatedAt string
	UpdatedAt string
}

func emptyFindings() ResearchFindings {
	return ResearchFindings{
		Agreed: []string{}, Disagreed: []string{}, RedFlags: []string{}, Prices: []ResearchPrice{},
	}
}

func (f *ResearchFindings) fill() {
	if f.Agreed == nil {
		f.Agreed = []string{}
	}
	if f.Disagreed == nil {
		f.Disagreed = []string{}
	}
	if f.RedFlags == nil {
		f.RedFlags = []string{}
	}
	if f.Prices == nil {
		f.Prices = []ResearchPrice{}
	}
}

// researchProject returns the id of the project named Personal ("" when there is none).
func (h *Hub) researchProject() string {
	var id string
	h.db.QueryRow(
		"SELECT id FROM projects WHERE lower(name)='personal' ORDER BY position, rowid LIMIT 1",
	).Scan(&id)
	return id
}

// researchScope allows only a session of the project named Personal.
func (h *Hub) researchScope(s Session) error {
	p, err := h.project(s.ProjectID)
	if err != nil || !strings.EqualFold(strings.TrimSpace(p.Name), "personal") {
		return errResearchScope
	}
	return nil
}

const researchTopicCols = "id,slug,name,category,brief,notes_md,pick,findings,created_at,updated_at"

func scanResearchTopic(row interface{ Scan(...any) error }) (researchTopic, error) {
	var t researchTopic
	var pick, findings string
	err := row.Scan(
		&t.ID, &t.Slug, &t.Name, &t.Category, &t.Brief, &t.NotesMD, &pick, &findings, &t.CreatedAt, &t.UpdatedAt,
	)
	if err != nil {
		return t, err
	}
	json.Unmarshal([]byte(pick), &t.Pick)
	t.Findings = emptyFindings()
	json.Unmarshal([]byte(findings), &t.Findings)
	t.Findings.fill()
	return t, nil
}

// researchTopicBy finds a topic by slug, falling back to a case-insensitive name match.
func (h *Hub) researchTopicBy(project, ref string) (researchTopic, error) {
	t, err := scanResearchTopic(h.db.QueryRow(
		"SELECT "+researchTopicCols+" FROM research_topics WHERE project_id=? AND slug=?",
		project, slug(ref),
	))
	if err == sql.ErrNoRows {
		t, err = scanResearchTopic(h.db.QueryRow(
			"SELECT "+researchTopicCols+
				" FROM research_topics WHERE project_id=? AND lower(name)=lower(?)",
			project, strings.TrimSpace(ref),
		))
	}
	return t, err
}

func jsonText(v any) string {
	b, err := json.Marshal(v)
	if err != nil {
		return "null"
	}
	return string(b)
}

func firstLine(md string) string {
	for _, l := range strings.Split(md, "\n") {
		l = strings.TrimSpace(strings.TrimLeft(strings.TrimSpace(l), "#>-*+ "))
		if l != "" && !strings.HasPrefix(l, "|") {
			return truncateRunes(l, researchSnippet)
		}
	}
	return ""
}

func truncateRunes(s string, n int) string {
	r := []rune(s)
	if len(r) <= n {
		return s
	}
	return string(r[:n]) + "…"
}

func splitRow(line string) []string {
	line = strings.TrimSpace(line)
	line = strings.TrimPrefix(line, "|")
	line = strings.TrimSuffix(line, "|")
	cells := strings.Split(line, "|")
	for i := range cells {
		cells[i] = strings.TrimSpace(cells[i])
	}
	return cells
}

func isTableSeparator(line string) bool {
	line = strings.TrimSpace(line)
	if !strings.Contains(line, "-") {
		return false
	}
	for _, r := range line {
		if r != '|' && r != '-' && r != ':' && r != ' ' {
			return false
		}
	}
	return true
}

func normConfidence(s string) string {
	switch c := strings.ToLower(strings.TrimSpace(s)); {
	case strings.HasPrefix(c, "high"):
		return "high"
	case strings.HasPrefix(c, "low"):
		return "low"
	}
	return "med"
}

// parseReport takes the first markdown table out of md. It returns the table as columns and rows
// (a Confidence column becomes each row's confidence; otherwise "med") and md without the table.
func parseReport(md string) ([]string, []ReportRow, string) {
	lines := strings.Split(md, "\n")
	for i := 0; i+1 < len(lines); i++ {
		if !strings.HasPrefix(strings.TrimSpace(lines[i]), "|") || !isTableSeparator(lines[i+1]) {
			continue
		}
		cols := splitRow(lines[i])
		conf := -1
		for j, c := range cols {
			if strings.EqualFold(c, "confidence") {
				conf = j
			}
		}
		end := i + 2
		rows := []ReportRow{}
		for ; end < len(lines) && strings.HasPrefix(strings.TrimSpace(lines[end]), "|"); end++ {
			cells := splitRow(lines[end])
			for len(cells) < len(cols) {
				cells = append(cells, "")
			}
			cells = cells[:len(cols)]
			row := ReportRow{Confidence: "med"}
			if conf >= 0 {
				row.Confidence = normConfidence(cells[conf])
				cells = append(cells[:conf:conf], cells[conf+1:]...)
			}
			row.Cells = cells
			rows = append(rows, row)
		}
		if conf >= 0 {
			cols = append(cols[:conf:conf], cols[conf+1:]...)
		}
		rest := append(append([]string{}, lines[:i]...), lines[end:]...)
		return cols, rows, strings.TrimSpace(strings.Join(rest, "\n"))
	}
	return []string{}, []ReportRow{}, strings.TrimSpace(md)
}

func mergeStrings(have, add []string) []string {
	seen := map[string]bool{}
	for _, s := range have {
		seen[strings.ToLower(strings.TrimSpace(s))] = true
	}
	for _, s := range add {
		k := strings.ToLower(strings.TrimSpace(s))
		if k != "" && !seen[k] {
			seen[k] = true
			have = append(have, strings.TrimSpace(s))
		}
	}
	return have
}

type researchAddArgs struct {
	Topic    string `json:"topic"`
	Question string `json:"question"`
	ReportMD string `json:"report_md"`
	Summary  string `json:"summary"`
	Answer   string `json:"answer"`
	Model    string `json:"model"`
	At       string `json:"at"`
	ChatID   string `json:"chat_id"`
	Brief    string `json:"brief"`
	Category string `json:"category"`
	Pick     *struct {
		Name       string `json:"name"`
		Why        string `json:"why"`
		Price      string `json:"price"`
		Checked    string `json:"checked"`
		Source     string `json:"source"`
		SourceURL  string `json:"source_url"`
		Confidence string `json:"confidence"`
	} `json:"pick"`
	Prices   []ResearchPrice `json:"prices"`
	Findings *struct {
		Agreed    []string `json:"agreed"`
		Disagreed []string `json:"disagreed"`
		RedFlags  []string `json:"red_flags"`
	} `json:"findings"`
	Sources     []ReportSource `json:"sources"`
	NotVerified []string       `json:"not_verified"`
	NotesAppend string         `json:"notes_append"`
}

func (h *Hub) researchAdd(project string, a researchAddArgs) (any, error) {
	a.Topic = strings.TrimSpace(a.Topic)
	a.Question = strings.TrimSpace(a.Question)
	if a.Topic == "" || a.Question == "" || strings.TrimSpace(a.ReportMD) == "" {
		return nil, fmt.Errorf("topic, question and report_md are required")
	}
	if len(a.ReportMD) > maxResearchReport {
		return nil, fmt.Errorf("report_md must be at most %d bytes", maxResearchReport)
	}
	now := time.Now().UTC().Format("2006-01-02T15:04:05Z")
	at := strings.TrimSpace(a.At)
	if at == "" {
		at = now
	}
	columns, rows, method := parseReport(a.ReportMD)
	summary := strings.TrimSpace(a.Summary)
	if summary == "" {
		summary = firstLine(a.ReportMD)
	}
	if a.Sources == nil {
		a.Sources = []ReportSource{}
	}
	for i := range a.Sources {
		if a.Sources[i].Kind != "video" {
			a.Sources[i].Kind = "web"
		}
	}
	if a.NotVerified == nil {
		a.NotVerified = []string{}
	}
	model := strings.ToLower(strings.TrimSpace(a.Model))
	if model == "" {
		model = "sonnet"
	}

	h.mu.Lock()
	defer h.mu.Unlock()
	tx, err := h.db.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	t, err := scanResearchTopic(tx.QueryRow(
		"SELECT "+researchTopicCols+" FROM research_topics WHERE project_id=? AND slug=?",
		project, slug(a.Topic),
	))
	if err == sql.ErrNoRows {
		t = researchTopic{Slug: slug(a.Topic), Name: a.Topic, Findings: emptyFindings()}
		var res sql.Result
		if res, err = tx.Exec(
			"INSERT INTO research_topics(project_id,slug,name,created_at,updated_at) "+
				"VALUES(?,?,?,?,?)",
			project, t.Slug, t.Name, now, now,
		); err == nil {
			t.ID, _ = res.LastInsertId()
		}
	}
	if err != nil {
		return nil, err
	}

	var id int64
	err = tx.QueryRow(
		"SELECT id FROM research_investigations WHERE project_id=? AND topic=? AND question=? AND at=?",
		project,
		t.Slug,
		a.Question,
		at,
	).Scan(&id)
	if err != nil && err != sql.ErrNoRows {
		return nil, err
	}
	created := err == sql.ErrNoRows
	if created {
		var res sql.Result
		res, err = tx.Exec(
			"INSERT INTO research_investigations(project_id,topic,question,at,origin) "+
				"VALUES(?,?,?,?,'injected')",
			project, t.Slug, a.Question, at,
		)
		if err != nil {
			return nil, err
		}
		id, _ = res.LastInsertId()
	}

	// Fold the new facts into the topic, remembering what was folded.
	folded := []FoldedFact{}
	if c := strings.TrimSpace(a.Category); c != "" {
		t.Category = truncateRunes(c, 60)
	}
	if a.Brief != "" && t.Brief == "" {
		t.Brief = strings.TrimSpace(a.Brief)
	}
	if p := a.Pick; p != nil && strings.TrimSpace(p.Name) != "" {
		card := ResearchPick{
			Name: strings.TrimSpace(p.Name), Why: p.Why, Price: p.Price, Checked: p.Checked,
			Source: p.Source, SourceURL: p.SourceURL, Confidence: normConfidence(p.Confidence),
			InvestigationID: strconv.FormatInt(id, 10),
		}
		t.Pick = &card
		text := card.Name
		if card.Price != "" {
			text += " (" + card.Price + ")"
		}
		folded = append(folded, FoldedFact{"Pick", text})
	}
	for _, p := range a.Prices {
		if strings.TrimSpace(p.Item) == "" {
			continue
		}
		replaced := false
		for i, have := range t.Findings.Prices {
			if strings.EqualFold(have.Item, p.Item) {
				t.Findings.Prices[i], replaced = p, true
			}
		}
		if !replaced {
			t.Findings.Prices = append(t.Findings.Prices, p)
		}
		folded = append(folded, FoldedFact{"Prices", strings.TrimSpace(p.Item + " " + p.Price)})
	}
	if f := a.Findings; f != nil {
		t.Findings.Agreed = mergeStrings(t.Findings.Agreed, f.Agreed)
		t.Findings.Disagreed = mergeStrings(t.Findings.Disagreed, f.Disagreed)
		t.Findings.RedFlags = mergeStrings(t.Findings.RedFlags, f.RedFlags)
		for _, list := range [][]string{f.Agreed, f.Disagreed, f.RedFlags} {
			for _, s := range list {
				folded = append(folded, FoldedFact{"Findings", s})
			}
		}
	}
	if n := strings.TrimSpace(a.NotesAppend); n != "" {
		day := at
		if len(day) > 10 {
			day = day[:10]
		}
		if t.NotesMD != "" {
			t.NotesMD += "\n\n"
		}
		t.NotesMD += "## " + day + "\n\n" + n
		folded = append(folded, FoldedFact{"Notes", firstLine(n)})
	}

	if _, err = tx.Exec(
		"UPDATE research_topics SET brief=?,notes_md=?,pick=?,findings=?,category=?,updated_at=? "+
			"WHERE id=?",
		t.Brief, t.NotesMD, jsonText(t.Pick), jsonText(t.Findings), t.Category, now, t.ID,
	); err != nil {
		return nil, err
	}
	if _, err = tx.Exec(
		"UPDATE research_investigations SET question=?,status='done',model=?,summary=?,answer=?,"+
			"method_md=?,columns=?,rows=?,sources=?,not_verified=?,folded=?,chat_id=? WHERE id=?",
		a.Question, model, summary, strings.TrimSpace(a.Answer), method, jsonText(columns),
		jsonText(rows), jsonText(a.Sources), jsonText(a.NotVerified), jsonText(folded), a.ChatID,
		id,
	); err != nil {
		return nil, err
	}
	if err = tx.Commit(); err != nil {
		return nil, err
	}
	return map[string]any{
		"topic": t.Slug, "investigation_id": id, "created": created, "rows": len(rows),
	}, nil
}

func snippet(text, q string) string {
	runes := []rune(text)
	low := make([]rune, len(runes))
	for i, r := range runes {
		low[i] = unicode.ToLower(r)
	}
	qr := []rune(strings.ToLower(q))
	hit := -1
	for i := 0; i+len(qr) <= len(low) && hit < 0; i++ {
		if string(low[i:i+len(qr)]) == string(qr) {
			hit = i
		}
	}
	if hit < 0 {
		return ""
	}
	start := max(hit-researchSnippet/2, 0)
	end := min(start+researchSnippet, len(runes))
	out := strings.Join(strings.Fields(string(runes[start:end])), " ")
	if start > 0 {
		out = "…" + out
	}
	if end < len(runes) {
		out += "…"
	}
	return out
}

func firstSnippet(q string, fields ...string) string {
	for _, f := range fields {
		if s := snippet(f, q); s != "" {
			return s
		}
	}
	return ""
}

func likePattern(q string) string {
	r := strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`)
	return "%" + r.Replace(q) + "%"
}

func (h *Hub) researchSearch(project, q, topic string, limit int) (any, error) {
	q = strings.TrimSpace(q)
	if q == "" {
		return nil, fmt.Errorf("q is required")
	}
	if limit <= 0 {
		limit = 10
	}
	limit = min(limit, 50)
	pat := likePattern(q)
	topics := []map[string]any{}
	invs := []map[string]any{}
	topicSlug := ""
	if strings.TrimSpace(topic) != "" {
		topicSlug = slug(topic)
	} else {
		rows, err := h.db.Query(
			"SELECT slug,name,brief,notes_md,updated_at FROM research_topics WHERE project_id=?1 AND "+
				"(name LIKE ?2 ESCAPE '\\' OR brief LIKE ?2 ESCAPE '\\' OR notes_md LIKE ?2 ESCAPE '\\') "+
				"ORDER BY updated_at DESC LIMIT ?3",
			project, pat, limit,
		)
		if err != nil {
			return nil, err
		}
		defer rows.Close()
		for rows.Next() {
			var tslug, name, brief, notes, updated string
			if err := rows.Scan(&tslug, &name, &brief, &notes, &updated); err != nil {
				return nil, err
			}
			topics = append(topics, map[string]any{
				"topic": tslug, "name": name, "updated_at": updated,
				"snippet": firstSnippet(q, name, brief, notes),
			})
		}
		if err := rows.Err(); err != nil {
			return nil, err
		}
	}
	rows, err := h.db.Query(
		"SELECT id,topic,question,summary,at,answer,method_md FROM research_investigations "+
			"WHERE project_id=?1 AND (?3='' OR topic=?3) AND "+
			"(question LIKE ?2 ESCAPE '\\' OR summary LIKE ?2 ESCAPE '\\' OR "+
			"answer LIKE ?2 ESCAPE '\\' OR method_md LIKE ?2 ESCAPE '\\') "+
			"ORDER BY at DESC, id DESC LIMIT ?4",
		project, pat, topicSlug, limit,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var id int64
		var tp, question, summary, at, answer, method string
		if err := rows.Scan(&id, &tp, &question, &summary, &at, &answer, &method); err != nil {
			return nil, err
		}
		invs = append(invs, map[string]any{
			"id": id, "topic": tp, "question": question, "summary": summary, "at": at,
			"snippet": firstSnippet(q, question, summary, answer, method),
		})
	}
	return map[string]any{"topics": topics, "investigations": invs}, rows.Err()
}

func (h *Hub) researchSummaries(project, q string) ([]ResearchSummary, error) {
	q = strings.TrimSpace(q)
	query := "SELECT t.slug,t.name,t.category,t.brief,t.notes_md,t.pick,t.updated_at," +
		"(SELECT COUNT(*) FROM research_investigations i " +
		"WHERE i.project_id=t.project_id AND i.topic=t.slug) FROM research_topics t " +
		"WHERE t.project_id=?1"
	args := []any{project}
	if q != "" {
		query += " AND (t.name LIKE ?2 ESCAPE '\\' OR t.category LIKE ?2 ESCAPE '\\' OR " +
			"t.brief LIKE ?2 ESCAPE '\\' OR t.notes_md LIKE ?2 ESCAPE '\\' OR " +
			"t.pick LIKE ?2 ESCAPE '\\' OR EXISTS (SELECT 1 FROM research_investigations v " +
			"WHERE v.project_id=t.project_id AND v.topic=t.slug AND " +
			"(v.question LIKE ?2 ESCAPE '\\' OR v.summary LIKE ?2 ESCAPE '\\' OR " +
			"v.answer LIKE ?2 ESCAPE '\\' OR v.method_md LIKE ?2 ESCAPE '\\')))"
		args = append(args, likePattern(q))
	}
	rows, err := h.db.Query(query+" ORDER BY t.updated_at DESC, t.id DESC", args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []ResearchSummary{}
	picks := []string{}
	notes := []string{}
	briefs := []string{}
	for rows.Next() {
		var s ResearchSummary
		var pick, brief, note string
		if err := rows.Scan(
			&s.Slug, &s.Name, &s.Category, &brief, &note, &pick, &s.UpdatedAt, &s.Investigations,
		); err != nil {
			return nil, err
		}
		s.Pick = pickBrief(pick)
		out = append(out, s)
		picks, notes, briefs = append(picks, pick), append(notes, note), append(briefs, brief)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if q == "" {
		return out, nil
	}
	for i := range out {
		s := &out[i]
		if strings.Contains(strings.ToLower(s.Name), strings.ToLower(q)) {
			continue // the name already shows the hit
		}
		pickText := ""
		if p := pickBrief(picks[i]); p != nil {
			pickText = p.Name + " " + p.Price
		}
		s.Match = firstSnippet(q, briefs[i], notes[i], pickText)
		if s.Match == "" {
			s.Match = h.researchInvestigationMatch(project, s.Slug, q)
		}
	}
	return out, nil
}

// researchInvestigationMatch is the first snippet of q found in a topic's investigations.
func (h *Hub) researchInvestigationMatch(project, topic, q string) string {
	rows, err := h.db.Query(
		"SELECT question,summary,answer,method_md FROM research_investigations "+
			"WHERE project_id=? AND topic=? ORDER BY at DESC, id DESC",
		project, topic,
	)
	if err != nil {
		return ""
	}
	defer rows.Close()
	for rows.Next() {
		var question, summary, answer, method string
		if rows.Scan(&question, &summary, &answer, &method) != nil {
			return ""
		}
		if m := firstSnippet(q, question, summary, answer, method); m != "" {
			return m
		}
	}
	return ""
}

func pickBrief(raw string) *ResearchPickBrief {
	var p *ResearchPick
	json.Unmarshal([]byte(raw), &p)
	if p == nil {
		return nil
	}
	return &ResearchPickBrief{Name: p.Name, Price: p.Price}
}

func (h *Hub) researchInvestigationList(project, topic string) ([]InvestigationSummary, error) {
	rows, err := h.db.Query(
		"SELECT id,question,status,model,at,duration_s,summary FROM research_investigations "+
			"WHERE project_id=? AND topic=? ORDER BY at DESC, id DESC",
		project, topic,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []InvestigationSummary{}
	for rows.Next() {
		var s InvestigationSummary
		var id int64
		var dur sql.NullInt64
		if err := rows.Scan(&id, &s.Question, &s.Status, &s.Model, &s.At, &dur, &s.Summary); err != nil {
			return nil, err
		}
		s.ID = strconv.FormatInt(id, 10)
		if dur.Valid {
			d := int(dur.Int64)
			s.DurationS = &d
		}
		out = append(out, s)
	}
	return out, rows.Err()
}

func (h *Hub) researchFull(project, ref string) (Research, error) {
	t, err := h.researchTopicBy(project, ref)
	if err != nil {
		return Research{}, err
	}
	list, err := h.researchInvestigationList(project, t.Slug)
	if err != nil {
		return Research{}, err
	}
	r := Research{
		ResearchSummary: ResearchSummary{
			Slug: t.Slug, Name: t.Name, Category: t.Category, Investigations: len(list), UpdatedAt: t.UpdatedAt,
		},
		Brief: t.Brief, PickCard: t.Pick, Findings: t.Findings, VideosList: []ResearchVideo{},
		NotesMD: t.NotesMD, InvestigationList: list,
	}
	if t.Pick != nil {
		r.Pick = &ResearchPickBrief{Name: t.Pick.Name, Price: t.Pick.Price}
	}
	return r, nil
}

func (h *Hub) researchInvestigation(project string, id int64) (Investigation, error) {
	var inv Investigation
	var rid int64
	var dur sql.NullInt64
	var columns, rows, sources, notVerified, folded string
	err := h.db.QueryRow(
		"SELECT i.id,i.topic,COALESCE(t.name,i.topic),i.question,i.status,i.model,i.at,i.duration_s,"+
			"i.summary,i.answer,i.method_md,i.columns,i.rows,i.sources,i.not_verified,i.folded,"+
			"i.chat_id,i.cost_usd FROM research_investigations i LEFT JOIN research_topics t "+
			"ON t.project_id=i.project_id AND t.slug=i.topic WHERE i.project_id=? AND i.id=?",
		project,
		id,
	).Scan(
		&rid, &inv.Slug, &inv.TopicName, &inv.Question, &inv.Status, &inv.Model, &inv.At, &dur,
		&inv.Summary, &inv.Answer, &inv.MethodMD, &columns, &rows, &sources, &notVerified,
		&folded, &inv.ChatID, &inv.CostUSD,
	)
	if err != nil {
		return inv, err
	}
	inv.ID = strconv.FormatInt(rid, 10)
	if dur.Valid {
		d := int(dur.Int64)
		inv.DurationS = &d
	}
	json.Unmarshal([]byte(columns), &inv.Columns)
	json.Unmarshal([]byte(rows), &inv.Rows)
	json.Unmarshal([]byte(sources), &inv.Sources)
	json.Unmarshal([]byte(notVerified), &inv.NotVerified)
	json.Unmarshal([]byte(folded), &inv.Folded)
	if inv.Columns == nil {
		inv.Columns = []string{}
	}
	if inv.Rows == nil {
		inv.Rows = []ReportRow{}
	}
	if inv.Sources == nil {
		inv.Sources = []ReportSource{}
	}
	if inv.NotVerified == nil {
		inv.NotVerified = []string{}
	}
	if inv.Folded == nil {
		inv.Folded = []FoldedFact{}
	}
	inv.Steps = []InvestigationStep{}
	return inv, nil
}

func (h *Hub) researchCall(s Session, method string, raw json.RawMessage) (any, error) {
	if err := h.researchScope(s); err != nil {
		return nil, err
	}
	switch method {
	case "research_add":
		var a researchAddArgs
		if err := json.Unmarshal(raw, &a); err != nil {
			return nil, err
		}
		return h.researchAdd(s.ProjectID, a)
	case "research_search":
		var p struct {
			Q     string `json:"q"`
			Topic string `json:"topic"`
			Limit int    `json:"limit"`
		}
		if len(raw) > 0 {
			if err := json.Unmarshal(raw, &p); err != nil {
				return nil, err
			}
		}
		return h.researchSearch(s.ProjectID, p.Q, p.Topic, p.Limit)
	case "research_get":
		var p struct {
			Topic string          `json:"topic"`
			ID    json.RawMessage `json:"id"`
		}
		if len(raw) > 0 {
			if err := json.Unmarshal(raw, &p); err != nil {
				return nil, err
			}
		}
		if idText := strings.Trim(strings.TrimSpace(string(p.ID)), `"`); idText != "" &&
			idText != "null" {
			id, err := strconv.ParseInt(idText, 10, 64)
			if err != nil {
				return nil, fmt.Errorf("id must be a number")
			}
			inv, err := h.researchInvestigation(s.ProjectID, id)
			if err == sql.ErrNoRows {
				return nil, fmt.Errorf("no investigation %d", id)
			}
			return inv, err
		}
		if strings.TrimSpace(p.Topic) == "" {
			return nil, fmt.Errorf("give a topic or an id")
		}
		r, err := h.researchFull(s.ProjectID, p.Topic)
		if err == sql.ErrNoRows {
			return nil, fmt.Errorf("no topic %q", p.Topic)
		}
		return r, err
	}
	return nil, fmt.Errorf("unknown hub method")
}

// researchAPI serves the read-only Research REST routes for the Personal project.
func (h *Hub) researchAPI(w http.ResponseWriter, r *http.Request) bool {
	parts := strings.Split(strings.TrimPrefix(r.URL.Path, "/api/"), "/")
	if parts[0] != "research" || r.Method != "GET" {
		return false
	}
	if len(parts) != 1 && len(parts) != 2 && len(parts) != 4 {
		return false
	}
	if len(parts) == 4 && parts[2] != "investigations" {
		return false
	}
	project := h.researchProject()
	var result any
	var err error
	switch {
	case len(parts) == 1 && project == "":
		result = []ResearchSummary{}
	case len(parts) == 1:
		result, err = h.researchSummaries(project, r.URL.Query().Get("q"))
	case project == "":
		err = sql.ErrNoRows
	case len(parts) == 2:
		result, err = h.researchFull(project, parts[1])
	default:
		var id int64
		if id, err = strconv.ParseInt(parts[3], 10, 64); err != nil {
			err = sql.ErrNoRows
			break
		}
		var inv Investigation
		if inv, err = h.researchInvestigation(project, id); err == nil &&
			inv.Slug != slug(parts[1]) {
			err = sql.ErrNoRows
		}
		result = inv
	}
	switch {
	case err == sql.ErrNoRows:
		fail(w, 404, fmt.Errorf("not found"))
	case err != nil:
		fail(w, 500, err)
	default:
		respond(w, 200, result)
	}
	return true
}

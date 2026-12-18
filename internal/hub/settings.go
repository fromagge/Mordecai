package hub

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/url"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/example/switchboard/internal/proto"
)

// Settings are the options edited on the Settings page. Each section is stored as one JSON row;
// a section with no row falls back to the defaults, which come from hub.toml. The saved copy is
// kept in memory, so reading a setting never touches the database or the hub lock.

const (
	// defaultTitleModel is pinned to a full model id, never an alias.
	defaultTitleModel  = "claude-haiku-5-5"
	maxChatLogDays     = 3650
	maxDisabledSkills  = 1000
	settingsProbeLimit = time.Second
)

type TranscribeSettings struct {
	Enabled bool     `json:"enabled"`
	Mode    string   `json:"mode"` // url | cmd
	URL     string   `json:"url"`
	Model   string   `json:"model"`
	Timeout string   `json:"timeout"`
	Cmd     []string `json:"cmd"`
}

type JeffSettings struct {
	Enabled        bool   `json:"enabled"`
	URL            string `json:"url"`
	Timeout        string `json:"timeout"`
	PickWorkstream bool   `json:"pick_workstream"`
	PickRole       bool   `json:"pick_role"`
	PickSkill      bool   `json:"pick_skill"`
}

type ChatsSettings struct {
	EarlyTitles bool   `json:"early_titles"`
	TitleModel  string `json:"title_model"`
	ChatLog     bool   `json:"chat_log"`
	ChatLogDays int    `json:"chat_log_days"` // 0 keeps entries forever
	Generalist  bool   `json:"generalist"`
	// QwenRouting lets the local Qwen model route Personal chats (needs [qwen] in hub.toml).
	QwenRouting bool `json:"qwen_routing"`
}

type SkillsSettings struct {
	Disabled []string `json:"disabled"`
}

type PortalTargetSettings struct {
	Name   string `json:"name"`
	URL    string `json:"url"`
	Public bool   `json:"public"`
}

type Settings struct {
	Transcribe TranscribeSettings     `json:"transcribe"`
	Jeff       JeffSettings           `json:"jeff"`
	Chats      ChatsSettings          `json:"chats"`
	Skills     SkillsSettings         `json:"skills"`
	Portals    []PortalTargetSettings `json:"portals"`
}

// savedSettings holds the sections that have a row; nil means "use the default".
type savedSettings struct {
	Transcribe *TranscribeSettings
	Jeff       *JeffSettings
	Chats      *ChatsSettings
	Skills     *SkillsSettings
	Portals    *[]PortalTargetSettings
}

type settingsStore struct {
	mu    sync.RWMutex
	saved savedSettings
}

// settingsKeyPrefix keeps the sections apart from the table's other keys.
const settingsKeyPrefix = "section."

var settingSections = []string{"transcribe", "jeff", "chats", "skills", "portals"}

func defaultSettings(c Config) Settings {
	t := c.Transcribe
	mode := "url"
	if t.URL == "" && len(t.Cmd) > 0 {
		mode = "cmd"
	}
	var portals []PortalTargetSettings
	for _, pt := range c.PortalTargets {
		portals = append(portals, PortalTargetSettings{Name: pt.Name, URL: pt.URL, Public: pt.Public})
	}
	return Settings{
		Transcribe: TranscribeSettings{
			Enabled: t.configured(), Mode: mode, URL: t.URL, Model: t.Model,
			Timeout: t.Timeout, Cmd: slices.Clone(t.Cmd),
		},
		Jeff: JeffSettings{
			Enabled: c.Jeff.URL != "", URL: c.Jeff.URL, Timeout: c.Jeff.Timeout,
			PickWorkstream: true, PickRole: true, PickSkill: true,
		},
		Chats: ChatsSettings{
			EarlyTitles: true, TitleModel: defaultTitleModel, ChatLog: true, Generalist: true,
			QwenRouting: true,
		},
		Skills:  SkillsSettings{Disabled: []string{}},
		Portals: portals,
	}
}

func (h *Hub) settingsDefaults() Settings { return defaultSettings(h.Config) }

// settings is the effective settings: what was saved, else the defaults.
func (h *Hub) settings() Settings {
	s := h.settingsDefaults()
	h.settingsStore.mu.RLock()
	defer h.settingsStore.mu.RUnlock()
	sv := h.settingsStore.saved
	if sv.Transcribe != nil {
		s.Transcribe = *sv.Transcribe
	}
	if sv.Jeff != nil {
		s.Jeff = *sv.Jeff
	}
	if sv.Chats != nil {
		s.Chats = *sv.Chats
	}
	if sv.Skills != nil {
		s.Skills = *sv.Skills
	}
	if sv.Portals != nil {
		s.Portals = *sv.Portals
	}
	if s.Skills.Disabled == nil {
		s.Skills.Disabled = []string{}
	}
	if s.Portals == nil {
		s.Portals = []PortalTargetSettings{}
	}
	return s
}

// transcribeConfig is the live transcription setup; ok is false when voice notes are off or not
// set up. With nothing saved it is hub.toml's [transcribe] exactly (URL with command fallback).
func (h *Hub) transcribeConfig() (cfg Transcribe, ok bool) {
	h.settingsStore.mu.RLock()
	saved := h.settingsStore.saved.Transcribe
	h.settingsStore.mu.RUnlock()
	if saved == nil {
		return h.Config.Transcribe, h.Config.Transcribe.configured()
	}
	return saved.config()
}

func (t TranscribeSettings) config() (Transcribe, bool) {
	c := Transcribe{Timeout: t.Timeout}
	if t.Mode == "cmd" {
		c.Cmd = t.Cmd
	} else {
		c.URL, c.Model = t.URL, t.Model
	}
	return c, t.Enabled && c.configured()
}

func (h *Hub) transcribeEnabled() bool {
	_, ok := h.transcribeConfig()
	return ok
}

func validDuration(label, v string) error {
	if v == "" {
		return nil
	}
	if d, err := time.ParseDuration(v); err != nil || d <= 0 {
		return fmt.Errorf("%s: use a duration such as 30s", label)
	}
	return nil
}

func validHTTPURL(label, v string) error {
	u, err := url.Parse(v)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		return fmt.Errorf("%s: use an http:// or https:// address", label)
	}
	return nil
}

func (t *TranscribeSettings) normalize() error {
	t.Mode = strings.TrimSpace(t.Mode)
	t.URL = strings.TrimSpace(t.URL)
	t.Model = strings.TrimSpace(t.Model)
	t.Timeout = strings.TrimSpace(t.Timeout)
	cmd := []string{}
	for _, a := range t.Cmd {
		if a = strings.TrimSpace(a); a != "" {
			cmd = append(cmd, a)
		}
	}
	t.Cmd = cmd
	if t.Mode != "url" && t.Mode != "cmd" {
		return errors.New("mode: url or cmd")
	}
	if err := validDuration("timeout", t.Timeout); err != nil {
		return err
	}
	if t.URL != "" {
		if err := validHTTPURL("url", t.URL); err != nil {
			return err
		}
	}
	if t.Enabled && t.Mode == "url" && t.URL == "" {
		return errors.New("url: the transcription service address is required")
	}
	if t.Enabled && t.Mode == "cmd" && len(t.Cmd) == 0 {
		return errors.New("cmd: the transcription command is required")
	}
	return nil
}

func (j *JeffSettings) normalize() error {
	j.URL = strings.TrimRight(strings.TrimSpace(j.URL), "/")
	j.Timeout = strings.TrimSpace(j.Timeout)
	if err := validDuration("timeout", j.Timeout); err != nil {
		return err
	}
	if j.URL != "" {
		if err := validHTTPURL("url", j.URL); err != nil {
			return err
		}
	}
	if j.Enabled && j.URL == "" {
		return errors.New("url: the Jeff server address is required")
	}
	return nil
}

// titleModelID matches full model ids such as claude-haiku-5-5 or claude-sonnet-4-20250514 and
// never an alias such as "haiku" or "claude-haiku".
var titleModelID = regexp.MustCompile(`^claude-[a-z0-9]+(-[a-z0-9.]+)*-[0-9][a-z0-9.]*$`)

func (c *ChatsSettings) normalize() error {
	c.TitleModel = strings.TrimSpace(c.TitleModel)
	if c.TitleModel == "" {
		c.TitleModel = defaultTitleModel
	}
	if !titleModelID.MatchString(c.TitleModel) || len(c.TitleModel) > 80 {
		return errors.New("title_model: use a full model id such as claude-haiku-5-5, not an alias")
	}
	if c.ChatLogDays < 0 || c.ChatLogDays > maxChatLogDays {
		return fmt.Errorf("chat_log_days: 0 to %d", maxChatLogDays)
	}
	return nil
}

var skillNameRE = regexp.MustCompile(`^[A-Za-z0-9_.:-]{1,100}$`)

func (s *SkillsSettings) normalize() error {
	seen := map[string]bool{}
	out := []string{}
	for _, n := range s.Disabled {
		n = strings.TrimSpace(n)
		if !skillNameRE.MatchString(n) {
			return fmt.Errorf("disabled: %q is not a skill name", clipRunes(n, 40))
		}
		if !seen[n] {
			seen[n] = true
			out = append(out, n)
		}
	}
	if len(out) > maxDisabledSkills {
		return errors.New("disabled: too many skills")
	}
	slices.Sort(out)
	s.Disabled = out
	return nil
}

func (p *PortalTargetSettings) normalize() error {
	p.Name = strings.TrimSpace(p.Name)
	p.URL = strings.TrimSpace(p.URL)
	if p.Name == "" {
		return errors.New("name: portal name is required")
	}
	if p.URL == "" {
		return errors.New("url: portal target URL is required")
	}
	if err := validHTTPURL("url", p.URL); err != nil {
		return err
	}
	return nil
}

// decodeSection reads a section's JSON over its defaults (so fields left out keep their default),
// validates it and returns the value to save.
func decodeSection(section string, defaults Settings, raw []byte) (any, error) {
	dec := func(v any) error {
		d := json.NewDecoder(strings.NewReader(string(raw)))
		d.DisallowUnknownFields()
		if err := d.Decode(v); err != nil {
			return fmt.Errorf("invalid %s settings: %v", section, err)
		}
		return nil
	}
	switch section {
	case "transcribe":
		v := defaults.Transcribe
		if err := dec(&v); err != nil {
			return nil, err
		}
		return &v, v.normalize()
	case "jeff":
		v := defaults.Jeff
		if err := dec(&v); err != nil {
			return nil, err
		}
		return &v, v.normalize()
	case "chats":
		v := defaults.Chats
		if err := dec(&v); err != nil {
			return nil, err
		}
		return &v, v.normalize()
	case "skills":
		v := defaults.Skills
		if err := dec(&v); err != nil {
			return nil, err
		}
		return &v, v.normalize()
	case "portals":
		var v []PortalTargetSettings
		if err := dec(&v); err != nil {
			return nil, err
		}
		for i := range v {
			if err := v[i].normalize(); err != nil {
				return nil, fmt.Errorf("portals[%d]: %v", i, err)
			}
		}
		// Check for duplicate names
		seen := map[string]bool{}
		for _, pt := range v {
			if seen[pt.Name] {
				return nil, fmt.Errorf("portals: duplicate name %q", pt.Name)
			}
			seen[pt.Name] = true
		}
		return &v, nil
	}
	return nil, fmt.Errorf("unknown settings section %q", section)
}

func (sv *savedSettings) set(section string, v any) {
	switch x := v.(type) {
	case *TranscribeSettings:
		sv.Transcribe = x
	case *JeffSettings:
		sv.Jeff = x
	case *ChatsSettings:
		sv.Chats = x
	case *SkillsSettings:
		sv.Skills = x
	case *[]PortalTargetSettings:
		sv.Portals = x
	case nil: // reset
		switch section {
		case "transcribe":
			sv.Transcribe = nil
		case "jeff":
			sv.Jeff = nil
		case "chats":
			sv.Chats = nil
		case "skills":
			sv.Skills = nil
		case "portals":
			sv.Portals = nil
		}
	}
}

// loadSettings reads the saved sections at startup. A row that no longer validates is ignored.
func (h *Hub) loadSettings() error {
	rows, err := h.db.Query(
		"SELECT key,value FROM settings WHERE key LIKE ?", settingsKeyPrefix+"%")
	if err != nil {
		return err
	}
	defer rows.Close()
	d := h.settingsDefaults()
	var sv savedSettings
	for rows.Next() {
		var key, value string
		if err = rows.Scan(&key, &value); err != nil {
			return err
		}
		key = strings.TrimPrefix(key, settingsKeyPrefix)
		v, e := decodeSection(key, d, []byte(value))
		if e != nil {
			slog.Warn("ignoring saved setting", "section", key, "error", e)
			continue
		}
		sv.set(key, v)
	}
	if err = rows.Err(); err != nil {
		return err
	}
	h.settingsStore.mu.Lock()
	h.settingsStore.saved = sv
	h.settingsStore.mu.Unlock()
	return nil
}

// saveSetting stores one section (v nil resets it) and applies it. No hub lock is held.
func (h *Hub) saveSetting(section string, v any) error {
	var err error
	if v == nil {
		_, err = h.db.Exec("DELETE FROM settings WHERE key=?", settingsKeyPrefix+section)
	} else {
		raw, _ := json.Marshal(v)
		_, err = h.db.Exec(
			`INSERT INTO settings(key,value,updated_at) VALUES(?,?,?)
			ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at`,
			settingsKeyPrefix+section, string(raw), time.Now().Unix(),
		)
	}
	if err != nil {
		return err
	}
	h.settingsStore.mu.Lock()
	h.settingsStore.saved.set(section, v)
	h.settingsStore.mu.Unlock()
	h.applySettings(section)
	return nil
}

// applySettings makes a saved section take effect without a restart.
func (h *Hub) applySettings(section string) {
	switch section {
	case "jeff":
		h.applyJeff()
	case "chats":
		h.applyQwen()
		s := h.settings().Chats
		if s.Generalist {
			h.seedGeneralists()
		}
		if err := h.pruneChatLog(true); err != nil {
			slog.Error("prune chat log", "error", err)
		}
	case "portals":
		// PortalDispatch reads settings dynamically; no rebuild needed.
	}
}

// jeffClient is the live classifier, nil when routing is off.
func (h *Hub) jeffClient() jeffChooser {
	j := h.jeffRaw()
	if j == nil {
		return nil
	}
	return observedJeff{j, &h.aiHealth}
}

// jeffRaw is the live classifier without the health sampling that jeffClient adds.
func (h *Hub) jeffRaw() jeffChooser {
	h.jeffMu.RLock()
	defer h.jeffMu.RUnlock()
	return h.jeff
}

func (h *Hub) applyJeff() {
	j := h.settings().Jeff
	var next jeffChooser
	if j.Enabled && j.URL != "" {
		next = NewJeff(JeffConfig{URL: j.URL, Timeout: j.Timeout})
	}
	h.jeffMu.Lock()
	h.jeff = next
	h.jeffMu.Unlock()
}

// applyQwen sets the queued Personal router: the Qwen client when [qwen] has a url and Settings
// allows it, else none (those chats then route as Jeff-if-free). A router put there by a test is
// left alone.
func (h *Hub) applyQwen() {
	h.personalRouterMu.Lock()
	defer h.personalRouterMu.Unlock()
	if _, ours := h.personalRouter.(*QwenRouter); h.personalRouter != nil && !ours {
		return
	}
	if h.Config.Qwen.URL != "" && h.settings().Chats.QwenRouting {
		h.personalRouter = NewQwenRouter(h.Config.Qwen)
	} else {
		h.personalRouter = nil
	}
}

// router is the queued Personal router, nil when Qwen routing is off.
func (h *Hub) router() personalRouter {
	h.personalRouterMu.RLock()
	defer h.personalRouterMu.RUnlock()
	return h.personalRouter
}

// routeSkillOptions are the skills Jeff may pick, without the ones switched off in Settings.
func routeSkillOptions(disabled []string) []JeffOption {
	out := make([]JeffOption, 0, len(routeSkills))
	for _, o := range routeSkills {
		if !slices.Contains(disabled, o.Name) {
			out = append(out, o)
		}
	}
	return out
}

// routeSkillCap keeps Jeff's prompt short: its latency grows with the option text, and all of
// a chat's routing shares routeBudget.
const routeSkillCap = 16

// routeSkillChoice is one skill Jeff may pick, and the name an agent loads it by.
type routeSkillChoice struct {
	JeffOption
	Hint string
}

// skillOneLine is a skill description cut to its first sentence and about 60 characters.
func skillOneLine(desc string) string {
	d := strings.Join(strings.Fields(desc), " ")
	for i := 0; i+1 < len(d); i++ {
		if d[i] == '.' && d[i+1] == ' ' {
			d = d[:i]
			break
		}
	}
	if c := clipPlain(d, 60); c != d {
		if i := strings.LastIndex(c, " "); i > 0 {
			c = c[:i]
		}
		d = c
	}
	return strings.TrimRight(d, " .,;:-—")
}

// nodeRouteSkills are the skills Jeff may pick for a chat on a node: what the node reported
// that has a hand-tuned reason or has been used before. A node that reported nothing gets the
// built-in list.
func (h *Hub) nodeRouteSkills(
	ctx context.Context,
	nodeID string,
	disabled []string,
) []routeSkillChoice {
	return buildRouteSkills(h.nodeSkills(nodeID), disabled, h.skillUsage(ctx))
}

func buildRouteSkills(
	skills []proto.Skill, disabled []string, usage map[string]skillUse,
) []routeSkillChoice {
	if len(skills) == 0 {
		var out []routeSkillChoice
		for _, o := range routeSkillOptions(disabled) {
			out = append(out, routeSkillChoice{o, o.Name})
		}
		return out
	}
	reasons := append(slices.Clone(routeSkills), routeSkillsExtra...)
	tuned := map[string]int{}
	for i, o := range reasons {
		tuned[o.Name] = i
	}
	seen := map[string]bool{}
	var hand, rest []routeSkillChoice
	for _, s := range skills {
		bare := s.Name[strings.LastIndex(s.Name, ":")+1:]
		if bare == "" || seen[bare] || slices.Contains(disabled, bare) {
			continue
		}
		seen[bare] = true
		hint := bare
		if s.Source != "" && s.Source != "user" {
			hint = s.Source + ":" + bare
		}
		if i, ok := tuned[bare]; ok {
			hand = append(
				hand,
				routeSkillChoice{JeffOption{bare, reasons[i].Description}, hint},
			)
			continue
		}
		// An untuned skill joins once agents have used it: the generic "Use when…" lines of
		// workflow skills cost Jeff latency and draw false hints.
		if usage[bare].Count == 0 {
			continue
		}
		reason := skillOneLine(s.Description)
		if reason == "" {
			reason = bare
		}
		rest = append(rest, routeSkillChoice{JeffOption{bare, reason}, hint})
	}
	slices.SortStableFunc(hand, func(a, b routeSkillChoice) int {
		return tuned[a.Name] - tuned[b.Name]
	})
	slices.SortStableFunc(rest, func(a, b routeSkillChoice) int {
		if c := usage[b.Name].Count - usage[a.Name].Count; c != 0 {
			return c
		}
		return strings.Compare(a.Name, b.Name)
	})
	out := append(hand, rest...)
	if len(out) > routeSkillCap {
		out = out[:routeSkillCap]
	}
	return out
}

// disallowedSkills are the deny names sent to a node with a Claude session: each disabled skill
// by name, plus "plugin:name" for the skills of Claude plugins that node reported (not the
// repo and unmanaged skills in the config dir, which are plain names).
func (h *Hub) disallowedSkills(nodeID string) []string {
	disabled := h.settings().Skills.Disabled
	if len(disabled) == 0 {
		return nil
	}
	out := slices.Clone(disabled)
	for _, s := range h.nodeSkills(nodeID) {
		own := s.Source == "" || s.Source == "user" || s.Source == "repo" || s.Source == "unmanaged"
		if !own && slices.Contains(disabled, s.Name) {
			out = append(out, s.Source+":"+s.Name)
		}
	}
	return out
}

// settingsStatus is the live part of the Settings page: Jeff's reachability and how often its
// workstream pick matched the later analysis, and whether transcription is set up.
func (h *Hub) settingsStatus(ctx context.Context) map[string]any {
	s := h.settings()
	jeff := map[string]any{"url": s.Jeff.URL, "reachable": false, "ms": 0}
	if s.Jeff.URL != "" && h.gpu.enabled() {
		// A ping would load the model onto the GPU; it answers when it is loaded, and a model
		// that would not load says so.
		snap := h.gpu.Snapshot()
		jeff["on_demand"] = true
		jeff["reachable"] = snap.Errors[gpuJeff] == ""
		if e := snap.Errors[gpuJeff]; e != "" {
			jeff["error"] = clip(e, 200)
		}
	} else if s.Jeff.URL != "" {
		j := NewJeff(JeffConfig{URL: s.Jeff.URL, Timeout: settingsProbeLimit.String()})
		started := time.Now()
		err := j.Health(ctx)
		jeff["ms"] = time.Since(started).Milliseconds()
		jeff["reachable"] = err == nil
		if err != nil {
			jeff["error"] = clip(err.Error(), 200)
		}
	}
	var agree, total int
	h.db.QueryRow(
		`SELECT COUNT(*), COALESCE(SUM(analysis_agrees),0) FROM session_routing
		WHERE analysis_agrees IS NOT NULL AND workstream_source='jeff'`,
	).Scan(&total, &agree)
	jeff["accuracy"] = map[string]int{"agree": agree, "total": total}
	return map[string]any{
		"jeff":       jeff,
		"transcribe": map[string]any{"configured": h.transcribeEnabled()},
		"ai_health":  h.aiHealthState(),
	}
}

func (h *Hub) settingsPayload(ctx context.Context) map[string]any {
	names := make([]string, len(routeSkills))
	for i, o := range routeSkills {
		names[i] = o.Name
	}
	return map[string]any{
		"settings":     h.settings(),
		"defaults":     h.settingsDefaults(),
		"status":       h.settingsStatus(ctx),
		"route_skills": names,
		"skill_usage":  h.skillUsage(ctx),
	}
}

type skillUse struct {
	Count int    `json:"count"`
	Last  string `json:"last"`
}

// skillUsage sums uses per skill, keyed by the bare name the Skills tab lists.
func (h *Hub) skillUsage(ctx context.Context) map[string]skillUse {
	out := map[string]skillUse{}
	rows, err := h.db.QueryContext(ctx,
		`SELECT name,SUM(count),MAX(last_at) FROM chat_uses WHERE kind='skill' GROUP BY name`)
	if err != nil {
		return out
	}
	defer rows.Close()
	for rows.Next() {
		var name string
		var count int
		var at int64
		if rows.Scan(&name, &count, &at) != nil {
			continue
		}
		out[name] = skillUse{Count: count, Last: time.Unix(at, 0).UTC().Format(time.RFC3339)}
	}
	return out
}

func (h *Hub) settingsAPI(w http.ResponseWriter, r *http.Request) bool {
	path := strings.TrimSuffix(r.URL.Path, "/")
	if path != "/api/settings" && !strings.HasPrefix(path, "/api/settings/") {
		return false
	}
	rest := strings.TrimPrefix(strings.TrimPrefix(path, "/api/settings"), "/")
	switch {
	case rest == "" && r.Method == http.MethodGet:
		respond(w, 200, h.settingsPayload(r.Context()))
	case rest == "skills/uses" && r.Method == http.MethodGet:
		h.skillUsesAPI(w, r)
	case rest == "transcribe/test" && r.Method == http.MethodPost:
		h.transcribeTestAPI(w, r)
	case slices.Contains(settingSections, rest) &&
		(r.Method == http.MethodPut || r.Method == http.MethodDelete):
		var v any
		if r.Method == http.MethodPut {
			r.Body = http.MaxBytesReader(w, r.Body, 1<<20)
			var raw json.RawMessage
			if err := json.NewDecoder(r.Body).Decode(&raw); err != nil {
				fail(w, 400, errors.New("invalid JSON body"))
				return true
			}
			var err error
			if v, err = decodeSection(rest, h.settingsDefaults(), raw); err != nil {
				fail(w, 400, err)
				return true
			}
		}
		if err := h.saveSetting(rest, v); err != nil {
			fail(w, 500, err)
			return true
		}
		respond(w, 200, h.settingsPayload(r.Context()))
	default:
		fail(w, 404, errors.New("no such setting"))
	}
	return true
}

// pruneChatLog deletes chat log rows (and their role history) older than chat_log_days. It runs
// at most once a day unless forced, and does nothing when entries are kept forever. It takes no
// hub lock.
func (h *Hub) pruneChatLog(force bool) error {
	days := h.settings().Chats.ChatLogDays
	if days <= 0 {
		return nil
	}
	nowUnix := time.Now().Unix()
	if last := h.lastChatPrune.Load(); !force && nowUnix-last < 24*3600 {
		return nil
	}
	cutoff := time.Now().UTC().AddDate(0, 0, -days).Format(time.RFC3339)
	if _, err := h.db.Exec(
		`DELETE FROM session_role_log WHERE session_id IN
		(SELECT session_id FROM chat_log WHERE ended_at < ?)`, cutoff,
	); err != nil {
		return err
	}
	if _, err := h.db.Exec("DELETE FROM chat_log WHERE ended_at < ?", cutoff); err != nil {
		return err
	}
	h.lastChatPrune.Store(nowUnix)
	return nil
}

// cleanSkills drops blank names and caps what a node reports.
func cleanSkills(in []proto.Skill) []proto.Skill {
	out := make([]proto.Skill, 0, len(in))
	for _, s := range in {
		if s.Name == "" || len(out) >= 300 {
			continue
		}
		s.Name, s.Description = clipPlain(s.Name, 100), clipPlain(s.Description, 300)
		if s.Source == "" {
			s.Source = "user"
		}
		out = append(out, s)
	}
	return out
}

// nodeSkills are the skills a node last reported.
func (h *Hub) nodeSkills(nodeID string) []proto.Skill {
	var raw string
	if h.db.QueryRow("SELECT skills FROM nodes WHERE id=?", nodeID).Scan(&raw) != nil {
		return nil
	}
	var out []proto.Skill
	json.Unmarshal([]byte(raw), &out)
	return out
}

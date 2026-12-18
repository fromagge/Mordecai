package hub

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"log/slog"
	"regexp"
	"sort"
	"strings"
	"time"

	"github.com/example/switchboard/internal/proto"
)

// Routing picks a role, workstream and skill for a new chat with the folder rule and Jeff, the
// local classifier. It never blocks a chat for long and never fails one: no answer in time
// means the chat starts exactly as it did before routing existed.

const (
	routeBudget        = 1500 * time.Millisecond // all of a chat's routing together
	routeLoadCap       = 6 * time.Second         // the same with a model load before it
	routeRoleMin       = 0.70
	routeWorkstreamMin = 0.70
	routeSkillMin      = 0.50
	routeMessageMax    = 1500 // runes of the first message shown to Jeff (prompts cap at 1024 tokens)
	routeNone          = "none"
	routeNew           = "new"

	routeRoleAsk       = "Which role should handle this new chat?"
	routeWorkstreamAsk = "Which workstream does this new chat belong to?"
	routeSkillAsk      = "Which one skill would most help with this message?"
	routeNoneRole      = "Personal errands, shopping, product research, cooking, recipes, writing " +
		"letters, spreadsheets or general questions unrelated to the project's software."
	routeNoneSkill = "No skill clearly helps: shopping, research, quick questions or plain code changes."
	routeNewDesc   = "none of these; a different repo, product or topic than every option listed."
)

// jeffChooser is what routing needs from Jeff; tests swap in a fake.
type jeffChooser interface {
	Choose(
		ctx context.Context,
		state []JeffPair,
		ask string,
		opts []JeffOption,
	) ([]JeffChoice, error)
}

// routeSkills are the skills sessions can use, with the one-line reasons Jeff was tuned on.
// Kept in step with the skills installed on the nodes.
var routeSkills = []JeffOption{
	{"brainstorming", "shape a new feature or idea before building"},
	{"systematic-debugging", "find the root cause of a bug or failure"},
	{"test-driven-development", "write tests first for a feature or bugfix"},
	{"verification-before-completion", "prove work is done before claiming it"},
	{"impeccable", "design, critique or polish a UI"},
	{"frontend-design", "visual and typography direction for new UI"},
	{"dataviz", "charts, graphs, dashboards"},
	{"docs", "write a document: letter, report, guide"},
	{"xlsx", "create or edit spreadsheets / csv"},
	{"pdf", "read or produce PDF files"},
	{"claude-api", "build with the Claude API / model choice"},
	{"caveman", "very terse replies on request"},
}

// routeSkillsExtra are short reasons for skills only some nodes have. Unlike routeSkills they
// are offered only when the chat's node reports the skill.
var routeSkillsExtra = []JeffOption{
	{"demo-video", "turn a screen recording or web app into a promo video"},
	{"dimensional-drawing", "spec sheet or dimensioned drawing of a component or product"},
	{"gsap", "sequenced web animation with GSAP"},
	{"writing-plans", "write a step-by-step plan for a multi-step task"},
	{"requesting-code-review", "review finished work before merging"},
}

// sessionRouting is one chat's picks, as stored in session_routing and chat_log.routing.
type sessionRouting struct {
	RoleID             string  `json:"role_id"`
	RolePick           string  `json:"role_pick"`
	RoleConf           float64 `json:"role_conf"`
	WorkstreamID       string  `json:"workstream_id"`
	WorkstreamPick     string  `json:"workstream_pick"`
	WorkstreamConf     float64 `json:"workstream_conf"`
	WorkstreamSource   string  `json:"workstream_source"` // folder | jeff | none
	SkillPick          string  `json:"skill_pick"`
	SkillConf          float64 `json:"skill_conf"`
	JeffMS             int64   `json:"jeff_ms"`
	AnalysisWorkstream string  `json:"analysis_workstream"`
	AnalysisAgrees     *bool   `json:"analysis_agrees"`
}

// routeOutcome is what the chat start applies.
type routeOutcome struct {
	WorkstreamID string
	RoleID       string
	SkillHint    string
	ModelTier    string // "haiku" or "opus" from the personal router; "" keeps the default
	Rec          sessionRouting
	Record       bool // worth a session_routing row
}

var atlOrigin = regexp.MustCompile(`\?atlOrigin=\S+`)

// routeMessage trims the first message to what Jeff can take in.
func routeMessage(msg string) string {
	msg = atlOrigin.ReplaceAllString(msg, "")
	if r := []rune(msg); len(r) > routeMessageMax {
		msg = string(r[:routeMessageMax])
	}
	return msg
}

var whatWorkIs = regexp.MustCompile(`(?s)## What this work is\s*\n(.+?)(?:\n## |\z)`)

// workstreamBlurb describes a workstream to Jeff: its description (else the digest's "What this
// work is" paragraph) and the names of its folders.
func workstreamBlurb(w Workstream) string {
	// A description (written by the user or learned) wins; the digest paragraph is the fallback.
	text := strings.Join(strings.Fields(w.Description), " ")
	if text == "" {
		if m := whatWorkIs.FindStringSubmatch(w.DigestMD); m != nil {
			text = strings.Join(strings.Fields(m[1]), " ")
		}
	}
	text = clipPlain(text, 400)
	if text == "" {
		text = "Work on " + w.Name + "."
	}
	seen := map[string]bool{}
	var folders []string
	for _, p := range w.MatchPaths {
		f := p[strings.LastIndex(strings.TrimRight(p, "/"), "/")+1:]
		f = strings.TrimRight(f, "/")
		if f != "" && !seen[f] {
			seen[f] = true
			folders = append(folders, f)
		}
	}
	sort.Strings(folders)
	if f := clipPlain(strings.Join(folders, ", "), 160); f != "" {
		text += " Folders: " + f + "."
	}
	return text
}

func clipPlain(s string, n int) string {
	if r := []rune(s); len(r) > n {
		return string(r[:n])
	}
	return s
}

func isGeneralist(r Role) bool { return strings.EqualFold(r.Name, generalistName) }

func best(c []JeffChoice) JeffChoice {
	out := c[0]
	for _, x := range c[1:] {
		if x.P > out.P {
			out = x
		}
	}
	return out
}

// routeChat decides routing for a new chat. folderWS is the workstream the folder rule already
// found ("" if none). wantRole and wantWorkstream say whether the UI left them for us. It does no
// database writes and holds no lock.
func (h *Hub) routeChat(
	ctx context.Context, p Project, cwd, prompt, folderWS string, wantRole, wantWorkstream bool,
) (out routeOutcome) {
	out = routeOutcome{WorkstreamID: folderWS, Rec: sessionRouting{WorkstreamSource: "none"}}
	if folderWS != "" {
		out.Rec.WorkstreamID = folderWS
		out.Rec.WorkstreamSource = "folder"
		out.Record = wantWorkstream
	}
	jeff := h.jeffClient()
	cfg := h.settings()
	picks := cfg.Jeff
	if jeff == nil || strings.TrimSpace(prompt) == "" ||
		(!picks.PickWorkstream && !picks.PickRole && !picks.PickSkill) {
		return out
	}
	wantWorkstream = wantWorkstream && picks.PickWorkstream
	wantRole = wantRole && picks.PickRole
	var skillChoices []routeSkillChoice
	var skillOpts []JeffOption
	hints := map[string]string{}
	if picks.PickSkill {
		skillChoices = h.nodeRouteSkills(ctx, p.NodeID, cfg.Skills.Disabled)
		for _, c := range skillChoices {
			skillOpts = append(skillOpts, c.JeffOption)
			hints[c.Name] = c.Hint
		}
	}
	roles, err := h.roles(p.ID)
	if err != nil {
		return out
	}
	var wss []Workstream
	if wantWorkstream && folderWS == "" {
		if wss, err = h.workstreams(p.ID); err != nil {
			return out
		}
	}
	// Jeff only answers when the GPU is free right now; work chats never wait for it. Loading
	// the model comes on top of the budget, up to routeLoadCap in all.
	ctx, capCancel := context.WithTimeout(ctx, routeLoadCap)
	defer capCancel()
	unavailable := func(what string, err error) {
		if h.aiHealth.allowRouteWarn(what) {
			slog.Warn("routing: no answer, starting without it", "step", what, "error", err)
		}
	}
	route := func(ctx context.Context) error {
		ctx, cancel := context.WithTimeout(ctx, routeBudget)
		defer cancel()
		started := time.Now()
		defer func() { out.Rec.JeffMS = time.Since(started).Milliseconds() }()
		msg := routeMessage(prompt)
		state := []JeffPair{{"project", p.Name}, {"message", msg}}

		var generalist *Role
		for i := range roles {
			if roles[i].Enabled && isGeneralist(roles[i]) {
				generalist = &roles[i]
			}
		}

		// Workstream: the folder rule has won already, otherwise ask Jeff.
		if wantWorkstream && folderWS == "" && len(wss) > 0 {
			opts := make([]JeffOption, 0, len(wss)+1)
			for _, w := range wss {
				opts = append(opts, JeffOption{w.Name, workstreamBlurb(w)})
			}
			opts = append(opts, JeffOption{routeNew, routeNewDesc})
			st := []JeffPair{{"project", p.Name}, {"folder", cwd}, {"message", msg}}
			c, err := jeff.Choose(ctx, st, routeWorkstreamAsk, opts)
			if err != nil {
				unavailable("workstream", err)
				return nil
			}
			top := best(c)
			out.Record = true
			out.Rec.WorkstreamPick, out.Rec.WorkstreamConf = top.Name, top.P
			if top.Name != routeNew && top.P >= routeWorkstreamMin {
				for _, w := range wss {
					if w.Name == top.Name {
						out.WorkstreamID = w.ID
						out.Rec.WorkstreamID = w.ID
						out.Rec.WorkstreamSource = "jeff"
					}
				}
			}
		}

		// Role among the enabled ones, plus "none" for the Generalist.
		if wantRole {
			var opts []JeffOption
			byName := map[string]Role{}
			for _, r := range roles {
				if !r.Enabled || isGeneralist(r) {
					continue
				}
				desc := firstNonEmptyString(r.Description, clipPlain(r.InstructionsMD, 200), r.Name)
				opts = append(opts, JeffOption{r.Name, desc})
				byName[r.Name] = r
			}
			if len(opts) > 0 {
				none := routeNoneRole
				if generalist != nil {
					none = firstNonEmptyString(generalist.Description, none)
				}
				opts = append(opts, JeffOption{routeNone, none})
				c, err := jeff.Choose(ctx, state, routeRoleAsk, opts)
				if err != nil {
					unavailable("role", err)
					return nil
				}
				top := best(c)
				out.Record = true
				out.Rec.RolePick, out.Rec.RoleConf = top.Name, top.P
				switch {
				case top.P < routeRoleMin:
					out.RoleID = lowConfidenceRole(roles, generalist, out.WorkstreamID)
				case top.Name == routeNone:
					if generalist != nil {
						out.RoleID = generalist.ID
					}
				default:
					out.RoleID = byName[top.Name].ID
				}
				out.Rec.RoleID = out.RoleID
			}
		}

		// Skill: one line appended to the system prompt.
		if !picks.PickSkill || len(skillOpts) == 0 {
			return nil
		}
		opts := append(skillOpts, JeffOption{routeNone, routeNoneSkill})
		c, err := jeff.Choose(ctx, state, routeSkillAsk, opts)
		if err != nil {
			unavailable("skill", err)
			return nil
		}
		top := best(c)
		out.Record = true
		out.Rec.SkillPick, out.Rec.SkillConf = top.Name, top.P
		if top.Name != routeNone && top.P >= routeSkillMin {
			out.SkillHint = fmt.Sprintf("Skill hint: consider the %s skill.", hints[top.Name])
		}
		return nil
	}
	if err := h.gpu.TryRun(ctx, gpuJeff, "", route); err != nil && !errors.Is(err, errGPUBusy) {
		unavailable("load", err)
	}
	return out
}

// lowConfidenceRole is the role when Jeff is unsure: leave it to the project default or a role
// tied to the workstream, and only fall to the Generalist when neither exists.
func lowConfidenceRole(roles []Role, generalist *Role, workstreamID string) string {
	if generalist == nil {
		return ""
	}
	for _, r := range roles {
		if !r.Enabled || r.ID == generalist.ID {
			continue
		}
		if r.IsProjectDefault {
			return ""
		}
		for _, id := range r.WorkstreamIDs {
			if id != "" && id == workstreamID {
				return ""
			}
		}
	}
	return generalist.ID
}

// saveRouting stores a chat's picks. The session row exists already.
func (h *Hub) saveRouting(sessionID string, r sessionRouting) error {
	_, err := h.execMetadata(
		false,
		sessionID,
		`INSERT OR REPLACE INTO session_routing(session_id,role_id,role_pick,role_conf,workstream_id,
			workstream_pick,workstream_conf,workstream_source,skill_pick,skill_conf,jeff_ms,created_at)
		VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,
		sessionID,
		r.RoleID,
		r.RolePick,
		r.RoleConf,
		r.WorkstreamID,
		r.WorkstreamPick,
		r.WorkstreamConf,
		r.WorkstreamSource,
		r.SkillPick,
		r.SkillConf,
		r.JeffMS,
		now(),
	)
	return err
}

// recordAnalysisAgreement notes which workstream the analysis chose and whether it is the one
// routing picked. Chats routing left unfiled have nothing to agree with (NULL).
func recordAnalysisAgreement(tx *sql.Tx, sessionID, workstreamID string) error {
	_, err := tx.Exec(
		`UPDATE session_routing SET analysis_workstream=?,
			analysis_agrees=CASE WHEN workstream_id='' OR ?='' THEN NULL
				WHEN workstream_id=? THEN 1 ELSE 0 END
		WHERE session_id=?`,
		workstreamID, workstreamID, workstreamID, sessionID,
	)
	return err
}

// routingJSON reads a chat's routing row as JSON for chat_log; "{}" if it has none.
func routingJSON(tx *sql.Tx, sessionID string) (string, error) {
	var r sessionRouting
	var agrees sql.NullBool
	err := tx.QueryRow(
		`SELECT role_id,role_pick,role_conf,workstream_id,workstream_pick,workstream_conf,
			workstream_source,skill_pick,skill_conf,jeff_ms,analysis_workstream,analysis_agrees
		FROM session_routing WHERE session_id=?`, sessionID,
	).Scan(&r.RoleID, &r.RolePick, &r.RoleConf, &r.WorkstreamID, &r.WorkstreamPick,
		&r.WorkstreamConf, &r.WorkstreamSource, &r.SkillPick, &r.SkillConf, &r.JeffMS,
		&r.AnalysisWorkstream, &agrees)
	if err == sql.ErrNoRows {
		return "{}", nil
	}
	if err != nil {
		return "", err
	}
	if agrees.Valid {
		r.AnalysisAgrees = &agrees.Bool
	}
	return string(proto.Raw(r)), nil
}

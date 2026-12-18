package hub

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"sync"
	"testing"
	"time"
)

// fakeJeff answers each question with a canned pick and confidence, or an error.
type fakeJeff struct {
	mu    sync.Mutex
	picks map[string]JeffChoice // keyed by the question
	err   error
	block bool
	asked []string
	opts  map[string][]JeffOption
}

func (f *fakeJeff) Choose(
	ctx context.Context, state []JeffPair, ask string, opts []JeffOption,
) ([]JeffChoice, error) {
	f.mu.Lock()
	f.asked = append(f.asked, ask)
	if f.opts == nil {
		f.opts = map[string][]JeffOption{}
	}
	f.opts[ask] = opts
	f.mu.Unlock()
	if f.block {
		<-ctx.Done()
		return nil, fmt.Errorf("%w: %v", ErrJeffUnavailable, ctx.Err())
	}
	if f.err != nil {
		return nil, f.err
	}
	pick := f.picks[ask]
	out := make([]JeffChoice, len(opts))
	for i, o := range opts {
		out[i] = JeffChoice{o.Name, (1 - pick.P) / float64(len(opts))}
		if o.Name == pick.Name {
			out[i].P = pick.P
		}
	}
	return out, nil
}

func (f *fakeJeff) askedAbout(ask string) bool {
	for _, a := range f.asked {
		if a == ask {
			return true
		}
	}
	return false
}

type routeRig struct {
	h *Hub
	p Project
	f *fakeJeff
}

func newRouteRig(t *testing.T) *routeRig {
	h, _, _ := testHub(t)
	seedMemoryProject(t, h)
	metadataExec(
		t,
		h.db,
		`INSERT INTO roles(id,project_id,name,description,instructions_md,source,enabled,created_at,updated_at)
		VALUES('rb','p','Builder','write backend code','x','user',1,'',''),
		('rr','p','Reviewer','review pull requests','x','user',1,'','')`,
	)
	if _, err := h.saveWorkstream(Workstream{ProjectID: "p", Name: "Mobile",
		MatchPaths: []string{"/repos/mobile"}}); err != nil {
		t.Fatal(err)
	}
	metadataExec(t, h.db, "UPDATE workstreams SET digest_md=? WHERE name='Mobile'",
		"# D\n## What this work is\nThe phone app.\n## Other\nx")
	p, err := h.project("p")
	if err != nil {
		t.Fatal(err)
	}
	f := &fakeJeff{picks: map[string]JeffChoice{}}
	h.jeff = f
	return &routeRig{h, p, f}
}

func (r *routeRig) wsID(t *testing.T, name string) string {
	ws, _ := r.h.workstreams("p")
	for _, w := range ws {
		if w.Name == name {
			return w.ID
		}
	}
	t.Fatalf("no workstream %s", name)
	return ""
}

func TestRouteFolderRuleWins(t *testing.T) {
	r := newRouteRig(t)
	backend := r.wsID(t, "Backend")
	r.f.picks[routeWorkstreamAsk] = JeffChoice{"Mobile", 0.99}
	out := r.h.routeChat(
		context.Background(), r.p, "/repos/backend", "fix it", backend, true, true)
	if out.WorkstreamID != backend || out.Rec.WorkstreamSource != "folder" || !out.Record {
		t.Fatalf("%+v", out)
	}
	if r.f.askedAbout(routeWorkstreamAsk) {
		t.Fatal("asked Jeff for a workstream the folder rule had found")
	}
}

func TestRouteJeffWorkstreamThresholds(t *testing.T) {
	r := newRouteRig(t)
	mobile := r.wsID(t, "Mobile")
	run := func(name string, conf float64) routeOutcome {
		r.f.picks[routeWorkstreamAsk] = JeffChoice{name, conf}
		return r.h.routeChat(context.Background(), r.p, "/tmp", "the app", "", true, true)
	}
	if o := run("Mobile", 0.9); o.WorkstreamID != mobile || o.Rec.WorkstreamSource != "jeff" {
		t.Fatalf("confident: %+v", o)
	}
	if o := run("Mobile", 0.6); o.WorkstreamID != "" || o.Rec.WorkstreamSource != "none" ||
		o.Rec.WorkstreamPick != "Mobile" || !o.Record {
		t.Fatalf("low confidence: %+v", o)
	}
	if o := run("new", 0.95); o.WorkstreamID != "" || o.Rec.WorkstreamPick != "new" {
		t.Fatalf("new: %+v", o)
	}
	menu := r.f.opts[routeWorkstreamAsk]
	if len(menu) != 3 || menu[2].Name != "new" ||
		!strings.Contains(menu[1].Description, "phone app") ||
		!strings.Contains(menu[1].Description, "Folders: mobile.") {
		t.Fatalf("menu: %+v", menu)
	}
}

func TestRouteRoleAndGeneralist(t *testing.T) {
	r := newRouteRig(t)
	run := func(name string, conf float64) routeOutcome {
		r.f.picks[routeRoleAsk] = JeffChoice{name, conf}
		return r.h.routeChat(context.Background(), r.p, "/tmp", "hello", "", true, false)
	}
	if o := run("Reviewer", 0.8); o.RoleID != "rr" || o.Rec.RoleID != "rr" {
		t.Fatalf("pick: %+v", o)
	}
	if o := run("none", 0.9); o.RoleID != "" {
		t.Fatalf("none without a Generalist should leave the role: %+v", o)
	}
	if made, err := r.h.ensureGeneralist("p"); err != nil || !made {
		t.Fatalf("seed: %v %v", made, err)
	}
	var gen string
	r.h.db.QueryRow("SELECT id FROM roles WHERE project_id='p' AND name='Generalist'").Scan(&gen)
	if o := run("none", 0.9); o.RoleID != gen {
		t.Fatalf("none -> Generalist: %+v", o)
	}
	for _, o := range r.f.opts[routeRoleAsk] {
		if o.Name == generalistName {
			t.Fatal("Generalist listed next to none")
		}
	}
	// Low confidence: Generalist only when no default role and no workstream role exist.
	if o := run("Builder", 0.4); o.RoleID != gen {
		t.Fatalf("low confidence, no default: %+v", o)
	}
	metadataExec(t, r.h.db, "UPDATE roles SET is_project_default=1 WHERE id='rb'")
	if o := run("Builder", 0.4); o.RoleID != "" {
		t.Fatalf("low confidence with a default role: %+v", o)
	}
}

func TestRouteSkillHint(t *testing.T) {
	r := newRouteRig(t)
	r.f.picks[routeSkillAsk] = JeffChoice{"xlsx", 0.8}
	o := r.h.routeChat(context.Background(), r.p, "/tmp", "a sheet", "", false, false)
	if o.SkillHint != "Skill hint: consider the xlsx skill." || o.Rec.SkillPick != "xlsx" {
		t.Fatalf("%+v", o)
	}
	r.f.picks[routeSkillAsk] = JeffChoice{"xlsx", 0.4}
	if o = r.h.routeChat(context.Background(), r.p, "/tmp", "a sheet", "", false, false); o.SkillHint != "" {
		t.Fatalf("hint below 0.5: %+v", o)
	}
	r.f.picks[routeSkillAsk] = JeffChoice{"none", 0.9}
	if o = r.h.routeChat(context.Background(), r.p, "/tmp", "a sheet", "", false, false); o.SkillHint != "" {
		t.Fatalf("hint for none: %+v", o)
	}
}

func TestRouteExplicitChoicesAreRespected(t *testing.T) {
	r := newRouteRig(t)
	r.f.picks[routeRoleAsk] = JeffChoice{"Reviewer", 0.9}
	r.f.picks[routeWorkstreamAsk] = JeffChoice{"Mobile", 0.9}
	o := r.h.routeChat(context.Background(), r.p, "/tmp", "x", "", false, false)
	if r.f.askedAbout(routeRoleAsk) || r.f.askedAbout(routeWorkstreamAsk) ||
		o.RoleID != "" || o.WorkstreamID != "" {
		t.Fatalf("asked=%v out=%+v", r.f.asked, o)
	}
}

func TestRouteUnavailableFallsBack(t *testing.T) {
	r := newRouteRig(t)
	r.f.err = fmt.Errorf("%w: down", ErrJeffUnavailable)
	o := r.h.routeChat(context.Background(), r.p, "/tmp", "hello", "", true, true)
	if o.Record || o.RoleID != "" || o.WorkstreamID != "" || o.SkillHint != "" {
		t.Fatalf("%+v", o)
	}
	if len(r.f.asked) != 1 {
		t.Fatalf("kept asking a dead server: %v", r.f.asked)
	}
	// The folder rule still stands without Jeff, and is recorded.
	o = r.h.routeChat(context.Background(), r.p, "/repos/backend", "hello", "ws1", true, true)
	if o.WorkstreamID != "ws1" || !o.Record || o.Rec.WorkstreamSource != "folder" {
		t.Fatalf("folder only: %+v", o)
	}
	r.h.jeff = nil
	if o = r.h.routeChat(context.Background(), r.p, "/tmp", "hello", "", true, true); o.Record {
		t.Fatalf("routing off: %+v", o)
	}
}

func TestRouteTimeoutDoesNotBlockChatStart(t *testing.T) {
	r := newRouteRig(t)
	r.f.block = true
	start := time.Now()
	o := r.h.routeChat(context.Background(), r.p, "/tmp", "hello", "", true, true)
	if d := time.Since(start); d > routeBudget+500*time.Millisecond {
		t.Fatalf("routing took %v", d)
	}
	if o.Record || o.RoleID != "" || o.SkillHint != "" {
		t.Fatalf("%+v", o)
	}
}

func TestRouteMessageTrim(t *testing.T) {
	got := routeMessage("see https://x.atlassian.net/browse/A-1?atlOrigin=abc123 now " +
		strings.Repeat("é", 2000))
	if strings.Contains(got, "atlOrigin") || len([]rune(got)) != routeMessageMax {
		t.Fatalf("len %d: %.80s", len([]rune(got)), got)
	}
}

func TestGeneralistSeedingIsIdempotent(t *testing.T) {
	h, _, _ := testHub(t)
	if made, err := h.ensureGeneralist(personalProjectID); err != nil || made {
		t.Fatalf("missing project: %v %v", made, err)
	}
	metadataExec(t, h.db, `INSERT INTO projects(id,name,node_id,default_agent)
		VALUES(?,'Personal','laptop','team')`, personalProjectID)
	h.seedGeneralists()
	h.seedGeneralists()
	roles, _ := h.roles(personalProjectID)
	if len(roles) != 1 || roles[0].Name != generalistName || roles[0].Source != "generated" ||
		!roles[0].Enabled || !strings.Contains(roles[0].Description, "MercadoLibre") {
		t.Fatalf("%+v", roles)
	}
	// A disabled or edited Generalist is left alone.
	metadataExec(t, h.db, "UPDATE roles SET enabled=0, description='mine' WHERE id=?", roles[0].ID)
	h.seedGeneralists()
	roles, _ = h.roles(personalProjectID)
	if len(roles) != 1 || roles[0].Enabled || roles[0].Description != "mine" {
		t.Fatalf("%+v", roles)
	}
}

func TestRoutingAgreementAndChatLogCopy(t *testing.T) {
	h, _, _ := testHub(t)
	s := seedChatLog(t, h)
	if err := h.saveRouting(s.ID, sessionRouting{
		RoleID: "r1", RolePick: "Reviewer", RoleConf: 0.8, WorkstreamID: s.WorkstreamID,
		WorkstreamPick: "Backend", WorkstreamConf: 0.9, WorkstreamSource: "jeff",
		SkillPick: "docs", SkillConf: 0.6, JeffMS: 120,
	}); err != nil {
		t.Fatal(err)
	}
	agree := func(ws string) (string, *bool) {
		tx, _ := h.db.Begin()
		if err := recordAnalysisAgreement(tx, s.ID, ws); err != nil {
			t.Fatal(err)
		}
		tx.Commit()
		var got string
		var a *bool
		var n *int
		h.db.QueryRow("SELECT analysis_workstream,analysis_agrees FROM session_routing WHERE session_id=?",
			s.ID).
			Scan(&got, &n)
		if n != nil {
			b := *n == 1
			a = &b
		}
		return got, a
	}
	if ws, a := agree("other-ws"); ws != "other-ws" || a == nil || *a {
		t.Fatalf("disagree: %q %v", ws, a)
	}
	if ws, a := agree(s.WorkstreamID); ws != s.WorkstreamID || a == nil || !*a {
		t.Fatalf("agree: %q %v", ws, a)
	}
	if _, a := agree(""); a != nil {
		t.Fatal("empty analysis workstream should be NULL")
	}
	agree(s.WorkstreamID)
	if err := h.deleteSession(context.Background(), s.ID, true); err != nil {
		t.Fatal(err)
	}
	var got sessionRouting
	if err := json.Unmarshal(chatLogOf(t, h, s.ID).Routing, &got); err != nil {
		t.Fatal(err)
	}
	if got.RolePick != "Reviewer" || got.WorkstreamSource != "jeff" || got.SkillPick != "docs" ||
		got.JeffMS != 120 || got.AnalysisAgrees == nil || !*got.AnalysisAgrees {
		t.Fatalf("chat_log.routing: %+v", got)
	}
	var n int
	h.db.QueryRow("SELECT count(*) FROM session_routing").Scan(&n)
	if n != 0 {
		t.Fatal("routing row outlived the chat")
	}
}

func TestChatWithoutRoutingLogsEmptyObject(t *testing.T) {
	h, _, _ := testHub(t)
	s := seedChatLog(t, h)
	if err := h.deleteSession(context.Background(), s.ID, true); err != nil {
		t.Fatal(err)
	}
	if got := string(chatLogOf(t, h, s.ID).Routing); got != "{}" {
		t.Fatalf("routing %s", got)
	}
}

func TestOpenChatAppliesRouting(t *testing.T) {
	r := newRouteRig(t)
	r.f.picks[routeRoleAsk] = JeffChoice{"Reviewer", 0.9}
	r.f.picks[routeWorkstreamAsk] = JeffChoice{"Mobile", 0.9}
	r.f.picks[routeSkillAsk] = JeffChoice{"docs", 0.8}
	// No node is connected, so the start itself fails; the chat row and routing are already in.
	r.h.openChat(context.Background(), chatRequest{
		ProjectID: "p", Cwd: "/tmp", Prompt: "write a letter", Agent: "team",
	})
	var id, role, ws, appendix string
	if err := r.h.db.QueryRow(
		"SELECT id,role_id,workstream_id,system_append FROM sessions WHERE project_id='p' AND id<>'chat'",
	).Scan(&id, &role, &ws, &appendix); err != nil {
		t.Fatal(err)
	}
	if role != "rr" || ws != r.wsID(t, "Mobile") ||
		!strings.Contains(appendix, "Skill hint: consider the docs skill.") {
		t.Fatalf("role=%q ws=%q append=%q", role, ws, appendix)
	}
	var pick, by string
	r.h.db.QueryRow("SELECT role_pick FROM session_routing WHERE session_id=?", id).Scan(&pick)
	r.h.db.QueryRow("SELECT by FROM session_role_log WHERE session_id=?", id).Scan(&by)
	if pick != "Reviewer" || by != "jeff" {
		t.Fatalf("pick=%q by=%q", pick, by)
	}
	// An explicit role is kept and Jeff is not asked for one.
	r.f.asked = nil
	r.h.openChat(context.Background(), chatRequest{
		ProjectID: "p", Cwd: "/tmp", Prompt: "hi", Agent: "team", RoleID: "rb",
	})
	if r.f.askedAbout(routeRoleAsk) {
		t.Fatal("asked for a role the UI had set")
	}
}

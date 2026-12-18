package hub

import (
	"encoding/json"
	"fmt"
	"strings"
	"sync"
	"testing"
	"time"
)

type learnRig struct {
	h     *Hub
	mu    sync.Mutex
	calls []string
	free  []bool
	reply string
}

func newLearnRig(t *testing.T) *learnRig {
	h, _, _ := testHub(t)
	seedMemoryProject(t, h)
	r := &learnRig{h: h, reply: `{"roles":[],"workstreams":[],"keywords":[]}`}
	h.learnCall = func(p Project, input string) (json.RawMessage, error) {
		free := h.mu.TryLock()
		if free {
			h.mu.Unlock()
		}
		r.mu.Lock()
		defer r.mu.Unlock()
		r.calls = append(r.calls, input)
		r.free = append(r.free, free)
		return json.RawMessage(r.reply), nil
	}
	metadataExec(
		t,
		h.db,
		`INSERT INTO roles(id,project_id,name,description,instructions_md,source,enabled,created_at,updated_at)
		VALUES('rb','p','Builder','write backend code','x','user',1,'',''),
		('rr','p','Reviewer','review pull requests','x','generated',1,'','')`,
	)
	if _, err := h.ensureGeneralist("p"); err != nil {
		t.Fatal(err)
	}
	return r
}

// pile adds n live chats routed to the Generalist.
func (r *learnRig) pile(t *testing.T, from, n int) {
	t.Helper()
	var gen string
	r.h.db.QueryRow("SELECT id FROM roles WHERE project_id='p' AND name=?", generalistName).
		Scan(&gen)
	for i := from; i < from+n; i++ {
		id := fmt.Sprintf("pile%d", i)
		metadataExec(t, r.h.db,
			`INSERT INTO sessions(id,project_id,node_id,agent,cwd,title,status,created_at)
			VALUES(?,?,?,?,?,?,?,?)`,
			id, "p", "laptop", "team", "/x", fmt.Sprintf("Buy a kettle %d", i), "sleeping",
			fmt.Sprintf("2026-01-%02dT00:00:00Z", i%28+1))
		metadataExec(
			t,
			r.h.db,
			`INSERT INTO session_events(session_id,seq,json) VALUES(?,1,?)`,
			id,
			fmt.Sprintf(`{"type":"user","message":{"role":"user","content":"which kettle %d"}}`, i),
		)
		metadataExec(t, r.h.db,
			`INSERT INTO session_routing(session_id,role_id,role_pick,role_conf,created_at)
			VALUES(?,?,'none',0.9,'')`, id, gen)
	}
}

func (r *learnRig) count(t *testing.T, q string, args ...any) int {
	t.Helper()
	var n int
	if err := r.h.db.QueryRow(q, args...).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n
}

func TestLearnThreshold(t *testing.T) {
	r := newLearnRig(t)
	r.pile(t, 1, 4)
	if ids, _ := r.h.pileProjects(); len(ids) != 0 {
		t.Fatalf("4 items triggered: %v", ids)
	}
	r.h.maybeLearn("p")
	if len(r.calls) != 0 {
		t.Fatal("called under the threshold")
	}
	r.pile(t, 5, 1)
	if ids, _ := r.h.pileProjects(); len(ids) != 1 || ids[0] != "p" {
		t.Fatalf("projects: %v", ids)
	}
	r.h.maybeLearn("p")
	if len(r.calls) != 1 || !r.free[0] {
		t.Fatalf("calls=%d free=%v", len(r.calls), r.free)
	}
	in := r.calls[0]
	for _, want := range []string{"Buy a kettle 3", "which kettle 3", "role=none (0.90)",
		"- Builder: write backend code", "- Backend:"} {
		if !strings.Contains(in, want) {
			t.Errorf("input lacks %q:\n%s", want, in)
		}
	}
}

func TestLearnPileKinds(t *testing.T) {
	r := newLearnRig(t)
	r.pile(t, 1, 1) // generalist
	s := func(id, role string, rc float64, ws string, wc float64, agrees any) {
		metadataExec(
			t,
			r.h.db,
			"INSERT INTO sessions(id,project_id,node_id,agent,cwd,title,status) VALUES(?,'p','laptop','team','/x','t','sleeping')",
			id,
		)
		metadataExec(
			t,
			r.h.db,
			`INSERT INTO session_routing(session_id,role_pick,role_conf,workstream_pick,workstream_conf,analysis_agrees)
			VALUES(?,?,?,?,?,?)`,
			id,
			role,
			rc,
			ws,
			wc,
			agrees,
		)
	}
	s("ok", "Builder", 0.95, "Backend", 0.9, 1)     // clean
	s("low", "Builder", 0.5, "", 0, nil)            // low role confidence
	s("new", "Builder", 0.9, "new", 0.8, nil)       // new workstream
	s("dis", "Builder", 0.9, "Backend", 0.9, 0)     // analysis disagreed
	s("lowws", "Builder", 0.9, "Backend", 0.4, nil) // low workstream confidence
	metadataExec(t, r.h.db,
		`INSERT INTO chat_log(session_id,project_id,ended_at,end_kind,title,first_message,routing)
		VALUES('gone','p','2026-01-01','delete','Old chat','old first','{"role_pick":"Builder","role_conf":0.9,"workstream_pick":"Backend","workstream_conf":0.9,"analysis_agrees":false}'),
		('goneok','p','2026-01-01','delete','Fine','x','{"role_pick":"Builder","role_conf":0.9,"analysis_agrees":true}')`)
	items, err := r.h.pileItems("p")
	if err != nil {
		t.Fatal(err)
	}
	got := map[string]string{}
	for _, it := range items {
		got[it.ID] = it.FirstMessage
	}
	if len(got) != 6 || got["ok"] != "" && false {
		t.Fatalf("pile: %v", got)
	}
	for _, id := range []string{"pile1", "low", "new", "dis", "lowws", "gone"} {
		if _, ok := got[id]; !ok {
			t.Errorf("%s missing from pile", id)
		}
	}
	if got["gone"] != "old first" || got["pile1"] != "which kettle 1" {
		t.Fatalf("first messages: %v", got)
	}
}

func TestLearnCapsAndReviewed(t *testing.T) {
	r := newLearnRig(t)
	r.pile(t, 1, 6)
	r.h.maybeLearn("p")
	if len(r.calls) != 1 {
		t.Fatal("first call missing")
	}
	// Reviewed items are not sent again, so a new batch needs 5 fresh ones.
	if n := r.count(t, "SELECT count(*) FROM learn_reviewed"); n != 6 {
		t.Fatalf("reviewed %d", n)
	}
	r.pile(t, 7, 5)
	r.h.maybeLearn("p") // same project within 24 h
	if len(r.calls) != 1 {
		t.Fatal("second call inside 24 h")
	}
	metadataExec(t, r.h.db, "UPDATE learn_runs SET at=?",
		time.Now().Add(-25*time.Hour).UTC().Format(time.RFC3339))
	r.h.maybeLearn("p")
	if len(r.calls) != 2 {
		t.Fatal("no call after 24 h")
	}
	if strings.Contains(r.calls[1], "Buy a kettle 3\n") ||
		!strings.Contains(r.calls[1], "kettle 9") {
		t.Fatalf("reviewed item re-sent or new missing:\n%s", r.calls[1])
	}
	// Weekly cap across the hub: fill 7 recent runs.
	metadataExec(t, r.h.db, "DELETE FROM learn_runs")
	for i := 0; i < learnWeekMax; i++ {
		metadataExec(t, r.h.db, "INSERT INTO learn_runs(id,project_id,at) VALUES(?,?,?)",
			fmt.Sprintf("w%d", i), fmt.Sprintf("other%d", i),
			time.Now().Add(-48*time.Hour).UTC().Format(time.RFC3339))
	}
	r.pile(t, 20, 5)
	r.h.maybeLearn("p")
	if len(r.calls) != 2 {
		t.Fatal("call past the weekly cap")
	}
}

func TestLearnSkipsWhilePaused(t *testing.T) {
	r := newLearnRig(t)
	r.pile(t, 1, 5)
	metadataExec(
		t,
		r.h.db,
		"INSERT INTO usage_pauses(node_id,agent,retry_at,message) VALUES('laptop','team',?,'limit')",
		time.Now().Add(time.Hour).UTC().Format(time.RFC3339),
	)
	r.h.maybeLearn("p")
	if len(r.calls) != 0 || r.count(t, "SELECT count(*) FROM learn_runs") != 0 {
		t.Fatal("learn call made while paused or run recorded")
	}
	metadataExec(t, r.h.db, "DELETE FROM usage_pauses")
	r.h.maybeLearn("p")
	if len(r.calls) != 1 {
		t.Fatal("no call after the pause cleared")
	}
}

func TestLearnApplies(t *testing.T) {
	r := newLearnRig(t)
	r.pile(t, 1, 5)
	r.reply = `{"roles":[
		{"name":"Shopper","description":"buying things","instructions":"Help compare products."},
		{"name":"builder","description":"dup","instructions":"x"}],
	"workstreams":[{"name":"Kitchen","folders":["/home/kitchen"]},{"name":"Backend","folders":[]}],
	"keywords":[
		{"kind":"role","name":"Builder","add":["golang","migrations"]},
		{"kind":"role","name":"Reviewer","add":["Pull Requests","code review"]},
		{"kind":"workstream","name":"Backend","add":["api"]},
		{"kind":"workstream","name":"Mine","add":["cooking"]}]}`
	metadataExec(t, r.h.db, "UPDATE workstreams SET manual=0 WHERE name='Backend'")
	metadataExec(t, r.h.db, `INSERT INTO workstreams(id,project_id,name,slug,description,manual)
		VALUES('wm','p','Mine','mine','my own words',1)`)
	r.h.maybeLearn("p")
	var mine string
	r.h.db.QueryRow("SELECT description FROM workstreams WHERE id='wm'").Scan(&mine)
	if mine != "my own words" {
		t.Fatalf("manual workstream edited: %q", mine)
	}
	props, _ := r.h.roleProposals("project_id=?", "p")
	if len(props) != 1 || props[0].Name != "Shopper" || props[0].InstructionsMD == "" {
		t.Fatalf("proposals: %+v", props)
	}
	if r.count(t, "SELECT count(*) FROM workstream_candidates WHERE name='Kitchen'") != 1 ||
		r.count(t, "SELECT count(*) FROM workstream_candidates WHERE name='Backend'") != 0 {
		t.Fatal("workstream candidates wrong")
	}
	var builder, reviewer, backend string
	r.h.db.QueryRow("SELECT description FROM roles WHERE id='rb'").Scan(&builder)
	r.h.db.QueryRow("SELECT description FROM roles WHERE id='rr'").Scan(&reviewer)
	r.h.db.QueryRow("SELECT description FROM workstreams WHERE name='Backend'").Scan(&backend)
	if builder != "write backend code" {
		t.Fatalf("user role edited: %q", builder)
	}
	if reviewer != "review pull requests\nKeywords: code review" { // "pull request" already there
		t.Fatalf("reviewer: %q", reviewer)
	}
	if backend != "Keywords: api" {
		t.Fatalf("backend: %q", backend)
	}
	if n := r.count(t,
		"SELECT count(*) FROM learn_changes WHERE kind IN ('role_keywords','workstream_keywords')"); n != 2 {
		t.Fatalf("audit rows: %d", n)
	}
	var before, after string
	r.h.db.QueryRow("SELECT before,after FROM learn_changes WHERE kind='role_keywords'").
		Scan(&before, &after)
	if before != "review pull requests" || after != reviewer {
		t.Fatalf("audit: %q -> %q", before, after)
	}
	if r.count(
		t,
		"SELECT count(*) FROM learn_changes WHERE kind IN ('role_proposed','workstream_proposed')",
	) != 2 {
		t.Fatal("proposals not audited")
	}
}

func TestFillWorkstreamDescriptions(t *testing.T) {
	r := newLearnRig(t)
	long := strings.Repeat("phone app work ", 40)
	metadataExec(t, r.h.db, "UPDATE workstreams SET digest_md=? WHERE name='Backend'",
		"# D\n## What this work is\n"+long+"\n## Other\nx")
	r.h.fillWorkstreamDescriptions()
	ws, _ := r.h.workstreams("p")
	if got := ws[0].Description; len([]rune(got)) != learnDescRunes ||
		!strings.HasPrefix(got, "phone app work") {
		t.Fatalf("description %d: %q", len(got), got)
	}
	if r.count(t, "SELECT count(*) FROM learn_changes WHERE kind='workstream_description'") != 1 {
		t.Fatal("not audited")
	}
	// A description that exists is kept, and the routing menu prefers it over the digest.
	metadataExec(t, r.h.db, "UPDATE workstreams SET description='Mine' WHERE name='Backend'")
	r.h.fillWorkstreamDescriptions()
	ws, _ = r.h.workstreams("p")
	if ws[0].Description != "Mine" || !strings.HasPrefix(workstreamBlurb(ws[0]), "Mine") {
		t.Fatalf("blurb: %q", workstreamBlurb(ws[0]))
	}
}

func TestMergeKeywords(t *testing.T) {
	got, added := mergeKeywords("Does X.\nKeywords: a, b", []string{"B", "c", "does x", " d. "})
	if got != "Does X.\nKeywords: a, b, c, d" || len(added) != 2 {
		t.Fatalf("%q %v", got, added)
	}
	if got, added = mergeKeywords("Does X.", []string{"x"}); got != "Does X." || added != nil {
		t.Fatalf("%q %v", got, added)
	}
	if got, _ = mergeKeywords("", []string{"api"}); got != "Keywords: api" {
		t.Fatalf("empty: %q", got)
	}
	if got, _ = mergeKeywords("Keywords: api", []string{"db"}); got != "Keywords: api, db" {
		t.Fatalf("keywords only: %q", got)
	}
}

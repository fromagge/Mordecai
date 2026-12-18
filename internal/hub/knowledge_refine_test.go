package hub

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/example/switchboard/internal/proto"
)

func TestReclassifyStoredAndCandidates(t *testing.T) {
	h, server, client := testHub(t)
	login(t, client, server.URL)
	var p Project
	request(
		t,
		client,
		"POST",
		server.URL+"/api/projects",
		map[string]any{
			"name":          "Acme",
			"node_id":       "laptop",
			"default_agent": "claude",
			"default_cwd":   "/repos",
		},
		201,
		&p,
	)
	if p.AnalysisModel != "sonnet" || p.DigestModel != "sonnet" {
		t.Fatalf("defaults: %+v", p)
	}
	request(
		t,
		client,
		"PATCH",
		server.URL+"/api/projects/"+p.ID,
		map[string]string{"digest_model": "haiku"},
		200,
		&p,
	)
	if p.DigestModel != "haiku" || p.AnalysisModel != "sonnet" {
		t.Fatalf("models: %+v", p)
	}
	w, e := h.saveWorkstream(
		Workstream{ProjectID: p.ID, Name: "Sample Tracker", Slug: "sample-tracker"},
	)
	if e != nil {
		t.Fatal(e)
	}
	if e = h.saveCandidates(
		p.ID,
		[]string{
			"/repos/newstore-buying-service",
			"/repos/newstore-sales-api",
			"/repos/aptos-orders-service",
			"/repos/endless-aisle-api",
			"/repos/labor-optimization-ui",
		},
		[]string{"/repos"},
	); e != nil {
		t.Fatal(e)
	}
	candidates, e := h.records("SELECT name FROM workstream_candidates WHERE project_id=?", p.ID)
	if e != nil || len(candidates) != 4 {
		t.Fatalf("candidates: %v %v", candidates, e)
	}
	for _, ticket := range []struct{ key, summary string }{
		{"MP-1", " sample   TRACKER | Buying | Fix"},
		{"MP-2", "Middleware | NewStore | Fix"},
		{"MP-3", "One two three four five | Ignore"},
		{"MP-4", "NewStore | Fix"},
	} {
		metadataExec(
			t,
			h.db,
			"INSERT INTO tickets(project_id,key,summary) VALUES(?,?,?)",
			p.ID,
			ticket.key,
			ticket.summary,
		)
	}
	primary := "MP-2"
	a := Analysis{
		Workstream: "Unsorted",
		Tickets: []string{
			"MP-1",
			"MP-2",
			"MP-3",
			"MP-4",
			"MP-5",
			"MP-6",
			"MP-7",
			"MP-8",
			"MP-9",
		},
		PrimaryTicket: &primary,
		Outcome:       "done",
	}
	for _, id := range []string{"chat", "locked", "candidate"} {
		metadataExec(
			t,
			h.db,
			`INSERT INTO sessions(id,project_id,node_id,agent,cwd,title,status,ticket_keys)
			VALUES(?,?,'laptop','claude','/repos','Manual title','sleeping','["MP-1"]')`,
			id,
			p.ID,
		)
		metadataExec(
			t,
			h.db,
			"INSERT INTO session_analysis(session_id,status,result) VALUES(?,'done',?)",
			id,
			string(proto.Raw(a)),
		)
	}
	metadataExec(t, h.db, "UPDATE sessions SET classification_locked=1 WHERE id='locked'")
	metadataExec(
		t,
		h.db,
		"UPDATE session_analysis SET result=? WHERE session_id='candidate'",
		string(proto.Raw(Analysis{Workstream: "NewStore", Outcome: "done", Tickets: []string{}})),
	)
	var result map[string]bool
	request(t, client, "POST", server.URL+"/api/projects/"+p.ID+"/reclassify", nil, 200, &result)
	if !result["ok"] {
		t.Fatal(result)
	}
	chat, _ := h.session("chat")
	locked, _ := h.session("locked")
	candidate, _ := h.session("candidate")
	if chat.WorkstreamID == "" || chat.Title != "Manual title" || candidate.WorkstreamID == "" {
		t.Fatalf("classification: %+v %+v", chat, candidate)
	}
	var keys []string
	json.Unmarshal(chat.TicketKeys, &keys)
	if len(keys) != 8 || keys[0] != "MP-2" {
		t.Fatalf("rank: %v", keys)
	}
	if locked.WorkstreamID != "" || string(locked.TicketKeys) != `["MP-1"]` {
		t.Fatalf("lock changed: %+v", locked)
	}
	var sampleID, longID, chatID string
	h.db.QueryRow("SELECT workstream_id FROM tickets WHERE project_id=? AND key='MP-1'", p.ID).
		Scan(&sampleID)
	h.db.QueryRow("SELECT workstream_id FROM tickets WHERE project_id=? AND key='MP-3'", p.ID).
		Scan(&longID)
	h.db.QueryRow("SELECT workstream_id FROM tickets WHERE project_id=? AND key='MP-2'", p.ID).
		Scan(&chatID)
	if sampleID != w.ID || longID != "" || chatID != chat.WorkstreamID {
		t.Fatalf("prefixes: %q %q %q", sampleID, longID, chatID)
	}
	ws, _ := h.workstreams(p.ID)
	for _, w := range ws {
		if w.ID == candidate.WorkstreamID && len(w.MatchPaths) != 2 {
			t.Fatalf("candidate paths: %+v", w)
		}
	}
	request(t, client, "POST", server.URL+"/api/projects/"+p.ID+"/reclassify", nil, 200, &result)
	again, _ := h.session("chat")
	if !reflect.DeepEqual(again.TicketKeys, chat.TicketKeys) ||
		again.WorkstreamID != chat.WorkstreamID {
		t.Fatal("reclassify not idempotent")
	}
}
func TestTicketWorkstreamVote(t *testing.T) {
	m := map[string]string{"MP-1": "a", "MP-2": "b", "MP-3": "b", "MP-4": "a"}
	for _, tc := range []struct {
		keys []string
		want string
	}{
		{[]string{"MP-1", "MP-2", "MP-3"}, "a"},
		{[]string{"MP-0", "MP-2", "MP-3", "MP-1"}, "b"},
		{[]string{"MP-0", "MP-1", "MP-2"}, ""},
		{nil, ""},
	} {
		if got := ticketWorkstream(tc.keys, m); got != tc.want {
			t.Fatalf("%v: %s != %s", tc.keys, got, tc.want)
		}
	}
}

func TestDigestConcurrencyCacheAndFallback(t *testing.T) {
	h, _, _ := testHub(t)
	metadataExec(
		t,
		h.db,
		`INSERT INTO projects(id,name,node_id,default_agent,digest_model)
		VALUES('p','Project','laptop','claude','haiku')`,
	)
	w, e := h.saveWorkstream(Workstream{ProjectID: "p", Name: "Product"})
	if e != nil {
		t.Fatal(e)
	}
	for _, id := range []string{"a", "b"} {
		metadataExec(
			t,
			h.db,
			`INSERT INTO sessions(
			id,project_id,node_id,agent,cwd,title,status,summary,workstream_id,ticket_keys
			)
			VALUES(?,'p','laptop','claude','/tmp',?,'sleeping','Finding',?,?)`,
			id,
			id,
			w.ID,
			`["MP-1","MP-2"`+func() string {
				if id == "a" {
					return `,"MP-3"`
				}
				return ""
			}()+`]`,
		)
		metadataExec(
			t,
			h.db,
			"INSERT INTO session_analysis(session_id,status,result) VALUES(?,'done',?)",
			id,
			string(proto.Raw(Analysis{OneLine: "Finding", Outcome: "done"})),
		)
	}
	for _, key := range []string{"MP-1", "MP-2", "MP-3"} {
		metadataExec(
			t,
			h.db,
			`INSERT INTO tickets(project_id,key,workstream_id,summary,status)
			VALUES('p',?,?,'Jira summary','Open')`,
			key,
			w.ID,
		)
	}
	if e = h.writeKnowledge("p"); e != nil {
		t.Fatal(e)
	}
	for _, path := range []string{"product/README.md", "product/tickets/MP-3.md"} {
		b, e := os.ReadFile(filepath.Join(h.Config.DataDir, "knowledge", "project", path))
		if e != nil || !strings.Contains(string(b), "Finding") {
			t.Fatalf("fallback %s: %s %v", path, b, e)
		}
	}
	peer := &peer{
		send:    make(chan proto.Message, 100),
		pending: map[string]chan proto.Message{},
		done:    make(chan struct{}),
	}
	h.mu.Lock()
	h.nodes["laptop"] = peer
	h.mu.Unlock()
	defer func() { h.mu.Lock(); delete(h.nodes, "laptop"); h.mu.Unlock() }()
	take := func() proto.Message {
		t.Helper()
		select {
		case m := <-peer.send:
			return m
		case <-time.After(time.Second):
			t.Fatal("digest did not start")
			return proto.Message{}
		}
	}
	answer := func(m proto.Message) {
		t.Helper()
		var p struct{ Model, Input string }
		json.Unmarshal(m.Params, &p)
		if p.Model != "haiku" {
			t.Fatalf("model: %s", m.Params)
		}
		if strings.HasPrefix(p.Input, "# MP-3\n") {
			t.Fatal("incidental ticket used LLM")
		}
		h.mu.Lock()
		defer h.mu.Unlock()
		reply := proto.Message{
			Type: "reply",
			ID:   m.ID,
			OK:   true,
			Result: proto.Raw(
				map[string]any{"result": map[string]string{"digest_md": "# Model digest"}},
			),
		}
		if e := h.nodeMessage("laptop", peer, reply); e != nil {
			t.Fatal(e)
		}
	}
	j := h.startDigest("p")
	first, second := take(), take()
	select {
	case <-peer.send:
		t.Fatal("more than two digest RPCs")
	case <-time.After(30 * time.Millisecond):
	}
	answer(first)
	third := take()
	answer(second)
	answer(third)
	done := waitKnowledgeJob(t, h, j.ID)
	if done.Done != 4 || done.Total != 4 {
		t.Fatalf("progress: %+v", done)
	}
	var fallback string
	h.db.QueryRow("SELECT digest_md FROM tickets WHERE project_id='p' AND key='MP-3'").
		Scan(&fallback)
	if !strings.Contains(fallback, "Jira summary") || !strings.Contains(fallback, "Open") ||
		!strings.Contains(fallback, "Finding") {
		t.Fatal(fallback)
	}
	j = h.startDigest("p")
	waitKnowledgeJob(t, h, j.ID)
	select {
	case m := <-peer.send:
		t.Fatalf("cache missed: %+v", m)
	default:
	}
	metadataExec(t, h.db, "UPDATE projects SET digest_model='sonnet' WHERE id='p'")
	p, _ := h.project("p")
	targets, _ := h.digestTargets("p")
	sessions, _ := h.sessionList("p", "")
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if e = h.digestOne(ctx, p, targets[0], sessions); e == nil {
		t.Fatal("model change did not invalidate cache")
	}
}

func TestJobsNewestFifty(t *testing.T) {
	h, server, client := testHub(t)
	login(t, client, server.URL)
	for i := 0; i < 65; i++ {
		h.publishJob(Job{ID: fmt.Sprint(i), Kind: "import", Status: "done", created: int64(i + 1)})
	}
	var jobs []Job
	request(t, client, "GET", server.URL+"/api/jobs", nil, 200, &jobs)
	if len(jobs) != 50 || jobs[0].ID != "64" || jobs[49].ID != "15" {
		t.Fatalf("job order: %v", jobs)
	}
}

func TestAnalysisPrimaryTicketAndJiraInheritance(t *testing.T) {
	h, _, _ := testHub(t)
	metadataExec(
		t,
		h.db,
		"INSERT INTO projects(id,name,node_id,default_agent) VALUES('p','Project','laptop','claude')",
	)
	metadataExec(
		t,
		h.db,
		`INSERT INTO sessions(id,project_id,node_id,agent,cwd,title,status)
		VALUES('chat','p','laptop','claude','/repos','Chat','sleeping')`,
	)
	metadataExec(
		t,
		h.db,
		"INSERT INTO session_events(session_id,seq,json) VALUES('chat',1,?)",
		`{"type":"text","text":"evidence"}`,
	)
	if _, err := h.saveWorkstream(Workstream{ProjectID: "p", Name: "Sample Tracker"}); err != nil {
		t.Fatal(err)
	}
	if err := h.saveCandidates(
		"p",
		[]string{"/repos/newstore-catalog-service"},
		[]string{"/repos"},
	); err != nil {
		t.Fatal(err)
	}
	peer := &peer{
		send:     make(chan proto.Message, 100),
		pending:  map[string]chan proto.Message{},
		done:     make(chan struct{}),
		features: []string{"jira"},
	}
	h.mu.Lock()
	h.nodes["laptop"] = peer
	h.mu.Unlock()
	defer func() { h.mu.Lock(); delete(h.nodes, "laptop"); h.mu.Unlock() }()
	take := func() proto.Message {
		t.Helper()
		select {
		case m := <-peer.send:
			return m
		case <-time.After(time.Second):
			t.Fatal("RPC did not start")
			return proto.Message{}
		}
	}
	answer := func(m proto.Message, result any) {
		t.Helper()
		h.mu.Lock()
		defer h.mu.Unlock()
		reply := proto.Message{Type: "reply", ID: m.ID, OK: true, Result: proto.Raw(result)}
		if err := h.nodeMessage("laptop", peer, reply); err != nil {
			t.Fatal(err)
		}
	}
	j, err := h.queueAnalysis("chat")
	if err != nil {
		t.Fatal(err)
	}
	m := take()
	if m.Method != "analyze" {
		t.Fatal(m)
	}
	var params struct {
		Input, Model string
		Schema       json.RawMessage `json:"json_schema"`
	}
	json.Unmarshal(m.Params, &params)
	if params.Model != "sonnet" || !strings.Contains(params.Input, "Sample Tracker") ||
		!strings.Contains(params.Input, "NewStore") ||
		!strings.Contains(string(params.Schema), "primary_ticket") {
		t.Fatalf("analysis params: %s", m.Params)
	}
	primary := "MP-2"
	answer(
		m,
		map[string]any{
			"result": Analysis{
				Title:         "Finding",
				Workstream:    "Unsorted",
				PrimaryTicket: &primary,
				Tickets:       []string{"MP-1", "MP-2"},
				Outcome:       "done",
			},
		},
	)
	for i := 0; i < 2; i++ {
		m = take()
		if m.Method != "jira.issue" {
			t.Fatal(m)
		}
		var p struct{ Key string }
		json.Unmarshal(m.Params, &p)
		summary := "Sample Tracker | Fix"
		if p.Key == primary {
			summary = "Middleware | NewStore | Fix"
		}
		answer(m, map[string]string{"summary": summary, "status": "Done"})
	}
	waitKnowledgeJob(t, h, j.ID)
	s, err := h.session("chat")
	if err != nil {
		t.Fatal(err)
	}
	if string(s.TicketKeys) != `["MP-2","MP-1"]` {
		t.Fatal(string(s.TicketKeys))
	}
	var name string
	h.db.QueryRow("SELECT name FROM workstreams WHERE id=?", s.WorkstreamID).Scan(&name)
	if name != "Middleware" {
		t.Fatalf("Jira inheritance: %+v %s", s, name)
	}
	j, err = h.queueAnalysis("chat")
	if err != nil {
		t.Fatal(err)
	}
	m = take()
	answer(
		m,
		map[string]any{
			"result": Analysis{Workstream: "NewStore", Tickets: []string{}, Outcome: "question"},
		},
	)
	waitKnowledgeJob(t, h, j.ID)
	s, _ = h.session("chat")
	ws, _ := h.workstreams("p")
	found := false
	for _, w := range ws {
		if w.ID == s.WorkstreamID {
			found = w.Name == "NewStore" &&
				reflect.DeepEqual(w.MatchPaths, []string{"/repos/newstore-catalog-service"})
		}
	}
	if !found {
		t.Fatalf("candidate was not applied: %+v %+v", s, ws)
	}
}

func TestEmptyModelDigestKeepsFallbackAndUncached(t *testing.T) {
	h, _, _ := testHub(t)
	metadataExec(
		t,
		h.db,
		"INSERT INTO projects(id,name,node_id,default_agent) VALUES('p','Project','laptop','claude')",
	)
	w, err := h.saveWorkstream(Workstream{ProjectID: "p", Name: "Product"})
	if err != nil {
		t.Fatal(err)
	}
	metadataExec(
		t,
		h.db,
		`INSERT INTO sessions(id,project_id,node_id,agent,cwd,title,status,workstream_id)
		VALUES('chat','p','laptop','claude','/tmp','Evidence','sleeping',?)`,
		w.ID,
	)
	metadataExec(
		t,
		h.db,
		"INSERT INTO session_analysis(session_id,status,result) VALUES('chat','done',?)",
		string(proto.Raw(Analysis{Outcome: "done"})),
	)
	peer := &peer{
		send:    make(chan proto.Message, 10),
		pending: map[string]chan proto.Message{},
		done:    make(chan struct{}),
	}
	h.mu.Lock()
	h.nodes["laptop"] = peer
	h.mu.Unlock()
	defer func() { h.mu.Lock(); delete(h.nodes, "laptop"); h.mu.Unlock() }()
	j := h.startDigest("p")
	select {
	case m := <-peer.send:
		h.mu.Lock()
		err = h.nodeMessage(
			"laptop",
			peer,
			proto.Message{
				Type:   "reply",
				ID:     m.ID,
				OK:     true,
				Result: proto.Raw(map[string]any{"result": map[string]string{"digest_md": "  "}}),
			},
		)
		h.mu.Unlock()
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(time.Second):
		t.Fatal("digest did not start")
	}
	eventually(t, func() bool {
		for _, job := range h.jobList() {
			if job.ID == j.ID {
				return job.Status == "error"
			}
		}
		return false
	})
	var hash, body string
	if err = h.db.QueryRow(
		"SELECT digest_input_hash,digest_md FROM workstreams WHERE id=?",
		w.ID,
	).Scan(&hash, &body); err != nil {
		t.Fatal(err)
	}
	if hash != "" || body != "" {
		t.Fatalf("empty response was persisted: %q %q", hash, body)
	}
	b, err := os.ReadFile(
		filepath.Join(h.Config.DataDir, "knowledge", "project", "product", "README.md"),
	)
	if err != nil || !strings.Contains(string(b), "Evidence") {
		t.Fatalf("fallback lost: %s %v", b, err)
	}
}

package hub

import (
	"testing"
)

func TestRepoWorkstreamsFoldWorktreesAndFileBranchTickets(t *testing.T) {
	h, _, _ := testHub(t)
	metadataExec(
		t,
		h.db,
		`INSERT INTO projects(id,name,node_id,default_agent,workstream_naming)
		VALUES('p','Delta','mac','copilot','repo')`,
	)
	root := "/Users/me/projects/delta"
	infos := []repoInfo{
		{
			Path:   root + "/delta-elvis-svc-pdf",
			Parent: root + "/delta-elvis-svc-pdf",
			Branch: "feature/PROJ-21041_tickets",
		},
		{
			Path:   root + "/delta-pdf-23536",
			Parent: root + "/delta-elvis-svc-pdf",
			Branch: "feature/PROJ-23536-artist-type",
		},
		{
			Path:       root + "/delta-elvis-agg-global-tours",
			Parent:     root + "/delta-elvis-agg-global-tours",
			Branch:     "main",
			RefTickets: []string{"PROJ-22777"},
		},
		{
			Path:   root + "/delta-elvis-svc-events",
			Parent: root + "/delta-elvis-svc-events",
			Branch: "main",
		},
		{
			Path:   root + "/delta-gtagg-1753-followup",
			Parent: root + "/delta-elvis-agg-global-tours",
			Branch: "tmp-1753",
		},
	}
	tickets, err := h.seedRepoWorkstreams("p", infos)
	if err != nil {
		t.Fatal(err)
	}
	ws, _ := h.workstreams("p")
	if len(ws) != 3 {
		t.Fatalf("workstreams: %+v", ws)
	}
	byName := map[string]Workstream{}
	for _, w := range ws {
		byName[w.Name] = w
	}
	pdf, ok := byName["delta-elvis-svc-pdf"]
	if !ok || len(pdf.MatchPaths) != 2 {
		t.Fatalf("pdf workstream: %+v", byName)
	}
	if tickets[root+"/delta-pdf-23536"] != "PROJ-23536" ||
		tickets[root+"/delta-gtagg-1753-followup"] != "" {
		t.Fatalf("branch tickets: %v", tickets)
	}
	var wsid string
	h.db.QueryRow("SELECT workstream_id FROM tickets WHERE project_id='p' AND key='PROJ-23536'").
		Scan(&wsid)
	if wsid != pdf.ID {
		t.Fatalf("PROJ-23536 filed under %q, want %q", wsid, pdf.ID)
	}
	var gt string
	h.db.QueryRow("SELECT workstream_id FROM ticket_homes WHERE project_id='p' AND key='PROJ-22777'").
		Scan(&gt)
	if gt != byName["delta-elvis-agg-global-tours"].ID {
		t.Fatalf("PROJ-22777 (remote branch) filed under %q", gt)
	}
	if err := h.cleanupEmptyWorkstreams(); err != nil {
		t.Fatal(err)
	}
	if ws, _ = h.workstreams("p"); len(ws) != 3 {
		t.Fatalf("repository workstreams must survive empty cleanup: %d", len(ws))
	}
	if branchTicketFor(tickets, root+"/delta-pdf-23536/src") != "PROJ-23536" ||
		branchTicketFor(tickets, root) != "" {
		t.Fatal("branchTicketFor")
	}
}

func TestWorkstreamFromText(t *testing.T) {
	h, _, _ := testHub(t)
	metadataExec(
		t,
		h.db,
		"INSERT INTO projects(id,name,node_id,default_agent) VALUES('p','Delta','mac','copilot')",
	)
	mk := func(name string) Workstream {
		w, err := h.saveWorkstream(Workstream{ProjectID: "p", Name: name})
		if err != nil {
			t.Fatal(err)
		}
		return w
	}
	pdf, web, events := mk(
		"delta-elvis-svc-pdf",
	), mk(
		"delta-elvis-web-app",
	), mk(
		"delta-elvis-svc-events",
	)
	ws, _ := h.workstreams("p")
	metadataExec(
		t,
		h.db,
		"INSERT INTO ticket_homes(project_id,key,workstream_id) VALUES('p','PROJ-1',?)",
		events.ID,
	)
	cases := []struct {
		tickets []string
		text    string
		want    string
	}{
		{[]string{"PROJ-1"}, "fix it", events.ID},
		{nil, "The PDF footer is cut off", pdf.ID},
		{nil, "web app header overlaps on mobile", web.ID},
		{nil, "update the svc config", ""},
		{nil, "hello there", ""},
	}
	for _, c := range cases {
		if got := h.workstreamFromText("p", ws, c.tickets, c.text); got != c.want {
			t.Errorf("%q %v → %q, want %q", c.text, c.tickets, got, c.want)
		}
	}
}

func TestRepoMention(t *testing.T) {
	repos := []string{
		"delta-elvis-agg-global-tours",
		"delta-elvis-metarepo",
		"delta-elvis-svc-pdf",
		"delta-elvis-web-app",
	}
	text := "assistant: Checking details.\n" +
		"Tool Bash for r in \"delta-elvis-svc-excelworker 410\" \"delta-elvis-web-app 3154\"; " +
		"do gh pr view -R org/delta-elvis-svc-excelworker; done\n" +
		"user: the excel worker one"
	if got := repoMention(text, repos); got != "delta-elvis-svc-excelworker" {
		t.Fatalf("mention = %q", got)
	}
	if got := repoMention(
		"cd delta-elvis-web-app-PROJ-23075 && delta-elvis-web-app-PROJ-1",
		repos,
	); got != "delta-elvis-web-app" {
		t.Fatalf("worktree mention = %q", got)
	}
	if got := repoMention("nothing here", repos); got != "" {
		t.Fatalf("no mention = %q", got)
	}
	if got := repoPrefix([]string{"alpha", "beta"}); got != "" {
		t.Fatalf("unrelated prefix = %q", got)
	}
}

package hub

import (
	"fmt"
	"strings"
	"testing"
	"unicode/utf8"

	"github.com/example/switchboard/internal/proto"
)

func TestMemoryScopeReservationsAndRetrieval(t *testing.T) {
	h, server, client := testHub(t)
	login(t, client, server.URL)
	w, s := seedMemoryProject(t, h)
	_, err := h.saveRole(
		Role{
			ProjectID:        "p",
			Name:             "Engineer",
			InstructionsMD:   strings.Repeat("Role instructions. ", 400),
			Enabled:          true,
			IsProjectDefault: true,
		},
		true,
	)
	if err != nil {
		t.Fatal(err)
	}
	var first Memory
	for _, scope := range []string{"project", "workstream", "chat"} {
		for i := 0; i < 20; i++ {
			m := Memory{
				ProjectID: "p",
				Scope:     scope,
				Kind:      "fact",
				Title:     fmt.Sprintf("%s %d", scope, i),
				BodyMD:    strings.Repeat(fmt.Sprintf("Detail %d 界. ", i), 200),
				Enabled:   true,
			}
			if scope == "workstream" {
				m.WorkstreamID = w.ID
			}
			if scope == "chat" {
				m.SessionID = s.ID
			}
			if i == 0 {
				m.Title = "Backend guide"
			}
			if i == 1 {
				m.Pinned = true
			}
			saved, err := h.saveMemory(m, true)
			if err != nil {
				t.Fatal(err)
			}
			if scope == "project" && i == 0 {
				first = saved
			}
		}
	}
	var preview struct {
		Injection
		SystemAppend string `json:"system_append"`
	}
	request(t, client, "GET", server.URL+"/api/sessions/chat/injected", nil, 200, &preview)
	if preview.Bytes > 19500 || len(preview.SystemAppend) > 24000 ||
		!utf8.ValidString(preview.Text) {
		t.Fatal("invalid budget/encoding")
	}
	if strings.Contains(preview.Text, "Role shortened") ||
		strings.Index(preview.Text, "# Project memory") < 7600 {
		t.Fatal("role was cut short")
	}
	if len(preview.Scopes) != 4 || preview.Scopes[0].Scope != "you" {
		t.Fatal(preview.Scopes)
	}
	for i, stats := range preview.Scopes[1:] {
		if stats.Included == 0 || stats.Omitted == 0 || stats.Included+stats.Omitted != 20 ||
			stats.Omitted != len(stats.OmittedIDs) {
			t.Fatalf("scope %d: %+v", i, stats)
		}
	}
	if !strings.Contains(preview.Text, "full text: memory id "+first.ID) {
		t.Fatal("missing retrieval reference for relevant item")
	}
	if strings.Index(
		preview.Text,
		"**project 1**",
	) > strings.Index(
		preview.Text,
		"**Backend guide**",
	) {
		t.Fatal("pin lost precedence")
	}
	got, err := h.hubCall(
		"laptop",
		s.ID,
		"read_memory",
		proto.Raw(map[string]string{"id": first.ID}),
	)
	if err != nil || got.(Memory).BodyMD != first.BodyMD {
		t.Fatal(got, err)
	}
	got, err = h.hubCall(
		"laptop",
		s.ID,
		"search_memory",
		proto.Raw(map[string]string{"q": "Backend guide", "scope": "project"}),
	)
	if err != nil || len(got.([]Memory)) != 1 {
		t.Fatal(got, err)
	}
	other, err := h.saveMemory(
		Memory{
			ProjectID: "other",
			Scope:     "project",
			Kind:      "fact",
			Title:     "Private",
			BodyMD:    "Other project",
			Enabled:   true,
		},
		true,
	)
	if err != nil {
		t.Fatal(err)
	}
	for _, call := range []struct {
		node, method string
		params       map[string]string
	}{
		{"laptop", "read_memory", map[string]string{"id": other.ID}},
		{"wrong", "search_memory", map[string]string{"q": "Backend"}},
		{"laptop", "search_memory", map[string]string{"scope": "invalid"}},
		{"laptop", "search_memory", map[string]string{"q": strings.Repeat("x", 1001)}},
	} {
		if _, err = h.hubCall(call.node, s.ID, call.method, proto.Raw(call.params)); err == nil {
			t.Fatal("accepted invalid retrieval", call)
		}
	}
	metadataExec(t, h.db, "DELETE FROM roles")
	metadataExec(t, h.db, "DELETE FROM memories WHERE scope<>'chat'")
	injection, err := h.memoryContext(s)
	if err != nil || injection.Scopes[3].Included < 10 {
		t.Fatal("unused shares not forwarded", injection, err)
	}
}

func TestRoleTextEndsOnWholeLine(t *testing.T) {
	short := roleText("Engineer", "- one\n- two")
	if short != "# Role: Engineer\n- one\n- two\n\n" {
		t.Fatalf("%q", short)
	}
	long := roleText("Engineer", strings.Repeat("- a rule that keeps going\n", 500)+"- last")
	if len(long) > roleCap+80 || !strings.Contains(long, "going\n(Role shortened") {
		t.Fatalf("%d %q", len(long), long[len(long)-120:])
	}
}

func TestCLIMemoryTitlesAndChatSummaries(t *testing.T) {
	for _, tc := range []struct{ content, path, title, name string }{
		{
			"---\nname: slug-name\ndescription: Human readable description\ntype: user\n---\nBody text",
			"/profile/a.md",
			"Human readable description",
			"slug-name",
		},
		{"---\nname: slug-name\n---\nBody", "/profile/a.md", "slug-name", "slug-name"},
		{"\n# Useful heading\nBody", "/profile/a.md", "Useful heading", ""},
		{
			"Use make check.",
			"/repos/construction-portal-ui/CLAUDE.md",
			"CLAUDE.md · construction-portal-ui",
			"",
		},
	} {
		title, _, body, name := parseCLIMemory(tc.content, tc.path)
		if title != tc.title || name != tc.name || strings.Contains(body, "description:") {
			t.Fatalf("%q %q %q", title, name, body)
		}
	}
	if title := chatMemoryTitle(
		"One two three four five six seven eight nine ten",
	); title != "One two three four five six seven eight" {
		t.Fatal(title)
	}
	text := memoryExcerpt(strings.Repeat("A complete sentence. ", 100), "id", 900)
	if len(text) > 900 || !strings.Contains(text, "sentence.… (full text:") {
		t.Fatal(text)
	}
}

func TestSiblingRepositoryPaths(t *testing.T) {
	h, _, _ := testHub(t)
	seedMemoryProject(t, h)
	metadataExec(t, h.db, "UPDATE projects SET import_roots='[\"/repos\"]' WHERE id='p'")
	id, err := h.ensureWorkstream("p", "Construction Portal", "/repos/construction-portal-svc")
	if err != nil {
		t.Fatal(err)
	}
	repos := []string{
		"/repos/construction-portal-svc",
		"/repos/construction-portal-ui",
		"/repos/construction-portal-e2e",
		"/outside/construction-portal-api",
		"/repos/other-ui",
	}
	if err = h.saveCandidates("p", repos, []string{"/repos"}); err != nil {
		t.Fatal(err)
	}
	check := func() {
		t.Helper()
		ws, err := h.workstreams("p")
		if err != nil {
			t.Fatal(err)
		}
		for _, w := range ws {
			if w.ID == id && len(w.MatchPaths) != 3 {
				t.Fatal(w.MatchPaths)
			}
		}
	}
	check()
	metadataExec(
		t,
		h.db,
		"UPDATE workstreams SET match_paths='[\"/repos/construction-portal-svc\"]' WHERE id=?",
		id,
	)
	if err = h.backfillAllSiblingPaths(); err != nil {
		t.Fatal(err)
	}
	check()
	metadataExec(t, h.db, "DELETE FROM workstreams WHERE id=?", id)
	id, err = h.ensureWorkstream("p", "Construction Portal", "/repos/construction-portal-ui")
	if err != nil {
		t.Fatal(err)
	}
	check()
}

package hub

import (
	"strings"
	"testing"

	"github.com/example/switchboard/internal/proto"
)

type youState struct {
	Memories    []YouMemory     `json:"memories"`
	Suggestions []YouMemory     `json:"suggestions"`
	Repeats     []YouSuggestion `json:"repeats"`
}

func TestYouMemoriesCRUDAndInjection(t *testing.T) {
	h, server, client := testHub(t)
	login(t, client, server.URL)
	_, s := seedMemoryProject(t, h)
	api := server.URL + "/api/you"
	var made YouMemory
	request(t, client, "POST", api, map[string]any{
		"title": "Reply briefly", "body_md": "No walls of text. token=abcd1234",
	}, 201, &made)
	if made.Status != "active" || made.Source != "user" ||
		strings.Contains(made.BodyMD, "abcd1234") {
		t.Fatalf("%+v", made)
	}
	request(t, client, "POST", api, map[string]any{
		"title": "Reply briefly again", "body_md": "No walls of text.",
	}, 400, nil)
	var setup []YouMemory
	request(t, client, "POST", api+"/setup", map[string]any{
		"reply_style": "brief", "work": "Bubble apps", "tools": "",
	}, 201, &setup)
	if len(setup) != 1 || setup[0].Title != "Works on" || setup[0].Source != "setup" {
		t.Fatalf("setup should skip duplicates and empty fields: %+v", setup)
	}
	if _, err := h.saveMemory(Memory{
		ProjectID: "p", Scope: "project", Kind: "fact", Title: "Deploy",
		BodyMD: "Use make release", Enabled: true,
	}, true); err != nil {
		t.Fatal(err)
	}
	injection, err := h.memoryContext(s)
	if err != nil {
		t.Fatal(err)
	}
	you, project := strings.Index(injection.Text, "# About you"),
		strings.Index(injection.Text, "# Project memory")
	if you < 0 || project < 0 || you > project || injection.Scopes[0].Scope != "you" ||
		injection.Scopes[0].Included != 2 {
		t.Fatalf("%+v\n%s", injection.Scopes, injection.Text)
	}
	request(t, client, "PATCH", api+"/"+made.ID, map[string]any{"enabled": false}, 200, nil)
	if injection, _ = h.memoryContext(s); injection.Scopes[0].Included != 1 {
		t.Fatal("disabled entry injected")
	}
	request(t, client, "PATCH", server.URL+"/api/sessions/chat",
		map[string]any{"memory_off": true}, 200, &s)
	if injection, _ = h.memoryContext(s); injection.Text != "" {
		t.Fatal("memory_off must also hide About you")
	}
	got, err := h.hubCall("laptop", s.ID, "remember", proto.Raw(map[string]string{
		"scope": "global", "text": "Always answer in plain words", "kind": "preference",
	}))
	if err != nil || got.(YouMemory).Source != "tool" {
		t.Fatal(got, err)
	}
	read, err := h.hubCall("laptop", s.ID, "read_memory",
		proto.Raw(map[string]string{"id": got.(YouMemory).ID}))
	if err != nil || read.(YouMemory).BodyMD != "Always answer in plain words" {
		t.Fatal(read, err)
	}
	if _, err = h.hubCall("laptop", s.ID, "forget_memory",
		proto.Raw(map[string]string{"id": made.ID})); err == nil {
		t.Fatal("agent deleted a user-written entry")
	}
	request(t, client, "DELETE", api+"/"+made.ID, nil, 200, nil)
	request(t, client, "DELETE", api+"/"+made.ID, nil, 404, nil)
	var state youState
	request(t, client, "GET", api, nil, 200, &state)
	if len(state.Memories) != 2 {
		t.Fatalf("%+v", state.Memories)
	}
}

func TestYouRepeatSuggestionsAcceptAndDismiss(t *testing.T) {
	h, server, client := testHub(t)
	login(t, client, server.URL)
	seedMemoryProject(t, h)
	add := func(project, title, body string) Memory {
		m, err := h.saveMemory(Memory{
			ProjectID: project, Scope: "project", Kind: "preference", Title: title,
			BodyMD: body, Enabled: true, Source: "user",
		}, true)
		if err != nil {
			t.Fatal(err)
		}
		return m
	}
	a := add("p", "No attribution", "Leave Claude attribution lines out of commits and PRs")
	b := add("other", "No attribution lines", "Leave attribution lines out of commits and PRs")
	add("p", "Same project copy", "Use amber warn token never red for warnings")
	add("p", "Amber warnings", "Use amber warn token never red for warnings in the UI")
	api := server.URL + "/api/you"
	var state youState
	request(t, client, "GET", api, nil, 200, &state)
	if len(state.Repeats) != 1 {
		t.Fatalf("one project must not cluster: %+v", state.Repeats)
	}
	rep := state.Repeats[0]
	if rep.Copies != 2 || len(rep.SeenIn) != 2 || len(rep.MemberIDs) != 2 {
		t.Fatalf("%+v", rep)
	}
	var accepted YouMemory
	request(t, client, "POST", api+"/suggestions/accept", map[string]any{"key": rep.Key}, 200,
		&accepted)
	if accepted.Source != "promoted" || accepted.Status != "active" ||
		len(accepted.SourceIDs) != 2 {
		t.Fatalf("%+v", accepted)
	}
	for _, id := range []string{a.ID, b.ID} {
		if m, _ := h.memory(id); m.Enabled {
			t.Fatal("member memory still enabled")
		}
	}
	request(t, client, "GET", api, nil, 200, &state)
	if len(state.Repeats) != 0 || len(state.Memories) != 1 {
		t.Fatalf("%+v", state)
	}
	add("p", "Reply tersely", "Keep every reply terse and brief for the owner")
	add("other", "Terse replies", "Keep every reply terse and brief for the owner always")
	request(t, client, "GET", api, nil, 200, &state)
	if len(state.Repeats) != 1 {
		t.Fatalf("%+v", state.Repeats)
	}
	request(
		t,
		client,
		"POST",
		api+"/suggestions/dismiss",
		map[string]any{"key": state.Repeats[0].Key},
		200,
		nil,
	)
	request(t, client, "GET", api, nil, 200, &state)
	if len(state.Repeats) != 0 || len(state.Memories) != 1 {
		t.Fatalf("dismissed cluster must stay hidden: %+v", state)
	}
	if _, _, err := h.youInsert(YouMemory{
		Title: "Prefer small PRs", BodyMD: "Open small focused pull requests",
		Status: "suggested", Source: "generated",
	}); err != nil {
		t.Fatal(err)
	}
	request(t, client, "GET", api, nil, 200, &state)
	if len(state.Suggestions) != 1 {
		t.Fatalf("%+v", state)
	}
	request(
		t,
		client,
		"POST",
		api+"/suggestions/accept",
		map[string]any{"id": state.Suggestions[0].ID},
		200,
		nil,
	)
	request(t, client, "GET", api, nil, 200, &state)
	if len(state.Suggestions) != 0 || len(state.Memories) != 2 {
		t.Fatalf("%+v", state)
	}
}

func TestRoleProposalsInsteadOfOverwrite(t *testing.T) {
	h, server, client := testHub(t)
	login(t, client, server.URL)
	seedMemoryProject(t, h)
	gen := func(instructions string, moved []RoleMove, first bool) {
		t.Helper()
		r := Role{
			ProjectID: "p", Name: "Engineer", Description: "d", InstructionsMD: instructions,
			Source: "generated", Enabled: true,
		}
		existing, _ := h.roles("p")
		for _, old := range existing {
			if old.Name == r.Name {
				r.ID = old.ID
			}
		}
		err := h.applyGeneratedRole(r, moved, first)
		if err != nil {
			t.Fatal(err)
		}
	}
	gen("- Run checks\n- Call me Boss", []RoleMove{{Text: "Call me Boss", To: "you"}}, true)
	roles, _ := h.roles("p")
	if len(roles) != 1 || roles[0].InstructionsMD != "- Run checks\n- Call me Boss" {
		t.Fatalf("first roles save directly: %+v", roles)
	}
	if rows, _ := h.youMemories("WHERE status='suggested'"); len(rows) != 1 {
		t.Fatal("moved line of a direct save should be suggested")
	}
	moved := []RoleMove{
		{Text: "Call me Boss", To: "you"},
		{Text: "Deploy runs via the deploy script", To: "project"},
	}
	gen("- Run checks\n- Add tests", moved, false)
	gen("- Run checks\n- Add tests first", moved, false)
	gen("- Run checks\n- Call me Boss", nil, false)
	roles, _ = h.roles("p")
	if roles[0].InstructionsMD != "- Run checks\n- Call me Boss" {
		t.Fatal("role overwritten")
	}
	var list []RoleProposal
	request(t, client, "GET", server.URL+"/api/projects/p/role-proposals", nil, 200, &list)
	if len(list) != 0 {
		t.Fatalf("identical proposal must drop the pending one: %+v", list)
	}
	r := Role{ID: roles[0].ID, ProjectID: "p", Name: "Engineer", Description: "d",
		InstructionsMD: "- Run checks\n- Add tests first", Source: "generated", Enabled: true}
	if err := h.applyGeneratedRole(r, moved, false); err != nil {
		t.Fatal(err)
	}
	r.InstructionsMD = "- Run checks\n- Add tests"
	if err := h.applyGeneratedRole(r, moved, false); err != nil {
		t.Fatal(err)
	}
	request(t, client, "GET", server.URL+"/api/projects/p/role-proposals", nil, 200, &list)
	if len(list) != 1 || list[0].InstructionsMD != "- Run checks\n- Add tests" ||
		list[0].CurrentMD != "- Run checks\n- Call me Boss" || len(list[0].Moved) != 2 {
		t.Fatalf("latest proposal wins: %+v", list)
	}
	request(
		t,
		client,
		"POST",
		server.URL+"/api/role-proposals/"+list[0].ID+"/accept",
		nil,
		200,
		nil,
	)
	roles, _ = h.roles("p")
	if len(roles) != 1 || roles[0].InstructionsMD != "- Run checks\n- Add tests" {
		t.Fatalf("%+v", roles)
	}
	if rows, _ := h.youMemories("WHERE status='suggested'"); len(rows) != 1 {
		t.Fatal("duplicate moved line must dedupe")
	}
	rows, _ := h.youMemories("WHERE status='active'")
	mems, _ := h.memories("p", "project", "", "", "")
	if len(rows) != 0 || len(mems) != 1 || mems[0].Source != "generated" {
		t.Fatalf("%+v %+v", rows, mems)
	}
	request(t, client, "GET", server.URL+"/api/projects/p/role-proposals", nil, 200, &list)
	if len(list) != 0 {
		t.Fatal("accepted proposal not deleted")
	}
	if _, err := h.saveRole(Role{ProjectID: "p", Name: "Mine", InstructionsMD: "- mine",
		Enabled: true}, true); err != nil {
		t.Fatal(err)
	}
	mine, _ := h.roles("p")
	for _, role := range mine {
		if role.Name == "Mine" {
			err := h.applyGeneratedRole(Role{ID: role.ID, ProjectID: "p", Name: "Mine",
				InstructionsMD: "- other", Enabled: true}, nil, false)
			if err != nil {
				t.Fatal(err)
			}
		}
	}
	request(t, client, "GET", server.URL+"/api/projects/p/role-proposals", nil, 200, &list)
	if len(list) != 0 {
		t.Fatal("proposal made for a user-written role")
	}
	gen("- Newer role", nil, false)
	request(t, client, "GET", server.URL+"/api/projects/p/role-proposals", nil, 200, &list)
	if len(list) != 1 || list[0].CurrentMD == "" {
		t.Fatalf("%+v", list)
	}
	request(t, client, "DELETE", server.URL+"/api/role-proposals/"+list[0].ID, nil, 200, nil)
	request(t, client, "GET", server.URL+"/api/projects/p/role-proposals", nil, 200, &list)
	if len(list) != 0 {
		t.Fatal("skip did not delete")
	}
}

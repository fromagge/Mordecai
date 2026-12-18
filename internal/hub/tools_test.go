package hub

import (
	"strings"
	"testing"

	"github.com/example/switchboard/internal/proto"
)

func toolSetup(
	t *testing.T,
) (*Hub, string, func(method, path string, body any, want int, out any)) {
	h, server, client := testHub(t)
	login(t, client, server.URL)
	for _, p := range []string{"a", "b"} {
		metadataExec(t, h.db, "INSERT INTO projects(id,name,node_id) VALUES(?,?,'laptop')", p, p)
		metadataExec(
			t,
			h.db,
			"INSERT INTO sessions(id,project_id,node_id,agent,cwd,title,status) "+
				"VALUES(?,?,'laptop','claude','/tmp',?,'sleeping')",
			"s"+p, p, "chat "+p,
		)
	}
	return h, server.URL, func(method, path string, body any, want int, out any) {
		t.Helper()
		request(t, client, method, server.URL+path, body, want, out)
	}
}

func TestToolsRESTAndValidation(t *testing.T) {
	_, _, do := toolSetup(t)
	good := map[string]any{
		"name": "shot", "summary": "Screenshots", "scope": "project", "project_id": "a",
		"platforms": []string{"linux"}, "tool_md": "# shot",
	}
	with := func(k string, v any) map[string]any {
		m := map[string]any{}
		for a, b := range good {
			m[a] = b
		}
		m[k] = v
		return m
	}
	for _, bad := range []map[string]any{
		with("name", "Bad_Name"), with("name", "-x"), with("summary", ""),
		with("scope", "global"), with("project_id", "nope"), with("platforms", []string{}),
		with("platforms", []string{"windows"}), with("tool_md", string(make([]byte, 65<<10))),
	} {
		do("POST", "/api/tools", bad, 400, nil)
	}
	var tool Tool
	do("POST", "/api/tools", good, 201, &tool)
	if tool.Version != 1 || tool.UpdatedBy.Title != "You" || len(tool.Versions) != 1 ||
		tool.Versions[0].Note != "Created by hand" || tool.Run != "shot" {
		t.Fatalf("tool %+v", tool)
	}
	do("POST", "/api/tools", good, 400, nil)
	do("GET", "/api/tools/missing", nil, 404, nil)
	do("GET", "/api/tools/shot/files/x.sh", nil, 404, nil)

	do("PATCH", "/api/tools/shot", map[string]any{"tool_md": "# shot v2"}, 200, &tool)
	if tool.Version != 2 || tool.ToolMD != "# shot v2" ||
		tool.Versions[0].Note != "Edited by hand" {
		t.Fatalf("patched %+v", tool)
	}
	do("PATCH", "/api/tools/shot", map[string]any{"scope": "shared", "project_id": "a"}, 200, &tool)
	if tool.Version != 2 || tool.Scope != "shared" || tool.ProjectID != "" {
		t.Fatalf("scope change %+v", tool)
	}
	do("PATCH", "/api/tools/shot", map[string]any{"platforms": []string{}}, 400, nil)
	do("PATCH", "/api/tools/shot", map[string]any{"scope": "project", "project_id": "zz"}, 400, nil)
	do("DELETE", "/api/tools/shot", nil, 200, nil)
	do("GET", "/api/tools/shot", nil, 404, nil)
	do("DELETE", "/api/tools/shot", nil, 404, nil)
}

func TestToolsProjectFilterAndFiles(t *testing.T) {
	h, _, do := toolSetup(t)
	for _, in := range []toolInput{
		{name: "everyone", scope: "shared"},
		{name: "only-a", scope: "project", projectID: "a"},
		{name: "only-b", scope: "project", projectID: "b"},
	} {
		in.summary, in.platforms = "x", []string{"linux"}
		in.files = map[string]string{"run.sh": "echo hi"}
		if _, err := h.writeTool(in, true, true, "n", "", ""); err != nil {
			t.Fatal(err)
		}
	}
	names := func(path string) []string {
		var rows []ToolSummary
		do("GET", path, nil, 200, &rows)
		out := []string{}
		for _, r := range rows {
			out = append(out, r.Name)
		}
		return out
	}
	if got := names("/api/tools"); len(got) != 3 {
		t.Fatalf("all %v", got)
	}
	if got := names("/api/tools?project=a"); len(got) != 2 || got[0] != "everyone" ||
		got[1] != "only-a" {
		t.Fatalf("a %v", got)
	}
	var file struct{ Content string }
	do("GET", "/api/tools/only-a/files/run.sh", nil, 200, &file)
	if file.Content != "echo hi" {
		t.Fatalf("file %q", file.Content)
	}
	if _, err := h.writeTool(toolInput{
		name: "bad", summary: "x", scope: "shared", platforms: []string{"linux"},
		files: map[string]string{"../x": "1"},
	}, true, true, "n", "", ""); err == nil {
		t.Fatal("bad file name accepted")
	}
}

func TestAgentToolsScopeVisibilityAndUses(t *testing.T) {
	h, _, do := toolSetup(t)
	save := func(session string, args map[string]any) (any, error) {
		return h.hubCall("laptop", session, "save_tool", proto.Raw(args))
	}
	got, err := save("sa", map[string]any{
		"name": "rec", "summary": "Record", "tool_md": "# rec", "run": "rec go",
		"files": map[string]string{"rec.sh": "x"}, "note": "first", "detail": "why",
	})
	if err != nil {
		t.Fatal(err)
	}
	if r := got.(savedTool).Reminder; !strings.Contains(r, "tools/rec/") {
		t.Fatalf("reminder %q", r)
	}
	tool := got.(savedTool).Tool
	if tool.Scope != "project" || tool.ProjectID != "a" || tool.UpdatedBy.ChatID != "sa" ||
		tool.UpdatedBy.Title != "chat a" || tool.Versions[0].Note != "first" {
		t.Fatalf("saved %+v", tool)
	}
	if _, err = save("sb", map[string]any{"name": "rec", "summary": "x", "tool_md": "y", "run": "z"}); err == nil {
		t.Fatal("other project overwrote tool")
	}
	if _, err = h.hubCall("laptop", "sb", "get_tool", proto.Raw(map[string]string{"name": "rec"})); err == nil {
		t.Fatal("other project read tool")
	}
	listed, _ := h.hubCall("laptop", "sb", "list_tools", nil)
	if n := len(listed.([]map[string]any)); n != 0 {
		t.Fatalf("b sees %d tools", n)
	}
	// A new version keeps scope and files; shared only when explicit.
	got, err = save("sa", map[string]any{"name": "rec", "summary": "Record v2", "note": "tweak"})
	if err != nil {
		t.Fatal(err)
	}
	tool = got.(savedTool).Tool
	if tool.Version != 2 || tool.Scope != "project" || tool.ToolMD != "# rec" ||
		len(tool.Files) != 1 {
		t.Fatalf("v2 %+v", tool)
	}
	if _, err = save("sa", map[string]any{"name": "gen", "summary": "G", "tool_md": "g", "run": "g", "scope": "shared"}); err != nil {
		t.Fatal(err)
	}
	listed, _ = h.hubCall("laptop", "sb", "list_tools", nil)
	if n := len(listed.([]map[string]any)); n != 1 {
		t.Fatalf("b sees %d tools", n)
	}
	full, err := h.hubCall("laptop", "sb", "get_tool", proto.Raw(map[string]string{"name": "gen"}))
	if err != nil || full.(map[string]any)["tool_md"] != "g" {
		t.Fatalf("get %v %v", full, err)
	}
	h.hubCall("laptop", "sa", "get_tool", proto.Raw(map[string]string{"name": "gen"}))
	// Real runs log get_tool calls as events; the used-by list reads those.
	for i, sid := range []string{"sa", "sb"} {
		metadataExec(t, h.db, `INSERT INTO session_events(session_id,seq,json) VALUES(?,?,?)`,
			sid, 900+i, useEvent(`{"type":"tool_use","name":"mcp__switchboard__get_tool",`+
				`"input":{"name":"gen"}}`))
	}
	var detail Tool
	do("GET", "/api/tools/gen", nil, 200, &detail)
	if detail.Uses30d != 2 || len(detail.UsedBy) != 2 {
		t.Fatalf("uses %+v", detail)
	}
	if _, err = save("sb", map[string]any{"name": "gen", "scope": "project"}); err == nil {
		t.Fatal("agent pulled a shared tool into its project")
	}
	if _, err = save("sa", map[string]any{"name": "x", "summary": "x", "scope": "other"}); err == nil {
		t.Fatal("bad scope accepted")
	}
}

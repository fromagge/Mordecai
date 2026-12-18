package hub

import (
	"io/fs"
	"os"
	"strings"
	"testing"
	"testing/fstest"

	switchboard "github.com/example/switchboard"
	"github.com/example/switchboard/internal/proto"
)

func repoFS(summary, script string) fstest.MapFS {
	return fstest.MapFS{
		"tools/echo/TOOL.md": {Data: []byte("# echo\n")},
		"tools/echo/tool.json": {Data: []byte(
			`{"summary":"` + summary + `","scope":"shared","platforms":["linux"],"run":"sh echo.sh"}`,
		)},
		"tools/echo/echo.sh":   {Data: []byte(script)},
		"tools/broken/TOOL.md": {Data: []byte("# no tool.json")},
		"tools/stray.txt":      {Data: []byte("not a tool dir")},
		"tools/needs/TOOL.md":  {Data: []byte("# needs a project")},
		"tools/needs/tool.json": {
			Data: []byte(`{"summary":"s","scope":"project","platforms":["linux"],"run":"x"}`),
		},
	}
}

func TestImportRepoToolsOnlyWhenHashChanges(t *testing.T) {
	h, _, _ := testHub(t)
	imported, err := h.ImportRepoTools(repoFS("Echo", "echo one"))
	if err != nil || strings.Join(imported, ",") != "echo" {
		t.Fatalf("first import %v %v", imported, err)
	}
	tool, err := h.toolFull("echo")
	if err != nil || tool.Version != 1 || tool.Scope != "shared" || tool.Run != "sh echo.sh" ||
		tool.Versions[0].Note != "From repo" || len(tool.Files) != 1 {
		t.Fatalf("tool %+v %v", tool, err)
	}
	// An agent edits the tool through save_tool.
	session := "x"
	metadataExec(t, h.db, "INSERT INTO projects(id,name,node_id) VALUES('a','a','laptop')")
	metadataExec(t, h.db, "INSERT INTO sessions(id,project_id,node_id,agent,cwd,title,status) "+
		"VALUES(?, 'a','laptop','claude','/tmp','chat','sleeping')", session)
	if _, err := h.hubCall("laptop", session, "save_tool", proto.Raw(map[string]any{
		"name": "echo", "tool_md": "# echo, edited on the hub", "note": "hub edit"})); err != nil {
		t.Fatal(err)
	}
	// A restart with the same repo copy keeps the hub edit.
	imported, err = h.ImportRepoTools(repoFS("Echo", "echo one"))
	if err != nil || len(imported) != 0 {
		t.Fatalf("unchanged repo re-imported: %v %v", imported, err)
	}
	if tool, _ = h.toolFull("echo"); tool.Version != 2 || !strings.Contains(tool.ToolMD, "edited") {
		t.Fatalf("hub edit lost: %+v", tool)
	}
	// Changing the repo copy imports it as a new version.
	imported, _ = h.ImportRepoTools(repoFS("Echo", "echo two"))
	if len(imported) != 1 {
		t.Fatalf("changed repo not imported: %v", imported)
	}
	tool, _ = h.toolFull("echo")
	if tool.Version != 3 || tool.ToolMD != "# echo\n" || tool.Versions[0].Note != "From repo" {
		t.Fatalf("after repo change: %+v", tool)
	}
	// Tools that can't be imported (no tool.json, project without a project) are skipped
	// and retried next start rather than recorded.
	for _, name := range []string{"broken", "needs"} {
		if _, err := h.toolRow(name); err == nil {
			t.Errorf("%s imported", name)
		}
	}
	var n int
	h.db.QueryRow("SELECT COUNT(*) FROM tool_repo_imports").Scan(&n)
	if n != 1 {
		t.Fatalf("%d hashes recorded, want 1", n)
	}
}

func TestImportRepoToolsKeepsExistingProject(t *testing.T) {
	h, _, _ := testHub(t)
	metadataExec(t, h.db, "INSERT INTO projects(id,name,node_id) VALUES('p1','Personal','laptop')")
	fsys := repoFS("Echo", "x")
	fsys["tools/needs/tool.json"] = &fstest.MapFile{Data: []byte(
		`{"summary":"s","scope":"project","platforms":["linux"],"run":"x","project":"personal"}`)}
	if _, err := h.ImportRepoTools(fsys); err != nil {
		t.Fatal(err)
	}
	tool, err := h.toolFull("needs")
	if err != nil || tool.ProjectID != "p1" {
		t.Fatalf("project tool %+v %v", tool, err)
	}
	// The same tool without "project" updates in place and keeps p1.
	fsys["tools/needs/tool.json"] = &fstest.MapFile{Data: []byte(
		`{"summary":"s2","scope":"project","platforms":["linux"],"run":"x"}`)}
	h.ImportRepoTools(fsys)
	if tool, _ = h.toolFull("needs"); tool.ProjectID != "p1" || tool.Summary != "s2" {
		t.Fatalf("project lost: %+v", tool)
	}
}

// The tools shipped in the repo must all load.
func TestShippedRepoToolsAreValid(t *testing.T) {
	h, _, _ := testHub(t)
	fsys := osDirFS(t, "../../tools")
	tools, err := loadRepoTools(fsys)
	if err != nil || len(tools) != 9 {
		t.Fatalf("%d tools, %v", len(tools), err)
	}
	embedded, err := loadRepoTools(switchboard.RepoTools)
	if err != nil || len(embedded) != len(tools) {
		t.Fatalf("embedded %d tools, %v", len(embedded), err)
	}
	for i := range tools {
		if embedded[i].hash != tools[i].hash {
			t.Errorf("%s: embedded copy differs from tools/", tools[i].in.name)
		}
	}
	for _, rt := range tools {
		in := rt.in
		if in.scope == "project" {
			continue // needs a project; imports onto the hub's existing one
		}
		if err := h.validTool(in); err != nil {
			t.Errorf("%s: %v", in.name, err)
		}
	}
}

func osDirFS(t *testing.T, dir string) fs.FS {
	t.Helper()
	return subTools{os.DirFS(dir)}
}

// subTools serves dir's content under "tools/", like the embedded root.
type subTools struct{ fs.FS }

func (s subTools) Open(name string) (fs.File, error) {
	if name == "tools" {
		return s.FS.Open(".")
	}
	return s.FS.Open(strings.TrimPrefix(name, "tools/"))
}

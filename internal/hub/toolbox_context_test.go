package hub

import (
	"strings"
	"testing"
)

func addTestTool(t *testing.T, h *Hub, name, summary, scope, project string) {
	t.Helper()
	metadataExec(t, h.db,
		"INSERT INTO tools(name,summary,scope,project_id,platforms,tool_md,run,files) "+
			"VALUES(?,?,?,?,'[]','','','{}')", name, summary, scope, project)
}

func TestToolboxInContext(t *testing.T) {
	h, _, _ := testHub(t)
	if got := h.toolboxSection("personal"); got != "" {
		t.Fatalf("no tools should add nothing: %q", got)
	}
	addTestTool(t, h, "bill-split", "Split a restaurant bill between people", "shared", "")
	addTestTool(t, h, "shot", "Take a screenshot of a URL", "shared", "")
	addTestTool(t, h, "hub-state", "Show hub health and jobs", "project", "personal")
	addTestTool(t, h, "hub-deploy", "Deploy the hub", "project", "personal")
	addTestTool(t, h, "other-only", "Other project's tool", "project", "other")
	full := h.composeContext("personal", "", nil, "", "")
	for _, want := range []string{
		"Toolbox (saved scripts for this project; get_tool <name> to read and run one):",
		"\n- bill-split: Split a restaurant bill between people",
		"\n- hub-deploy: Deploy the hub",
		"\n- hub-state: ", "\n- shot: ", "web_search and web_fetch", "market_search",
	} {
		if !strings.Contains(full, want) {
			t.Fatalf("missing %q in\n%s", want, full)
		}
	}
	if strings.Contains(full, "other-only") {
		t.Fatal("another project's tool leaked")
	}
	if h.toolboxSection("") != "" {
		t.Fatal("empty project should have no toolbox")
	}
	t.Log(full)
}

func TestToolboxCap(t *testing.T) {
	h, _, _ := testHub(t)
	for i := range 30 {
		addTestTool(t, h, "tool-"+string(rune('a'+i%26))+string(rune('a'+i/26)),
			strings.Repeat("long summary ", 30), "shared", "")
	}
	sec := h.toolboxSection("p")
	if len(sec) > toolboxMaxBytes+300 || !strings.Contains(sec, "more: call list_tools.") {
		t.Fatalf("not capped (%d): %s", len(sec), sec)
	}
}

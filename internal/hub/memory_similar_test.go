package hub

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/example/switchboard/internal/proto"
)

func TestMemorySimilarityAndConflicts(t *testing.T) {
	if !negates("Don't push") || !negates("do not push") || !negates("Nunca borres") ||
		negates("Deploy via make release") {
		t.Fatal("negates")
	}
	toks := memoryTokens("The Deploy", "use make release, no más!")
	if !toks["deploy"] || !toks["make"] || toks["the"] || toks["no"] || toks["más"] {
		t.Fatalf("tokens: %v", toks)
	}
	list := []Memory{
		{ID: "a", Enabled: true, Title: "Deploy", BodyMD: "Deploy production with make release script"},
		{ID: "b", Enabled: true, Title: "Deploy", BodyMD: "Deploy production with make release script now"},
		{ID: "c", Enabled: true, Title: "Deploy", BodyMD: "Never deploy production with make release script"},
		{ID: "d", Enabled: false, Title: "Deploy", BodyMD: "Deploy production with make release script"},
		{ID: "e", Enabled: true, Title: "Unrelated", BodyMD: "Postgres backups run nightly"},
	}
	got := flagMemories(list)
	if len(got["a"].Similar) != 1 || got["a"].Similar[0] != "b" {
		t.Fatalf("a similar: %+v", got["a"])
	}
	if len(got["a"].Conflicts) != 1 || got["a"].Conflicts[0] != "c" ||
		len(got["b"].Conflicts) != 1 || len(got["c"].Similar) != 0 {
		t.Fatalf("conflicts: %+v", got)
	}
	if _, ok := got["d"]; ok {
		t.Fatal("disabled memory flagged")
	}
	if _, ok := got["e"]; ok {
		t.Fatal("unrelated flagged")
	}
}

func TestMemoryUseTrackingAndOrdering(t *testing.T) {
	h, server, client := testHub(t)
	login(t, client, server.URL)
	_, s := seedMemoryProject(t, h)
	m, err := h.remember(s, "project", "fact", "Deploy via make release")
	if err != nil {
		t.Fatal(err)
	}
	if m.UseCount != 0 || m.LastUsedAt != "" {
		t.Fatalf("fresh: %+v", m)
	}
	if _, err := h.memoryContext(s); err != nil {
		t.Fatal(err)
	}
	if got, _ := h.memory(m.ID); got.UseCount != 0 {
		t.Fatal("injection counted as use")
	}
	call := func(method string, args map[string]string) any {
		t.Helper()
		out, err := h.hubCall("laptop", s.ID, method, proto.Raw(args))
		if err != nil {
			t.Fatal(method, err)
		}
		return out
	}
	call("read_memory", map[string]string{"id": m.ID})
	call("search_memory", map[string]string{"q": "release"})
	call("search_memory", map[string]string{"q": "nomatch"})
	call("update_memory", map[string]string{"id": m.ID, "text": "Deploy via make release.sh"})
	got, _ := h.memory(m.ID)
	if got.UseCount != 3 || got.LastUsedAt == "" || got.BodyMD != "Deploy via make release.sh" {
		t.Fatalf("after tools: %+v", got)
	}
	var list []Memory
	request(t, client, "GET", server.URL+"/api/projects/p/memory", nil, 200, &list)
	if list[0].SimilarIDs == nil || list[0].ConflictIDs == nil {
		t.Fatal("flag arrays must not be null")
	}

	// Within a kind, the recently used memory outranks an untouched newer one.
	metadataExec(t, h.db, `UPDATE memories SET updated_at='2020-01-01T00:00:00Z',last_used_at='2026-01-01T00:00:00Z' WHERE id=?`, m.ID)
	var other Memory
	request(t, client, "POST", server.URL+"/api/projects/p/memory",
		map[string]any{"title": "Other", "body_md": "Something unrelated entirely"}, 201, &other)
	metadataExec(t, h.db, `UPDATE memories SET updated_at='2025-01-01T00:00:00Z' WHERE id=?`, other.ID)
	inj, err := h.memoryContext(s)
	if err != nil {
		t.Fatal(err)
	}
	if len(inj.MemoryIDs) < 2 || inj.MemoryIDs[0] != m.ID {
		t.Fatalf("order: %v", inj.MemoryIDs)
	}
}

func TestRememberReportsSimilar(t *testing.T) {
	h, _, _ := testHub(t)
	_, s := seedMemoryProject(t, h)
	call := func(text string) []byte {
		out, err := h.hubCall("laptop", s.ID, "remember", proto.Raw(map[string]string{"scope": "project", "text": text}))
		if err != nil {
			t.Fatal(err)
		}
		raw, _ := json.Marshal(out)
		return raw
	}
	if first := call("Deploy production with make release script"); strings.Contains(string(first), `"similar":`) {
		t.Fatalf("first: %s", first)
	}
	var got struct {
		ID      string
		Similar []struct{ ID, Title string }
		Hint    string
	}
	json.Unmarshal(call("Deploy production with make release script today"), &got)
	if got.ID == "" || len(got.Similar) != 1 || got.Hint == "" {
		t.Fatalf("second: %+v", got)
	}
}

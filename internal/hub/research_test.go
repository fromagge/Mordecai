package hub

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/example/switchboard/internal/proto"
)

const researchReport = `# Best budget kettle

Short intro paragraph about kettles.

| Model | Price | Confidence |
|---|---|---|
| Alpha | COP 100 | High |
| Beta | COP 120 | low |

Caveat: prices checked once.`

func researchSetup(
	t *testing.T,
) (*Hub, func(method, path string, body any, want int, out any)) {
	h, server, client := testHub(t)
	login(t, client, server.URL)
	for _, p := range [][2]string{{"p", "Personal"}, {"w", "Work"}} {
		metadataExec(
			t, h.db, "INSERT INTO projects(id,name,node_id) VALUES(?,?,'laptop')", p[0], p[1],
		)
		metadataExec(
			t, h.db,
			"INSERT INTO sessions(id,project_id,node_id,agent,cwd,title,status) "+
				"VALUES(?,?,'laptop','claude','/tmp','t','sleeping')",
			"s"+p[0], p[0],
		)
	}
	return h, func(method, path string, body any, want int, out any) {
		t.Helper()
		request(t, client, method, server.URL+path, body, want, out)
	}
}

func rcall(t *testing.T, h *Hub, session, method string, args any) (map[string]any, error) {
	t.Helper()
	got, err := h.hubCall("laptop", session, method, proto.Raw(args))
	if err != nil {
		return nil, err
	}
	var out map[string]any
	if err := json.Unmarshal(proto.Raw(got), &out); err != nil {
		t.Fatal(err)
	}
	return out, nil
}

func TestResearchAddSearchGet(t *testing.T) {
	h, _ := researchSetup(t)
	add := map[string]any{
		"topic": "Budget Kettle", "question": "Which kettle?", "report_md": researchReport,
		"at": "2026-05-01", "brief": "Need a kettle",
		"pick": map[string]any{"name": "Alpha", "price": "COP 100", "confidence": "high"},
		"prices": []map[string]any{
			{"item": "Alpha", "price": "COP 100", "checked": "2026-05-01"},
		},
		"findings":     map[string]any{"red_flags": []string{"Beta leaks"}},
		"sources":      []map[string]any{{"title": "Review", "url": "http://x", "kind": "web"}},
		"notes_append": "Prefer steel.",
	}
	got, err := rcall(t, h, "sp", "research_add", add)
	if err != nil {
		t.Fatal(err)
	}
	if got["topic"] != "budget-kettle" || got["investigation_id"].(float64) != 1 {
		t.Fatalf("add: %v", got)
	}

	found, err := rcall(t, h, "sp", "research_search", map[string]any{"q": "STEEL"})
	if err != nil {
		t.Fatal(err)
	}
	topics := found["topics"].([]any)
	if len(topics) != 1 ||
		!strings.Contains(topics[0].(map[string]any)["snippet"].(string), "steel") {
		t.Fatalf("topic search: %v", found)
	}
	found, _ = rcall(t, h, "sp", "research_search", map[string]any{"q": "intro paragraph"})
	invs := found["investigations"].([]any)
	if len(invs) != 1 || invs[0].(map[string]any)["topic"] != "budget-kettle" ||
		invs[0].(map[string]any)["snippet"] == "" {
		t.Fatalf("investigation search: %v", found)
	}
	found, _ = rcall(t, h, "sp", "research_search", map[string]any{"q": "kettle", "topic": "nope"})
	if len(found["investigations"].([]any)) != 0 {
		t.Fatalf("topic filter: %v", found)
	}

	topic, err := rcall(t, h, "sp", "research_get", map[string]any{"topic": "budget kettle"})
	if err != nil {
		t.Fatal(err)
	}
	if topic["notes_md"] == "" || topic["pick_card"].(map[string]any)["investigation_id"] != "1" ||
		len(topic["investigation_list"].([]any)) != 1 {
		t.Fatalf("get topic: %v", topic)
	}
	inv, err := rcall(t, h, "sp", "research_get", map[string]any{"id": 1})
	if err != nil {
		t.Fatal(err)
	}
	if inv["topic_name"] != "Budget Kettle" || inv["summary"] != "Best budget kettle" ||
		strings.Contains(inv["method_md"].(string), "Alpha") {
		t.Fatalf("get investigation: %v", inv)
	}
}

func TestResearchDedupeAndTable(t *testing.T) {
	h, _ := researchSetup(t)
	add := map[string]any{
		"topic": "kettle", "question": "Q?", "report_md": researchReport, "at": "2026-05-01",
	}
	rcall(t, h, "sp", "research_add", add)
	add["answer"] = "Alpha"
	got, _ := rcall(t, h, "sp", "research_add", add)
	if got["investigation_id"].(float64) != 1 || got["created"] != false {
		t.Fatalf("dedupe: %v", got)
	}
	add["at"] = "2026-05-02"
	got, _ = rcall(t, h, "sp", "research_add", add)
	if got["investigation_id"].(float64) != 2 {
		t.Fatalf("new date: %v", got)
	}
	inv, _ := rcall(t, h, "sp", "research_get", map[string]any{"id": "1"})
	if inv["answer"] != "Alpha" {
		t.Fatalf("update: %v", inv)
	}
	cols := inv["columns"].([]any)
	rows := inv["rows"].([]any)
	if len(cols) != 2 || cols[1] != "Price" || len(rows) != 2 ||
		rows[0].(map[string]any)["confidence"] != "high" ||
		rows[1].(map[string]any)["confidence"] != "low" ||
		len(rows[0].(map[string]any)["cells"].([]any)) != 2 {
		t.Fatalf("table: %v %v", cols, rows)
	}
	cols2, rows2, _ := parseReport("|a|b|\n|-|-|\n|1|2|")
	if len(cols2) != 2 || rows2[0].Confidence != "med" {
		t.Fatalf("default confidence: %v %v", cols2, rows2)
	}
	if c, r, _ := parseReport("no table"); len(c) != 0 || len(r) != 0 {
		t.Fatal("phantom table")
	}
	if _, err := rcall(t, h, "sp", "research_add", map[string]any{"topic": "x"}); err == nil {
		t.Fatal("missing question accepted")
	}
}

func TestResearchPersonalOnly(t *testing.T) {
	h, _ := researchSetup(t)
	for _, m := range []string{"research_add", "research_search", "research_get"} {
		_, err := rcall(t, h, "sw", m, map[string]any{
			"topic": "k", "question": "q", "report_md": "x", "q": "k",
		})
		if err == nil ||
			err.Error() != "research tools are only available in the Personal project" {
			t.Fatalf("%s: %v", m, err)
		}
	}
}

func TestResearchREST(t *testing.T) {
	h, do := researchSetup(t)
	var list []map[string]any
	do("GET", "/api/research", nil, 200, &list)
	if list == nil || len(list) != 0 {
		t.Fatalf("empty list: %v", list)
	}
	rcall(t, h, "sp", "research_add", map[string]any{
		"topic": "kettle", "question": "Q?", "report_md": researchReport, "at": "2026-05-01",
		"pick": map[string]any{"name": "Alpha", "price": "COP 100"},
	})
	do("GET", "/api/research", nil, 200, &list)
	if len(list) != 1 || list[0]["slug"] != "kettle" || list[0]["investigations"].(float64) != 1 ||
		list[0]["pick"].(map[string]any)["name"] != "Alpha" || list[0]["running"] != nil {
		t.Fatalf("list: %v", list)
	}
	var topic map[string]any
	do("GET", "/api/research/kettle", nil, 200, &topic)
	if v, ok := topic["videos_list"].([]any); !ok || len(v) != 0 {
		t.Fatalf("videos_list: %v", topic["videos_list"])
	}
	f := topic["findings"].(map[string]any)
	for _, k := range []string{"agreed", "disagreed", "red_flags", "prices"} {
		if v, ok := f[k].([]any); !ok || len(v) != 0 {
			t.Fatalf("findings.%s: %v", k, f[k])
		}
	}
	if topic["pick_card"].(map[string]any)["confidence"] != "med" {
		t.Fatalf("pick_card: %v", topic["pick_card"])
	}
	var inv map[string]any
	do("GET", "/api/research/kettle/investigations/1", nil, 200, &inv)
	for _, k := range []string{"sources", "not_verified", "folded", "steps", "columns", "rows"} {
		if v, ok := inv[k].([]any); !ok || (k == "steps" && len(v) != 0) {
			t.Fatalf("investigation.%s: %v", k, inv[k])
		}
	}
	if inv["slug"] != "kettle" || inv["id"] != "1" || inv["status"] != "done" ||
		inv["duration_s"] != nil {
		t.Fatalf("investigation: %v", inv)
	}
	do("GET", "/api/research/other/investigations/1", nil, 404, nil)
	do("GET", "/api/research/missing", nil, 404, nil)
}

func TestResearchListSearchAndCategory(t *testing.T) {
	h, do := researchSetup(t)
	rcall(t, h, "sp", "research_add", map[string]any{
		"topic": "kettle", "question": "Q?", "report_md": researchReport, "at": "2026-05-01",
		"category": "  Kitchen ",
	})
	rcall(t, h, "sp", "research_add", map[string]any{
		"topic": "gpu", "question": "Which card for inference?", "at": "2026-05-02",
		"report_md": "Zebra-quantum cards win.", "category": "GPUs",
		"pick": map[string]any{"name": "RTX 3090"},
	})
	// An existing topic keeps its category unless a new one is given.
	rcall(t, h, "sp", "research_add", map[string]any{
		"topic": "kettle", "question": "Q2?", "report_md": "More.", "at": "2026-05-03",
	})
	var list []map[string]any
	do("GET", "/api/research", nil, 200, &list)
	if len(list) != 2 {
		t.Fatalf("list: %v", list)
	}
	cats := map[string]string{}
	for _, s := range list {
		cats[s["slug"].(string)] = s["category"].(string)
		if _, ok := s["match"]; ok {
			t.Fatalf("match without q: %v", s)
		}
	}
	if cats["kettle"] != "Kitchen" || cats["gpu"] != "GPUs" {
		t.Fatalf("categories: %v", cats)
	}
	for q, want := range map[string]string{
		"KITCHEN": "kettle", "zebra": "gpu", "rtx": "gpu", "inference": "gpu", "caveat": "kettle",
	} {
		do("GET", "/api/research?q="+q, nil, 200, &list)
		if len(list) != 1 || list[0]["slug"] != want || list[0]["match"] == "" {
			t.Fatalf("q=%s: %v", q, list)
		}
	}
	do("GET", "/api/research?q=nothing-here", nil, 200, &list)
	if list == nil || len(list) != 0 {
		t.Fatalf("no match: %v", list)
	}
	do("GET", "/api/research?q=100%25", nil, 200, &list)
	if len(list) != 0 {
		t.Fatalf("percent should be literal: %v", list)
	}
}

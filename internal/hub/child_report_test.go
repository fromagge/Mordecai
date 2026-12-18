package hub

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestFinishedChildReportsOnceAndOutlivesDeletion(t *testing.T) {
	h, sent := handoffFixture(t)
	metadataExec(t, h.db,
		"INSERT INTO session_events(session_id,seq,json) VALUES('s',4,'{\"type\":\"result\"}')")
	metadataExec(t, h.db, "UPDATE sessions SET read_seq=4,attention_seq=4 WHERE id='s'")
	out, err := h.hubCall("laptop", "s", "handoff", json.RawMessage(
		`{"title":"Export job, part 2","brief_md":"Finish it"}`))
	if err != nil {
		t.Fatal(err)
	}
	id := out.(map[string]string)["chat_id"]
	if start := lastStart(sent(), id); start == nil ||
		!strings.Contains(start.Prompt, "2-4 line report") {
		t.Fatalf("prompt: %+v", start)
	}
	startsBefore := 0
	for _, m := range sent() {
		if m.Type == "session.start" || m.Type == "session.input" {
			startsBefore++
		}
	}
	a := Analysis{Outcome: "done", OneLine: "Export shipped, deploy d42"}
	raw, _ := json.Marshal(a)
	metadataExec(t, h.db,
		"INSERT OR REPLACE INTO session_analysis(session_id,status,result) VALUES(?,'done',?)",
		id, string(raw))
	kids, err := h.children("s")
	if err != nil || len(kids) != 1 || kids[0].OneLine != a.OneLine || kids[0].Deleted {
		t.Fatalf("live kids = %+v, %v", kids, err)
	}
	child, _ := h.session(id)
	h.reportChild(child, a, false)
	if p, _ := h.session("s"); p.AttentionSeq != 4 || p.ReadSeq >= p.AttentionSeq {
		t.Fatalf("parent badge: attention %d read %d", p.AttentionSeq, p.ReadSeq)
	}
	if err = h.removeSession(child, false); err != nil {
		t.Fatal(err)
	}
	kids, err = h.children("s")
	if err != nil || len(kids) != 1 || !kids[0].Deleted || kids[0].OneLine != a.OneLine ||
		kids[0].Outcome != "done" || kids[0].Title != "Export job, part 2" || kids[0].EndedAt == "" {
		t.Fatalf("kids after delete = %+v, %v", kids, err)
	}
	var n int
	h.db.QueryRow("SELECT count(*) FROM child_reports WHERE parent_id='s'").Scan(&n)
	if n != 1 {
		t.Fatalf("reports = %d", n)
	}
	after := 0
	for _, m := range sent() {
		if m.Type == "session.start" || m.Type == "session.input" {
			after++
		}
	}
	if after != startsBefore {
		t.Fatal("a report started a turn")
	}
	if kids[0].Report != "↳ Export job, part 2 finished: Export shipped, deploy d42" {
		t.Fatalf("report = %q", kids[0].Report)
	}
}

func TestChildDeletedBeforeFinishingStillReports(t *testing.T) {
	h, _ := handoffFixture(t)
	out, _ := h.hubCall("laptop", "s", "handoff", json.RawMessage(`{"title":"Part 2","brief_md":"x"}`))
	child, _ := h.session(out.(map[string]string)["chat_id"])
	if err := h.removeSession(child, true); err != nil {
		t.Fatal(err)
	}
	kids, _ := h.children("s")
	if len(kids) != 1 || !kids[0].Deleted || kids[0].Report != "↳ Part 2 was deleted" {
		t.Fatalf("kids = %+v", kids)
	}
}

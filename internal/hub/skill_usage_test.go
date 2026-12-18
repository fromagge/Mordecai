package hub

import (
	"context"
	"testing"
)

func TestSkillUsageCountsSkillCalls(t *testing.T) {
	h, _, _ := testHub(t)
	metadataExec(t, h.db, `INSERT INTO projects(id,name,node_id) VALUES('p','P','laptop')`)
	metadataExec(t, h.db,
		`INSERT INTO sessions(id,project_id,node_id,agent,cwd,title,status)
		VALUES('s','p','laptop','claude','/x','t','running')`)
	events := []string{
		`{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Skill",` +
			`"input":{"skill":"superpowers:brainstorming"}}]}}`,
		`{"type":"assistant","message":{"content":[{"type":"text","text":"x"},` +
			`{"type":"tool_use","name":"Skill","input":{"skill":"brainstorming"}},` +
			`{"type":"tool_use","name":"Skill","input":{"skill":"gsap"}}]}}`,
		// Mentions of the word or other tools don't count.
		`{"type":"assistant","message":{"content":[{"type":"text","text":"\"Skill\""}]}}`,
		`{"type":"user","message":{"content":[{"type":"tool_use","name":"Skill",` +
			`"input":{"skill":"gsap"}}]}}`,
	}
	for i, ev := range events {
		metadataExec(t, h.db,
			`INSERT INTO session_events(session_id,seq,json) VALUES('s',?,?)`, i+1, ev)
	}
	got := h.skillUsage(context.Background())
	if got["brainstorming"].Count != 2 || got["gsap"].Count != 1 || len(got) != 2 {
		t.Fatalf("usage = %+v", got)
	}
	if got["brainstorming"].Last == "" {
		t.Fatal("no last-used time")
	}
}

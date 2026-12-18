package hub

import (
	"strings"
	"testing"
	"time"

	"github.com/example/switchboard/internal/proto"
)

func TestSweepDropsImportsWithMissingTranscript(t *testing.T) {
	h, _, _ := testHub(t)
	metadataExec(t, h.db,
		"INSERT INTO projects(id,name,node_id,default_agent) VALUES('p','Project','laptop','claude')")
	gone, kept := "~/.claude/projects/-r/gone.jsonl", "~/.claude/projects/-r/kept.jsonl"
	for _, s := range []struct{ id, path, src string }{
		{"gone", gone, "imported"},
		{"kept", kept, "imported"},
		{"resumed", gone, "imported"},
		{"parent", gone, "imported"},
		{"child", "", "live"},
	} {
		metadataExec(t, h.db,
			`INSERT INTO sessions(id,project_id,node_id,agent,cwd,title,status,source,import_path)
			VALUES(?,'p','laptop','claude','/r',?,'sleeping',?,?)`,
			s.id, s.id, s.src, s.path)
	}
	metadataExec(t, h.db, "UPDATE sessions SET hub_started=1 WHERE id='resumed'")
	metadataExec(t, h.db, "UPDATE sessions SET parent_id='parent' WHERE id='child'")
	peer := &peer{
		send:    make(chan proto.Message, 100),
		pending: map[string]chan proto.Message{},
		done:    make(chan struct{}),
	}
	h.mu.Lock()
	h.nodes["laptop"] = peer
	h.mu.Unlock()
	defer func() { h.mu.Lock(); delete(h.nodes, "laptop"); h.mu.Unlock() }()
	done := make(chan struct{})
	go func() { h.sweepMissingImports(); close(done) }()
	var m proto.Message
	for m.Method != "history.missing" {
		select {
		case m = <-peer.send:
		case <-time.After(2 * time.Second):
			t.Fatal("history.missing not sent")
		}
	}
	if p := string(m.Params); !strings.Contains(p, "gone.jsonl") || !strings.Contains(p, "kept.jsonl") {
		t.Fatalf("params %s", p)
	}
	h.mu.Lock()
	err := h.nodeMessage("laptop", peer, proto.Message{
		Type: "reply", ID: m.ID, OK: true,
		Result: proto.Raw(map[string]any{"missing": []string{gone}}),
	})
	h.mu.Unlock()
	if err != nil {
		t.Fatal(err)
	}
	select {
	case <-done:
	case <-time.After(5 * time.Second):
		t.Fatal("sweep did not finish")
	}
	if _, err := h.session("gone"); err == nil {
		t.Fatal("chat with missing transcript kept")
	}
	for _, id := range []string{"kept", "resumed", "parent", "child"} {
		if _, err := h.session(id); err != nil {
			t.Fatalf("%s removed: %v", id, err)
		}
	}
	// A second sweep inside the interval does nothing.
	h.sweepMissingImports()
	select {
	case m := <-peer.send:
		if m.Method == "history.missing" {
			t.Fatal("swept again within the interval")
		}
	default:
	}
}

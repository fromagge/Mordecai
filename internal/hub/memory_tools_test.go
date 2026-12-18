package hub

import (
	"testing"

	"github.com/example/switchboard/internal/proto"
)

func TestAgentUpdateAndForgetMemory(t *testing.T) {
	h, _, _ := testHub(t)
	_, s := seedMemoryProject(t, h)
	save := func(m Memory, user bool) Memory {
		t.Helper()
		m.Scope, m.Kind, m.Enabled = "project", "fact", true
		if m.ProjectID == "" {
			m.ProjectID = "p"
		}
		if m.Source == "" {
			m.Source = "generated"
		}
		out, err := h.saveMemory(m, user)
		if err != nil {
			t.Fatal(err)
		}
		return out
	}
	call := func(method string, params map[string]string) (any, error) {
		return h.hubCall("laptop", s.ID, method, proto.Raw(params))
	}
	gen := save(Memory{Title: "Deploy", BodyMD: "Deploy restarts the hub, long story..."}, false)
	dup := save(Memory{Title: "Deploy again", BodyMD: "Deploying restarts the hub."}, false)
	userMem := save(Memory{Title: "Mine", BodyMD: "User wrote this", Source: "user"}, true)
	pinned := save(Memory{Title: "Pinned", BodyMD: "Pinned fact", Pinned: true}, false)
	file := save(
		Memory{Title: "File", BodyMD: "From file", Source: "cli", SourcePath: "a.md"},
		false,
	)
	other := save(Memory{ProjectID: "other", Title: "Other", BodyMD: "Other project"}, false)

	got, err := call("update_memory", map[string]string{
		"id": gen.ID, "text": "Deploy restarts the hub; check no chat is mid-turn.",
	})
	if err != nil {
		t.Fatal(err)
	}
	m := got.(Memory)
	if m.ID != gen.ID || m.Title != "Deploy restarts the hub; check no chat is mid-turn." ||
		m.UserEdited || m.Source != "generated" {
		t.Fatalf("%+v", m)
	}
	if _, err = call("forget_memory", map[string]string{"id": dup.ID}); err != nil {
		t.Fatal(err)
	}
	if _, err = h.memory(dup.ID); err == nil {
		t.Fatal("memory not deleted")
	}
	for _, id := range []string{userMem.ID, pinned.ID, file.ID, other.ID, "missing"} {
		if _, err = call("forget_memory", map[string]string{"id": id}); err == nil {
			t.Fatal("forget accepted protected memory", id)
		}
		if _, err = call("update_memory", map[string]string{"id": id, "text": "x"}); err == nil {
			t.Fatal("update accepted protected memory", id)
		}
	}
	if _, err = call("update_memory", map[string]string{"id": gen.ID, "text": " "}); err == nil {
		t.Fatal("update accepted empty text")
	}
}

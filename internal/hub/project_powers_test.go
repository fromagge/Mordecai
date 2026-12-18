package hub

import (
	"context"
	"testing"

	"github.com/example/switchboard/internal/proto"
)

func TestProjectPowersPersistAndRideSessionStart(t *testing.T) {
	h, server, client := testHub(t)
	login(t, client, server.URL)
	metadataExec(t, h.db, "INSERT INTO nodes(id,agents) VALUES('laptop','[]')")
	var project Project
	request(
		t, client, "POST", server.URL+"/api/projects",
		map[string]string{"name": "Personal", "node_id": "laptop", "default_agent": "claude"},
		201, &project,
	)
	if project.Powers {
		t.Fatal("powers default on")
	}
	var other Project
	request(
		t, client, "POST", server.URL+"/api/projects",
		map[string]string{"name": "Work", "node_id": "laptop", "default_agent": "claude"},
		201, &other,
	)
	request(
		t, client, "PATCH", server.URL+"/api/projects/"+project.ID,
		map[string]bool{"powers": true}, 200, &project,
	)
	if !project.Powers {
		t.Fatal("patch did not set powers")
	}
	if got, err := h.project(project.ID); err != nil || !got.Powers {
		t.Fatalf("not persisted: %+v %v", got, err)
	}
	if got, _ := h.project(other.ID); got.Powers {
		t.Fatal("powers leaked to another project")
	}
	sent := recordingLaptop(t, h)
	for _, c := range []struct {
		id, project string
		want        bool
	}{{"s1", project.ID, true}, {"s2", other.ID, false}} {
		metadataExec(
			t, h.db,
			`INSERT INTO sessions(id,project_id,node_id,agent,cwd,title,status)
			VALUES(?,?,'laptop','claude','/repo','Chat','idle')`,
			c.id, c.project,
		)
		s, _ := h.session(c.id)
		if err := h.startSession(context.Background(), s, "hi"); err != nil {
			t.Fatal(err)
		}
		var start *proto.Message
		for _, m := range sent() {
			if m.Type == "session.start" && m.SessionID == c.id {
				m := m
				start = &m
			}
		}
		if start == nil || start.Powers != c.want {
			t.Fatalf("%s: session.start = %+v, want powers=%v", c.id, start, c.want)
		}
	}
}

package node

import (
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/example/switchboard/internal/proto"
)

func TestAskUserQuestionAnswers(t *testing.T) {
	events := make(chan proto.Message, 8)
	bridge, err := newPermissionBridge(func(raw json.RawMessage) {
		var m proto.Message
		json.Unmarshal(raw, &m)
		events <- m
	})
	if err != nil {
		t.Fatal(err)
	}
	defer bridge.Close()
	input := `{"questions":[{"question":"Color?","header":"C","options":[{"label":"Blue"}],"multiSelect":false}]}`
	result := make(chan permissionDecision, 2)
	ask := func() {
		result <- forwardPermission(bridge.path, permissionRequest{
			ToolName: "AskUserQuestion",
			Input:    json.RawMessage(input),
		})
	}
	go ask()
	request := <-events
	err = bridge.Answer(proto.Message{
		RequestID: request.RequestID,
		Behavior:  "allow",
		Always:    true,
		Answers:   map[string]string{"Color?": "Blue"},
	})
	if err != nil {
		t.Fatal(err)
	}
	decision := <-result
	var updated struct {
		Questions json.RawMessage   `json:"questions"`
		Answers   map[string]string `json:"answers"`
	}
	if err := json.Unmarshal(decision.UpdatedInput, &updated); err != nil {
		t.Fatal(err)
	}
	if decision.Behavior != "allow" || updated.Answers["Color?"] != "Blue" ||
		!strings.Contains(string(updated.Questions), "Color?") {
		t.Fatalf("decision: %+v", decision)
	}
	if response := <-events; response.Answers["Color?"] != "Blue" {
		t.Fatalf("response event lacks answers: %+v", response)
	}
	go ask()
	select {
	case <-events:
	case <-time.After(time.Second):
		t.Fatal("question was remembered")
	}
}

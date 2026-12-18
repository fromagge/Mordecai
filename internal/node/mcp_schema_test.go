package node

import (
	"encoding/json"
	"testing"
)

func TestKnowledgeToolSchemasHaveRequiredArrays(t *testing.T) {
	b, err := json.Marshal(knowledgeTools())
	if err != nil {
		t.Fatal(err)
	}
	var tools []struct {
		Name        string `json:"name"`
		InputSchema struct {
			Required *[]string `json:"required"`
		} `json:"inputSchema"`
	}
	if err := json.Unmarshal(b, &tools); err != nil {
		t.Fatal(err)
	}
	for _, tool := range tools {
		if tool.InputSchema.Required == nil {
			t.Errorf("%s: required is null", tool.Name)
		}
	}
}

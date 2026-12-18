package node

import (
	"encoding/json"
	"fmt"
	"slices"

	"github.com/example/switchboard/internal/proto"
)

const (
	deleteChatsTool = "delete_chats"
	// deleteChatsCard is the tool name the approval card shows.
	deleteChatsCard = "mcp__switchboard__" + deleteChatsTool
)

func deleteChatsToolDef() any {
	return map[string]any{
		"name": deleteChatsTool,
		"description": "Delete chats in this project (each with the chats started from it). " +
			"The user must confirm every call on a card that lists the chats; it cannot be " +
			"pre-approved. Pass one id per call to confirm one by one, or many ids to " +
			"confirm them all at once. Find ids with search_chats or related_chats. " +
			"This chat and the chats it was started from cannot be deleted.",
		"inputSchema": map[string]any{
			"type": "object",
			"properties": map[string]any{
				"ids": map[string]any{
					"type":        "array",
					"items":       map[string]any{"type": "string"},
					"minItems":    1,
					"maxItems":    50,
					"description": "Chat ids to delete",
				},
			},
			"required":             []string{"ids"},
			"additionalProperties": false,
		},
	}
}

// deleteChats runs here, inside the node, so neither the CLI's permission mode
// nor a direct socket call can skip the card: the hub checks the chats, the
// user confirms them, and only then does the hub delete.
func (b *permissionBridge) deleteChats(params json.RawMessage) (any, error) {
	preview, err := b.hub("delete_chats_preview", params)
	if err != nil {
		return nil, err
	}
	input := proto.Raw(preview)
	if raw, ok := preview.(json.RawMessage); ok {
		input = raw
	}
	decision := b.ask(permissionRequest{ToolName: deleteChatsCard, Input: input})
	if decision.Behavior != "allow" {
		return nil, fmt.Errorf("not deleted: %s", decision.Message)
	}
	return b.hub("delete_chats_confirmed", decision.UpdatedInput)
}

// pickedChats is the ids the user left ticked on the card (all when the answer
// names none); it never reaches past the chats the card listed.
func pickedChats(card json.RawMessage, answer string) ([]string, error) {
	var listed struct {
		Chats []struct {
			ID string `json:"id"`
		} `json:"chats"`
	}
	json.Unmarshal(card, &listed)
	all := []string{}
	for _, c := range listed.Chats {
		all = append(all, c.ID)
	}
	if answer == "" {
		return all, nil
	}
	var picked []string
	if err := json.Unmarshal([]byte(answer), &picked); err != nil {
		return nil, fmt.Errorf("invalid chat selection")
	}
	out := []string{}
	for _, id := range picked {
		if slices.Contains(all, id) && !slices.Contains(out, id) {
			out = append(out, id)
		}
	}
	if len(out) == 0 {
		return nil, fmt.Errorf("no chats selected")
	}
	return out, nil
}

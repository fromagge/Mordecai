package node

import (
	"encoding/json"
	"fmt"

	"github.com/example/switchboard/internal/proto"
)

const (
	compressTool = "compress"
	// compressCard is the tool name the approval card shows.
	compressCard = "mcp__switchboard__" + compressTool
)

func compressToolDef() any {
	return map[string]any{
		"name": compressTool,
		"description": "Compress this chat and every chat started from it into ONE fresh chat " +
			"that carries a short brief; the old chats move to Deleted. Call it with no " +
			"arguments when the user asks you to compress yourself: the user confirms on a " +
			"card, then you end your turn and are asked to write the brief. When asked to " +
			"write the brief, call it with title and brief_md (under 60 lines of bullets) and " +
			"nothing else.",
		"inputSchema": map[string]any{
			"type": "object",
			"properties": map[string]any{
				"title": map[string]any{
					"type":        "string",
					"description": "Title of the new chat",
				},
				"brief_md": map[string]any{
					"type":        "string",
					"description": "The brief, markdown bullets",
				},
			},
			"required":             []string{},
			"additionalProperties": false,
		},
	}
}

// compress runs here, inside the node, so a direct socket call cannot skip the card: unless the
// hub itself asked the chat for its brief, the user confirms on a card before anything is queued.
func (b *permissionBridge) compress(params json.RawMessage) (any, error) {
	preview, err := b.hub("compress_preview", params)
	if err != nil {
		return nil, err
	}
	raw := proto.Raw(preview)
	if r, ok := preview.(json.RawMessage); ok {
		raw = r
	}
	var p struct {
		Asked bool `json:"asked"`
	}
	json.Unmarshal(raw, &p)
	if !p.Asked {
		decision := b.ask(permissionRequest{ToolName: compressCard, Input: raw})
		if decision.Behavior != "allow" {
			return nil, fmt.Errorf("not compressed: %s", decision.Message)
		}
	}
	return b.hub("compress_confirmed", params)
}

package node

import (
	"encoding/json"
	"fmt"
	"io"
	"os"
	"slices"
	"sort"
	"strconv"
	"strings"

	"github.com/example/switchboard/internal/proto"
)

// Managed (enterprise) Claude installs refuse Switchboard's MCP server, so the
// same tools are offered as a command chats run from Bash:
//
//	switchboard-node tool <name> key=value ...   (or one JSON object)
//
// The runner exports the chat's bridge socket as SWITCHBOARD_SOCKET and tells
// the agent about the command in its system prompt (see cliToolsPrompt).

const toolSocketEnv = "SWITCHBOARD_SOCKET"

// cliToolDefs lists what the command offers: what the MCP server lists.
func cliToolDefs(socket string) []map[string]any {
	defs := append(knowledgeTools(), shareMediaTool())
	if enabled, err := forwardKnowledge(socket, "slack_enabled", nil); err == nil &&
		string(enabled.(json.RawMessage)) == "true" {
		defs = append(defs, slackTools()...)
	}
	if enabled, err := forwardKnowledge(socket, "web_enabled", nil); err == nil &&
		string(enabled.(json.RawMessage)) == "true" {
		defs = append(defs, webTools()...)
	}
	out := []map[string]any{}
	for _, d := range defs {
		out = append(out, d.(map[string]any))
	}
	return out
}

func cliToolsPrompt(exe string) string {
	return "\n\nSwitchboard tools from Bash: " +
		"this machine's managed Claude settings block Switchboard's MCP server, " +
		"so every Switchboard tool named in these instructions " +
		"(related_chats, read_chat, search_chats, remember, share_note, handoff, add_todo, " +
		"share_media, slack_* and the rest) runs as a command instead: " +
		strconv.Quote(
			exe,
		) + " tool <name> key=value ... (quote values with spaces; or pass one JSON object). " +
		strconv.Quote(
			exe,
		) + " tool list prints every tool and its arguments. " +
		"Results print as JSON; Slack posts and uploads still ask the user first."
}

// RunTool is the `tool` subcommand. It returns the process exit code.
func RunTool(args []string, stdout, stderr io.Writer) int {
	socket := os.Getenv(toolSocketEnv)
	if socket == "" {
		fmt.Fprintln(
			stderr,
			"SWITCHBOARD_SOCKET is not set: run this from a Switchboard chat's shell",
		)
		return 2
	}
	if len(args) == 0 || args[0] == "list" || args[0] == "help" || args[0] == "--help" {
		for _, d := range cliToolDefs(socket) {
			schema, _ := d["inputSchema"].(map[string]any)
			props, _ := schema["properties"].(map[string]any)
			required, _ := schema["required"].([]string)
			keys := []string{}
			for k := range props {
				keys = append(keys, k)
			}
			sort.Strings(keys)
			params := []string{}
			for _, k := range keys {
				t, _ := props[k].(map[string]any)["type"].(string)
				if !slices.Contains(required, k) {
					k = "[" + k + "]"
				}
				params = append(params, k+"="+t)
			}
			fmt.Fprintf(
				stdout,
				"%s %s\n    %s\n",
				d["name"],
				strings.Join(params, " "),
				d["description"],
			)
		}
		return 0
	}
	name := args[0]
	var def map[string]any
	for _, d := range cliToolDefs(socket) {
		if d["name"] == name {
			def = d
		}
	}
	if def == nil {
		fmt.Fprintf(stderr, "unknown tool %q; run `tool list`\n", name)
		return 2
	}
	params, err := cliArgs(def, args[1:])
	if err != nil {
		fmt.Fprintln(stderr, err)
		return 2
	}
	if takesPaths(name) {
		params = absPathArgs(params)
	}
	// Over MCP, only the read-only Slack tools are pre-approved; the rest
	// show the approval card. Ask the same way before running them here.
	if isSlackTool(name) && !slices.Contains(slackReadTools(), name) {
		decision := forwardPermission(
			socket,
			permissionRequest{ToolName: "mcp__switchboard__" + name, Input: params},
		)
		if decision.Behavior != "allow" {
			fmt.Fprintln(stderr, "denied:", decision.Message)
			return 1
		}
	}
	value, err := forwardKnowledge(socket, name, params)
	if err != nil {
		fmt.Fprintln(stderr, err)
		return 1
	}
	fmt.Fprintln(stdout, string(proto.Raw(value)))
	return 0
}

// cliArgs turns key=value pairs (typed by the tool's schema) or a single
// JSON object into the tool's arguments.
func cliArgs(def map[string]any, args []string) (json.RawMessage, error) {
	if len(args) == 1 && strings.HasPrefix(strings.TrimSpace(args[0]), "{") {
		var obj map[string]any
		if err := json.Unmarshal([]byte(args[0]), &obj); err != nil {
			return nil, fmt.Errorf("invalid JSON arguments: %v", err)
		}
		return proto.Raw(obj), nil
	}
	props, _ := def["inputSchema"].(map[string]any)["properties"].(map[string]any)
	out := map[string]any{}
	for _, arg := range args {
		key, value, ok := strings.Cut(arg, "=")
		key = strings.TrimLeft(key, "-")
		prop, known := props[key].(map[string]any)
		if !ok || !known {
			return nil, fmt.Errorf(
				"bad argument %q: use key=value with one of the tool's arguments (see `tool list`)",
				arg,
			)
		}
		switch prop["type"] {
		case "array":
			// Repeat the key for several values: paths=a.png paths=b.png
			list, _ := out[key].([]any)
			out[key] = append(list, value)
		case "integer", "number":
			n, err := strconv.ParseFloat(value, 64)
			if err != nil {
				return nil, fmt.Errorf("%s must be a number", key)
			}
			out[key] = n
		default:
			out[key] = value
		}
	}
	return proto.Raw(out), nil
}

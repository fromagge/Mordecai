package node

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net"
	"time"

	"github.com/example/switchboard/internal/proto"
)

// toHub sends a message the hub doesn't answer; with the hub away (or the queue full) it's dropped.
func (n *Node) toHub(m proto.Message) {
	select {
	case n.replies <- m:
	default:
	}
}

func (n *Node) callHub(session, method string, params json.RawMessage) (any, error) {
	var token [16]byte
	if _, err := rand.Read(token[:]); err != nil {
		return nil, err
	}
	id := hex.EncodeToString(token[:])
	ch := make(chan proto.Message, 1)
	n.mu.Lock()
	if n.draining {
		n.mu.Unlock()
		return nil, fmt.Errorf("node is shutting down")
	}
	n.hubPending[id] = ch
	n.activityLocked()
	n.mu.Unlock()
	defer func() { n.mu.Lock(); delete(n.hubPending, id); n.activityLocked(); n.mu.Unlock() }()
	wait := 45 * time.Second
	if isWebTool(method) {
		wait = 5 * time.Minute // the shared browser queues and paces page loads
	}
	ctx, cancel := context.WithTimeout(context.Background(), wait)
	defer cancel()
	select {
	case n.replies <- proto.Message{
		Type:      "hub.call",
		ID:        id,
		SessionID: session,
		Method:    method,
		Params:    params,
	}:
	case <-ctx.Done():
		return nil, ctx.Err()
	}
	select {
	case reply := <-ch:
		if !reply.OK {
			return nil, fmt.Errorf("%s", reply.Error)
		}
		return reply.Result, nil
	case <-ctx.Done():
		return nil, ctx.Err()
	}
}
func knowledgeTools() []any {
	str := func() map[string]any { return map[string]any{"type": "string"} }
	tool := func(name, description string, properties map[string]any, required ...string) any {
		if required == nil {
			required = []string{}
		}
		return map[string]any{
			"name":        name,
			"description": description,
			"inputSchema": map[string]any{
				"type":                 "object",
				"properties":           properties,
				"required":             required,
				"additionalProperties": false,
			},
		}
	}
	return []any{
		tool(
			"read_memory",
			"Read the full text of a memory in this project.",
			map[string]any{"id": str()},
			"id",
		),
		tool(
			"search_memory",
			"Search project memories with a literal FTS phrase; optionally filter scope.",
			map[string]any{
				"q": str(),
				"scope": map[string]any{
					"type": "string",
					"enum": []string{"project", "workstream", "chat", "global"},
				},
			},
			"q",
		),
		tool(
			"remember",
			"Save durable knowledge or preferences for future chats. Scope global is for how the "+
				"user wants to work in every project. Never include secrets.",
			map[string]any{
				"text": str(),
				"scope": map[string]any{
					"type": "string",
					"enum": []string{"chat", "workstream", "project", "global"},
				},
				"kind": str(),
			},
			"text",
			"scope",
		),
		tool(
			"update_memory",
			"Rewrite a project memory by id to merge duplicates or fix stale or wordy text. "+
				"Not for memories the user wrote, edited or pinned. Never include secrets.",
			map[string]any{"id": str(), "text": str(), "title": str()},
			"id",
			"text",
		),
		tool(
			"forget_memory",
			"Delete a project memory by id that is duplicated, stale or wrong. "+
				"Not for memories the user wrote, edited or pinned.",
			map[string]any{"id": str()},
			"id",
		),
		tool(
			"related_chats",
			"Check what other open and recent chats in this workstream are doing "+
				"before starting overlapping work.",
			map[string]any{
				"scope": map[string]any{
					"type": "string",
					"enum": []string{"ticket", "workstream", "project"},
				},
			},
			"scope",
		),
		tool(
			"read_chat",
			"Read another chat's summary or up to 20 recent events "+
				"to recover decisions and avoid duplicated work.",
			map[string]any{
				"chat_id": str(),
				"mode":    map[string]any{"type": "string", "enum": []string{"summary", "recent"}},
				"n":       map[string]any{"type": "integer", "minimum": 1, "maximum": 20},
			},
			"chat_id",
			"mode",
		),
		tool(
			"search_chats",
			"Search this project's prior chats for evidence, decisions and solutions "+
				"before investigating again.",
			map[string]any{"q": str()},
			"q",
		),
		tool(
			"share_note",
			"Share a concrete finding, decision or coordination note with other chats. "+
				"Use to_chat_id for a targeted note; ticket scopes a broadcast. "+
				"Notes expire after days (default 14, max 90); use 1 for short-lived "+
				"coordination and remember for durable facts. "+
				"urgent: true wakes the target chat now instead of waiting for its next "+
				"message. Only with to_chat_id, only when the target must act soon; "+
				"a chat woken by a note cannot wake others.",
			map[string]any{
				"text":       str(),
				"ticket":     str(),
				"to_chat_id": str(),
				"days":       map[string]any{"type": "integer", "minimum": 1, "maximum": 90},
				"urgent":     map[string]any{"type": "boolean"},
			},
			"text",
		),
		tool(
			"handoff",
			"Continue this work in a fresh chat when this one is long. brief_md is a short "+
				"handoff note for an agent with none of this conversation (goal, state, "+
				"decisions, what is done by file/commit/branch path, what is next, open "+
				"questions); title is a short name for the new chat. Starts the new chat.",
			map[string]any{"title": str(), "brief_md": str()},
			"title",
			"brief_md",
		),
		tool(
			"split",
			"Split planned work into separate task chats instead of doing it all in this "+
				"long chat. Use it when a plan has 2+ parts that can each be done from a short "+
				"brief (files, branches, decisions, acceptance checks; under 40 lines, no "+
				"pasted content). Each task gets a key, title, brief_md, optional model "+
				"(opus for hard design, sonnet for building, haiku for simple jobs) and "+
				"optional after (keys it must wait for). Tasks run on their own, at most 2 at "+
				"a time; you get all their reports in one message when they finish, so end "+
				"your turn after calling it.",
			map[string]any{
				"tasks": map[string]any{
					"type":     "array",
					"minItems": 2,
					"maxItems": 8,
					"items": map[string]any{
						"type": "object",
						"properties": map[string]any{
							"key":      str(),
							"title":    str(),
							"brief_md": str(),
							"model": map[string]any{
								"type": "string",
								"enum": []string{"opus", "sonnet", "haiku"},
							},
							"after": map[string]any{"type": "array", "items": str()},
						},
						"required": []string{"key", "title", "brief_md"},
					},
				},
			},
			"tasks",
		),
		tool(
			"report",
			"Task chats of a split plan only: report the task done or blocked with a short "+
				"note (under 20 lines: what changed, branch and commits, tests run, open "+
				"issues). Call it once at the end, then stop.",
			map[string]any{
				"status": map[string]any{"type": "string", "enum": []string{"done", "blocked"}},
				"note":   str(),
			},
			"status",
			"note",
		),
		tool(
			"workstream_digest",
			"Read accumulated workstream state, decisions, gotchas and open questions before changing it.",
			map[string]any{},
		),
		tool(
			"add_todo",
			"Save a follow-up todo for later when the user asks for a todo, task or reminder. "+
				"details must carry enough context (goal, decisions, files, links) "+
				"to act on it in a future chat.",
			map[string]any{"title": str(), "details": str(), "ticket": str()},
			"title",
			"details",
		),
		tool("list_todos", "List this project's open todos.", map[string]any{}),
		tool(
			"complete_todo",
			"Mark a todo done once its work is finished.",
			map[string]any{"id": map[string]any{"type": "integer"}},
			"id",
		),
		tool(
			"ticket_digest",
			"Read the accumulated context for a Jira ticket before working on it.",
			map[string]any{"key": str()},
			"key",
		),
		tool(
			"add_routine",
			"Save a routine in this project when the user asks for a routine, "+
				"a recurring check or something to run again later. "+
				"instructions must be a complete, standalone prompt "+
				"(goal, sources, steps, output format). "+
				"Optional schedule: manual (default), daily or weekdays at time HH:MM in tz "+
				"(IANA zone, e.g. America/Panama; ask the user if unsure), "+
				"or interval every N hours.",
			map[string]any{
				"title": str(), "instructions": str(), "agent": str(),
				"schedule": map[string]any{"type": "object", "properties": map[string]any{
					"kind": map[string]any{
						"type": "string",
						"enum": []string{"manual", "daily", "weekdays", "interval"},
					},
					"time": str(), "tz": str(),
					"hours": map[string]any{"type": "integer", "minimum": 1, "maximum": 720},
				}},
			},
			"title",
			"instructions",
		),
		tool(
			"list_routines",
			"List this project's routines (title, schedule, how many runs, what earlier runs learned).",
			map[string]any{},
		),
		tool(
			"list_tools",
			"List the reusable scripts (tools) available in this project: its own and shared ones. "+
				"Check this before writing a one-off script.",
			map[string]any{},
		),
		tool(
			"get_tool",
			"Read a tool's TOOL.md, run command and files, then run it as documented.",
			map[string]any{"name": str()},
			"name",
		),
		tool(
			"save_tool",
			"Save a script worth reusing as a tool, or add a new version of an existing one. "+
				"tool_md documents it, run is the command to call it, files maps file names to "+
				"contents (plain names, no folders). note is a one-line change summary. "+
				"Keep scope \"project\" (the default) for scripts specific to this project's "+
				"workflow; use \"shared\" only for general-purpose tools useful in any project.",
			map[string]any{
				"name": str(), "summary": str(), "tool_md": str(), "run": str(),
				"scope": map[string]any{"type": "string", "enum": []string{"project", "shared"}},
				"platforms": map[string]any{
					"type":  "array",
					"items": map[string]any{"type": "string", "enum": []string{"linux", "macos"}},
				},
				"files":  map[string]any{"type": "object", "additionalProperties": str()},
				"note":   str(),
				"detail": str(),
			},
			"name",
			"summary",
			"tool_md",
			"run",
		),
		tool(
			"research_add",
			"Inject or transform an existing investigation into the Research store (Personal "+
				"project only). Give the topic (name or slug; created if missing), the question "+
				"and the full answer as report_md; the first markdown table in it becomes the "+
				"comparison table. Optionally set the topic's pick, prices, findings, sources, "+
				"not_verified, notes_append, brief and category (category: optional short group for "+
				"the Research page, e.g. GPUs, Bikes, Kitchen). The same topic, question and at update the "+
				"earlier entry instead of adding a duplicate.",
			map[string]any{
				"topic":     str(),
				"question":  str(),
				"report_md": str(),
				"summary":   str(),
				"answer":    str(),
				"model":     str(),
				"at":        str(),
				"chat_id":   str(),
				"brief":     str(),
				"category":  str(),
				"pick": map[string]any{"type": "object", "properties": map[string]any{
					"name": str(), "why": str(), "price": str(), "checked": str(),
					"source": str(), "source_url": str(),
					"confidence": map[string]any{
						"type": "string", "enum": []string{"high", "med", "low"},
					},
				}},
				"prices": map[string]any{"type": "array", "items": map[string]any{
					"type": "object",
					"properties": map[string]any{
						"item": str(), "price": str(), "checked": str(), "source": str(),
						"source_url": str(),
					},
				}},
				"findings": map[string]any{"type": "object", "properties": map[string]any{
					"agreed":    map[string]any{"type": "array", "items": str()},
					"disagreed": map[string]any{"type": "array", "items": str()},
					"red_flags": map[string]any{"type": "array", "items": str()},
				}},
				"sources": map[string]any{"type": "array", "items": map[string]any{
					"type": "object",
					"properties": map[string]any{
						"kind":  map[string]any{"type": "string", "enum": []string{"video", "web"}},
						"title": str(), "detail": str(), "url": str(),
					},
				}},
				"not_verified": map[string]any{"type": "array", "items": str()},
				"notes_append": str(),
			},
			"topic",
			"question",
			"report_md",
		),
		tool(
			"research_search",
			"Search the Research store (Personal project only): topics and past investigations, "+
				"case-insensitive, with a short snippet around the first match. Use before "+
				"researching something again. Optionally limit to one topic.",
			map[string]any{
				"q":     str(),
				"topic": str(),
				"limit": map[string]any{"type": "integer", "minimum": 1, "maximum": 50},
			},
			"q",
		),
		tool(
			"research_get",
			"Read from the Research store (Personal project only): a topic (pick, findings, "+
				"notes and its investigations) by topic name or slug, or one full investigation "+
				"by id.",
			map[string]any{"topic": str(), "id": map[string]any{"type": "integer"}},
		),
		tool(
			"recipe_add",
			"Save a recipe to the Recipes page (Personal project only) when the user asks to "+
				"keep or add one. recipe is the same JSON as a ```recipe block: {title, subtitle, "+
				"image, serves, prep, cook, ingredients: [{group, items: [{qty, item}]}], "+
				"steps: [{title, text}], tip, source, url}. A recipe with the same title is replaced.",
			map[string]any{"recipe": map[string]any{"type": "object"}},
			"recipe",
		),
		tool(
			"recipe_search",
			"Search saved recipes on the Recipes page (Personal project only) by title or any "+
				"word in them; empty q lists all.",
			map[string]any{"q": str()},
		),
		tool(
			"routine_learn",
			"Only in a routine run: replace the routine's learnings with your improved version "+
				"(what to check first, sources, shortcuts, pitfalls, what the user wants) "+
				"so the next run is faster and better.",
			map[string]any{"learnings": str()},
			"learnings",
		),
		deleteChatsToolDef(),
		compressToolDef(),
	}
}
func isKnowledgeTool(name string) bool {
	switch name {
	case "read_memory",
		"search_memory",
		"remember",
		"update_memory",
		"forget_memory",
		"related_chats",
		"read_chat",
		"search_chats",
		"share_note",
		"handoff",
		"split",
		"report",
		"workstream_digest",
		"ticket_digest",
		"add_todo",
		"list_todos",
		"complete_todo",
		"add_routine",
		"list_routines",
		"list_tools",
		"get_tool",
		"save_tool",
		"research_add",
		"research_search",
		"research_get",
		"recipe_add",
		"recipe_search",
		"routine_learn",
		deleteChatsTool,
		compressTool:
		return true
	}
	return false
}
func forwardKnowledge(socket, method string, params json.RawMessage) (any, error) {
	conn, err := net.DialTimeout("unix", socket, 5*time.Second)
	if err != nil {
		return nil, err
	}
	defer conn.Close()
	wait := 50 * time.Second
	if method == deleteChatsTool || method == compressTool {
		wait = 30 * time.Minute // waits on the user's confirmation card
	}
	conn.SetDeadline(time.Now().Add(wait))
	if err = json.NewEncoder(conn).Encode(
		permissionRequest{Method: method, Params: params},
	); err != nil {
		return nil, err
	}
	var response struct {
		Result json.RawMessage `json:"result"`
		Error  string          `json:"error"`
	}
	if err = json.NewDecoder(conn).Decode(&response); err != nil {
		return nil, err
	}
	if response.Error != "" {
		return nil, fmt.Errorf("%s", response.Error)
	}
	return response.Result, nil
}

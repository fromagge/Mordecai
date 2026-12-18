package node

import (
	"bufio"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"os"
	"path/filepath"
	"strings"
	"sync"

	"github.com/example/switchboard/internal/proto"
)

const askUserQuestion = "AskUserQuestion"

type permissionRequest struct {
	Method    string          `json:"method,omitempty"`
	Params    json.RawMessage `json:"params,omitempty"`
	ToolName  string          `json:"tool_name"`
	Input     json.RawMessage `json:"input"`
	ToolUseID string          `json:"tool_use_id"`
}

type permissionDecision struct {
	Behavior     string          `json:"behavior"`
	UpdatedInput json.RawMessage `json:"updatedInput,omitempty"`
	Message      string          `json:"message,omitempty"`
}

type pendingPermission struct {
	request permissionRequest
	answer  chan permissionDecision
}

type permissionBridge struct {
	hub      func(string, json.RawMessage) (any, error)
	path     string
	listener net.Listener
	done     chan struct{}
	once     sync.Once
	mu       sync.Mutex
	pending  map[string]pendingPermission
	remember map[string]bool
	emit     func(json.RawMessage)
}

func newPermissionBridge(emit func(json.RawMessage)) (*permissionBridge, error) {
	dir, err := os.MkdirTemp("", "sb-perm-")
	if err != nil {
		return nil, err
	}
	path := filepath.Join(dir, "s")
	listener, err := net.Listen("unix", path)
	if err != nil {
		os.RemoveAll(dir)
		return nil, err
	}
	b := &permissionBridge{
		path:     path,
		listener: listener,
		done:     make(chan struct{}),
		pending:  map[string]pendingPermission{},
		remember: map[string]bool{},
		emit:     emit,
	}
	go func() {
		for {
			conn, err := listener.Accept()
			if err != nil {
				return
			}
			go b.serve(conn)
		}
	}()
	return b, nil
}

func (b *permissionBridge) Close() {
	b.once.Do(func() {
		b.mu.Lock()
		for id, pending := range b.pending {
			decision := permissionDecision{Behavior: "deny", Message: "session ended"}
			b.emit(proto.Raw(map[string]any{
				"type":       "permission_response",
				"request_id": id,
				"behavior":   decision.Behavior,
				"message":    decision.Message,
				"always":     false,
			}))
			pending.answer <- decision
			delete(b.pending, id)
		}
		close(b.done)
		b.mu.Unlock()
		b.listener.Close()
		os.RemoveAll(filepath.Dir(b.path))
	})
}

func (b *permissionBridge) serve(conn net.Conn) {
	defer conn.Close()
	finished := make(chan struct{})
	defer close(finished)
	go func() {
		select {
		case <-b.done:
			conn.Close()
		case <-finished:
		}
	}()
	var request permissionRequest
	if err := json.NewDecoder(io.LimitReader(conn, 8<<20)).Decode(&request); err != nil ||
		(request.Method == "" && !validPermissionRequest(request)) {
		json.NewEncoder(conn).
			Encode(permissionDecision{Behavior: "deny", Message: "invalid permission request"})
		return
	}
	if request.Method != "" {
		var result any
		err := fmt.Errorf("hub unavailable")
		switch {
		case b.hub == nil:
		case request.Method == deleteChatsTool:
			result, err = b.deleteChats(request.Params)
		case request.Method == compressTool:
			result, err = b.compress(request.Params)
		case strings.HasPrefix(request.Method, deleteChatsTool+"_"),
			strings.HasPrefix(request.Method, compressTool+"_"):
			err = fmt.Errorf("unknown method")
		default:
			result, err = b.hub(request.Method, request.Params)
		}
		response := map[string]any{"result": result}
		if err != nil {
			response["error"] = err.Error()
		}
		json.NewEncoder(conn).Encode(response)
		return
	}
	decision := b.ask(request)
	json.NewEncoder(conn).Encode(decision)
}

// ask shows the approval card for request and waits for the user's answer.
func (b *permissionBridge) ask(request permissionRequest) permissionDecision {
	ended := permissionDecision{Behavior: "deny", Message: "session ended"}
	var token [16]byte
	if _, err := rand.Read(token[:]); err != nil {
		return permissionDecision{Behavior: "deny", Message: "no request id"}
	}
	id := hex.EncodeToString(token[:])
	pending := pendingPermission{request: request, answer: make(chan permissionDecision, 1)}
	b.mu.Lock()
	select {
	case <-b.done:
		b.mu.Unlock()
		return ended
	default:
	}
	b.pending[id] = pending
	b.emit(
		proto.Raw(
			map[string]any{
				"type":        "permission_request",
				"request_id":  id,
				"tool_name":   request.ToolName,
				"input":       request.Input,
				"tool_use_id": request.ToolUseID,
			},
		),
	)
	remembered := b.remember[permissionKey(request)] && request.ToolName != deleteChatsCard &&
		request.ToolName != compressCard
	b.mu.Unlock()
	if remembered {
		b.Answer(proto.Message{RequestID: id, Behavior: "allow", Always: true})
	}
	defer func() {
		b.mu.Lock()
		delete(b.pending, id)
		b.mu.Unlock()
	}()
	select {
	case decision := <-pending.answer:
		return decision
	case <-b.done:
		return ended
	}
}

// Remember only identical tool/input pairs for this process lifetime. An
// approval for one shell command must not grant permission for other commands.
func permissionKey(request permissionRequest) string {
	var input any
	json.Unmarshal(request.Input, &input)
	return request.ToolName + ":" + string(proto.Raw(input))
}

func validPermissionRequest(request permissionRequest) bool {
	var input map[string]json.RawMessage
	return request.ToolName != "" && json.Unmarshal(request.Input, &input) == nil && input != nil
}

func (b *permissionBridge) Answer(m proto.Message) error {
	if m.Behavior != "allow" && m.Behavior != "deny" {
		return fmt.Errorf("invalid permission behavior")
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	pending, ok := b.pending[m.RequestID]
	if !ok {
		return fmt.Errorf("unknown or answered permission request")
	}
	decision := permissionDecision{Behavior: m.Behavior, Message: m.Message}
	if m.Behavior == "allow" {
		decision.Message = ""
		decision.UpdatedInput = pending.request.Input
		if pending.request.ToolName == askUserQuestion {
			m.Always = false
			if len(m.Answers) > 0 {
				input := map[string]json.RawMessage{}
				if err := json.Unmarshal(pending.request.Input, &input); err != nil {
					return fmt.Errorf("invalid question input")
				}
				input["answers"] = proto.Raw(m.Answers)
				decision.UpdatedInput = proto.Raw(input)
			}
		}
		if pending.request.ToolName == deleteChatsCard {
			m.Always = false // every delete is confirmed on its own card
			ids, err := pickedChats(pending.request.Input, m.Answers["ids"])
			if err != nil {
				return err
			}
			decision.UpdatedInput = proto.Raw(map[string][]string{"ids": ids})
		}
		if pending.request.ToolName == compressCard {
			m.Always = false // every compress is confirmed on its own card
		}
		if m.Always {
			b.remember[permissionKey(pending.request)] = true
		}
	} else if decision.Message == "" {
		decision.Message = "Denied by user"
	}
	response := map[string]any{
		"type":       "permission_response",
		"request_id": m.RequestID,
		"behavior":   m.Behavior,
		"message":    decision.Message,
		"always":     m.Always,
	}
	if m.Behavior == "allow" &&
		(pending.request.ToolName == askUserQuestion || pending.request.ToolName == deleteChatsCard) &&
		len(m.Answers) > 0 {
		response["answers"] = m.Answers
	}
	b.emit(proto.Raw(response))
	delete(b.pending, m.RequestID)
	pending.answer <- decision
	return nil
}

func ServePermissionMCP(in io.Reader, out io.Writer, socket string) error {
	scanner := bufio.NewScanner(in)
	scanner.Buffer(make([]byte, 4096), 8<<20)
	encoder := json.NewEncoder(out)
	for scanner.Scan() {
		var request struct {
			JSONRPC string          `json:"jsonrpc"`
			ID      json.RawMessage `json:"id"`
			Method  string          `json:"method"`
			Params  json.RawMessage `json:"params"`
		}
		if err := json.Unmarshal(scanner.Bytes(), &request); err != nil {
			if err = encoder.Encode(map[string]any{
				"jsonrpc": "2.0",
				"id":      nil,
				"error":   map[string]any{"code": -32700, "message": "parse error"},
			}); err != nil {
				return err
			}
			continue
		}
		if len(request.ID) == 0 {
			continue
		}
		response := map[string]any{"jsonrpc": "2.0", "id": request.ID}
		var result any
		var callErr error
		code := -32602
		switch request.Method {
		case "initialize":
			var params struct {
				ProtocolVersion string `json:"protocolVersion"`
			}
			json.Unmarshal(request.Params, &params)
			version := params.ProtocolVersion
			if version != "2024-11-05" && version != "2025-03-26" && version != "2025-06-18" {
				version = "2024-11-05"
			}
			result = map[string]any{
				"protocolVersion": version,
				"capabilities":    map[string]any{"tools": map[string]any{}},
				"serverInfo":      map[string]string{"name": "switchboard", "version": "2"},
			}
		case "ping":
			result = map[string]any{}
		case "tools/list":
			tool := map[string]any{
				"name":        "approve",
				"description": "Ask the Switchboard user for permission to use a tool",
				"inputSchema": map[string]any{
					"type": "object",
					"properties": map[string]any{
						"tool_name":   map[string]string{"type": "string"},
						"input":       map[string]string{"type": "object"},
						"tool_use_id": map[string]string{"type": "string"},
					},
					"required": []string{"tool_name", "input", "tool_use_id"},
				},
			}
			tools := append([]any{tool}, knowledgeTools()...)
			tools = append(tools, shareMediaTool())
			if enabled, err := forwardKnowledge(socket, "slack_enabled", nil); err == nil &&
				string(enabled.(json.RawMessage)) == "true" {
				tools = append(tools, slackTools()...)
			}
			if enabled, err := forwardKnowledge(socket, "web_enabled", nil); err == nil &&
				string(enabled.(json.RawMessage)) == "true" {
				tools = append(tools, webTools()...)
			}
			result = map[string]any{"tools": tools}
		case "tools/call":
			var call struct {
				Name      string          `json:"name"`
				Arguments json.RawMessage `json:"arguments"`
			}
			if json.Unmarshal(request.Params, &call) == nil &&
				(isKnowledgeTool(call.Name) || isSlackTool(call.Name) || isWebTool(call.Name) ||
					call.Name == "share_media") {
				if takesPaths(call.Name) {
					call.Arguments = absPathArgs(call.Arguments)
				}
				value, e := forwardKnowledge(socket, call.Name, call.Arguments)
				if e != nil {
					result = map[string]any{
						"isError": true,
						"content": []any{map[string]string{"type": "text", "text": e.Error()}},
					}
				} else {
					content := []any{map[string]string{"type": "text", "text": string(proto.Raw(value))}}
					if call.Name == "slack_download_files" {
						content = append(content, downloadedImages(value)...)
					}
					result = map[string]any{"content": content}
				}
				break
			}
			var params struct {
				Name      string            `json:"name"`
				Arguments permissionRequest `json:"arguments"`
			}
			if err := json.Unmarshal(request.Params, &params); err != nil ||
				params.Name != "approve" ||
				!validPermissionRequest(params.Arguments) {
				callErr = fmt.Errorf("invalid approve arguments")
				break
			}
			decision := forwardPermission(socket, params.Arguments)
			result = map[string]any{
				"content": []any{
					map[string]string{"type": "text", "text": string(proto.Raw(decision))},
				},
			}
		default:
			code = -32601
			callErr = fmt.Errorf("method not found")
		}
		if callErr != nil {
			response["error"] = map[string]any{"code": code, "message": callErr.Error()}
		} else {
			response["result"] = result
		}
		if err := encoder.Encode(response); err != nil {
			return err
		}
	}
	return scanner.Err()
}

func forwardPermission(socket string, request permissionRequest) permissionDecision {
	denied := permissionDecision{
		Behavior: "deny",
		Message:  "Switchboard permission handler unavailable",
	}
	conn, err := net.Dial("unix", socket)
	if err != nil {
		return denied
	}
	defer conn.Close()
	if err = json.NewEncoder(conn).Encode(request); err != nil {
		return denied
	}
	var decision permissionDecision
	if err = json.NewDecoder(conn).Decode(&decision); err != nil ||
		(decision.Behavior != "allow" && decision.Behavior != "deny") {
		return denied
	}
	return decision
}

package proto

import (
	"encoding/json"
	"time"
)

type LiveSession struct {
	Seq       int64  `json:"seq,omitempty"`
	SessionID string `json:"session_id"`
	Status    string `json:"status"`
}
type LiveTerminal struct {
	Seq    int64  `json:"seq,omitempty"`
	TermID string `json:"term_id"`
}
type Agent struct {
	Bin     string `json:"bin,omitempty"`
	Name    string `json:"name"`
	Kind    string `json:"kind"`
	Version string `json:"version"`
}

// Skill is one skill a node has installed for its Claude agents. Source is "repo" for a skill
// the node installed from the repo bundle, "unmanaged" for one found in the config dir's skills
// folder that it did not install (older nodes say "user"), or an installed Claude plugin's name.
type Skill struct {
	Name        string `json:"name"`
	Description string `json:"description"`
	Source      string `json:"source"`
}

type Image struct {
	MediaType string `json:"media_type"`
	DataB64   string `json:"data_b64"`
}

// File is any file the user attaches to a chat message (PDF, Excel, CSV…).
// The hub stores it (ID) before the node saves it for the agent; DataB64 is
// dropped once stored.
type File struct {
	Name      string `json:"name"`
	MediaType string `json:"media_type,omitempty"`
	DataB64   string `json:"data_b64,omitempty"`
	ID        string `json:"id,omitempty"`
	Size      int64  `json:"size,omitempty"`
}

const MaxFrameSize = 40 << 20

type Message struct {
	// Encoded caches this message's JSON when it fans out to many browsers.
	Encoded          []byte            `json:"-"`
	Injected         json.RawMessage   `json:"injected,omitempty"`
	ContextNotes     json.RawMessage   `json:"context_notes,omitempty"`
	Job              json.RawMessage   `json:"job,omitempty"`
	AIHealth         json.RawMessage   `json:"ai_health,omitempty"`
	GPU              json.RawMessage   `json:"gpu,omitempty"`
	Note             json.RawMessage   `json:"note,omitempty"`
	Todo             json.RawMessage   `json:"todo,omitempty"`
	WorkTicket       json.RawMessage   `json:"work_ticket,omitempty"`
	Routine          json.RawMessage   `json:"routine,omitempty"`
	Images           []Image           `json:"images,omitempty"`
	Files            []File            `json:"files,omitempty"`
	ResumeSessionID  string            `json:"resume_session_id,omitempty"`
	URL              string            `json:"url,omitempty"`
	SHA256           string            `json:"sha256,omitempty"`
	Session          json.RawMessage   `json:"session,omitempty"`
	Terminal         json.RawMessage   `json:"terminal,omitempty"`
	PermissionSocket string            `json:"-"`
	AttachDir        string            `json:"-"`
	IdleTimeout      time.Duration     `json:"-"`
	BackgroundCap    time.Duration     `json:"-"`
	Sessions         []LiveSession     `json:"sessions,omitempty"`
	Terminals        []LiveTerminal    `json:"terminals,omitempty"`
	Reason           string            `json:"reason,omitempty"`
	RequestID        string            `json:"request_id,omitempty"`
	Behavior         string            `json:"behavior,omitempty"`
	Message          string            `json:"message,omitempty"`
	Always           bool              `json:"always,omitempty"`
	Answers          map[string]string `json:"answers,omitempty"`
	Title            string            `json:"title,omitempty"`
	ProjectID        string            `json:"project_id,omitempty"`
	Powers           bool              `json:"powers,omitempty"`
	Type             string            `json:"type"`
	ID               string            `json:"id,omitempty"`
	OK               bool              `json:"ok,omitempty"`
	Result           json.RawMessage   `json:"result,omitempty"`
	Error            string            `json:"error,omitempty"`
	NodeID           string            `json:"node_id,omitempty"`
	Hostname         string            `json:"hostname,omitempty"`
	OS               string            `json:"os,omitempty"`
	Arch             string            `json:"arch,omitempty"`
	Version          string            `json:"version,omitempty"`
	Features         []string          `json:"features,omitempty"`
	Agents           []Agent           `json:"agents,omitempty"`
	Skills           []Skill           `json:"skills,omitempty"`
	DisallowedSkills []string          `json:"disallowed_skills,omitempty"`
	SessionID        string            `json:"session_id,omitempty"`
	Agent            string            `json:"agent,omitempty"`
	Cwd              string            `json:"cwd,omitempty"`
	Prompt           string            `json:"prompt,omitempty"`
	ResumeID         string            `json:"resume_id,omitempty"`
	Model            string            `json:"model,omitempty"`
	PermissionMode   string            `json:"permission_mode,omitempty"`
	SystemAppend     string            `json:"system_append,omitempty"`
	Text             string            `json:"text,omitempty"`
	FirstSeq         int64             `json:"first_seq,omitempty"`
	Seq              int64             `json:"seq,omitempty"`
	HistLimit        int64             `json:"hist_limit,omitempty"`
	Event            json.RawMessage   `json:"event,omitempty"`
	Code             int               `json:"code,omitempty"`
	TermID           string            `json:"term_id,omitempty"`
	Cols             uint16            `json:"cols,omitempty"`
	Rows             uint16            `json:"rows,omitempty"`
	Cmd              []string          `json:"cmd,omitempty"`
	DataB64          string            `json:"data_b64,omitempty"`
	Stream           string            `json:"stream,omitempty"`
	Method           string            `json:"method,omitempty"`
	Params           json.RawMessage   `json:"params,omitempty"`
	Online           bool              `json:"online,omitempty"`
}

func (m Message) MarshalJSON() ([]byte, error) {
	type wire Message
	b, err := json.Marshal(wire(m))
	if err != nil {
		return nil, err
	}
	if m.Type == "reply" || m.Type == "session.exit" || m.Type == "term.exit" ||
		m.Type == "node.status" {
		var v map[string]json.RawMessage
		if err = json.Unmarshal(b, &v); err != nil {
			return nil, err
		}
		if m.Type == "reply" {
			v["ok"], _ = json.Marshal(m.OK)
		}
		if m.Type == "session.exit" || m.Type == "term.exit" {
			v["code"], _ = json.Marshal(m.Code)
		}
		if m.Type == "node.status" {
			v["online"], _ = json.Marshal(m.Online)
			features := m.Features
			if features == nil {
				features = []string{}
			}
			v["features"], _ = json.Marshal(features)
		}
		return json.Marshal(v)
	}
	return b, nil
}
func (m Message) StreamName() string {
	if m.Type == "memory.updated" || m.Type == "roles.updated" || m.Type == "session.updated" ||
		m.Type == "terminal.updated" ||
		m.Type == "job.updated" ||
		m.Type == "ai_health.updated" ||
		m.Type == "board.note" ||
		m.Type == "todo.updated" ||
		m.Type == "todo.deleted" ||
		m.Type == "work_ticket.updated" ||
		m.Type == "work_ticket.deleted" ||
		m.Type == "routine.updated" ||
		m.Type == "routine.deleted" ||
		m.Type == "session.deleted" ||
		m.Type == "terminal.deleted" {
		return "sessions"
	}
	if m.SessionID != "" {
		return "session:" + m.SessionID
	}
	if m.TermID != "" {
		return "term:" + m.TermID
	}
	return "nodes"
}
func Raw(v any) json.RawMessage { b, _ := json.Marshal(v); return b }

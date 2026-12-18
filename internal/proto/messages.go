package proto

import "encoding/json"

type Envelope struct {
	Type string `json:"type"`
	ID   string `json:"id,omitempty"`
}
type Reply struct {
	Envelope
	OK     bool            `json:"ok"`
	Result json.RawMessage `json:"result,omitempty"`
	Error  string          `json:"error,omitempty"`
}
type Hello struct {
	Envelope
	Sessions  []LiveSession  `json:"sessions"`
	Terminals []LiveTerminal `json:"terminals"`
	NodeID    string         `json:"node_id"`
	Hostname  string         `json:"hostname"`
	OS        string         `json:"os"`
	Arch      string         `json:"arch"`
	Version   string         `json:"version"`
	Features  []string       `json:"features,omitempty"`
	Agents    []Agent        `json:"agents"`
	Skills    []Skill        `json:"skills,omitempty"`
}
type SessionStart struct {
	Injected json.RawMessage `json:"injected,omitempty"`
	Images   []Image         `json:"images,omitempty"`
	Envelope
	SessionID      string `json:"session_id"`
	Agent          string `json:"agent"`
	Cwd            string `json:"cwd"`
	Prompt         string `json:"prompt"`
	ResumeID       string `json:"resume_id,omitempty"`
	Model          string `json:"model,omitempty"`
	PermissionMode string `json:"permission_mode,omitempty"`
	SystemAppend   string `json:"system_append,omitempty"`
	Seq            int64  `json:"seq,omitempty"`
	// DisallowedSkills are skill names the Claude CLI must not load (Skill(name) deny rules).
	DisallowedSkills []string `json:"disallowed_skills,omitempty"`
}
type SessionInput struct {
	Images []Image `json:"images,omitempty"`
	Envelope
	SessionID string `json:"session_id"`
	Text      string `json:"text"`
}
type SessionControl struct {
	Envelope
	SessionID string `json:"session_id"`
}
type SessionInterrupt = SessionControl
type SessionStop = SessionControl
type SessionEvent struct {
	Envelope
	SessionID string          `json:"session_id"`
	Seq       int64           `json:"seq"`
	Event     json.RawMessage `json:"event"`
}
type SessionPermission struct {
	Envelope
	SessionID string `json:"session_id"`
	RequestID string `json:"request_id"`
	Behavior  string `json:"behavior"`
	Message   string `json:"message,omitempty"`
	Always    bool   `json:"always,omitempty"`

	Answers map[string]string `json:"answers,omitempty"`
}
type SessionExit struct {
	Reason string `json:"reason,omitempty"`
	Envelope
	SessionID string `json:"session_id"`
	Code      int    `json:"code"`
	Error     string `json:"error,omitempty"`
	Seq       int64  `json:"seq,omitempty"`
}
type TermOpen struct {
	Agent           string `json:"agent,omitempty"`
	ResumeSessionID string `json:"resume_session_id,omitempty"`
	Envelope
	TermID    string   `json:"term_id"`
	Cwd       string   `json:"cwd"`
	Cols      uint16   `json:"cols"`
	Rows      uint16   `json:"rows"`
	Cmd       []string `json:"cmd,omitempty"`
	ProjectID string   `json:"project_id,omitempty"`
	Title     string   `json:"title,omitempty"`
}
type TermInput struct {
	Envelope
	TermID  string `json:"term_id"`
	DataB64 string `json:"data_b64"`
}
type TermOutput struct {
	Envelope
	TermID  string `json:"term_id"`
	Seq     int64  `json:"seq"`
	DataB64 string `json:"data_b64"`
}
type TermResize struct {
	Envelope
	TermID string `json:"term_id"`
	Cols   uint16 `json:"cols"`
	Rows   uint16 `json:"rows"`
}
type TermClose struct {
	Envelope
	TermID string `json:"term_id"`
}
type TermExit struct {
	Envelope
	TermID string `json:"term_id"`
	Code   int    `json:"code"`
	Seq    int64  `json:"seq,omitempty"`
}
type Ack struct {
	Envelope
	Stream string `json:"stream"`
	Seq    int64  `json:"seq"`
}
type RPC struct {
	Envelope
	Method string          `json:"method"`
	Params json.RawMessage `json:"params"`
}
type Subscription struct {
	Envelope
	Stream string `json:"stream"`
}
type NodeStatus struct {
	Envelope
	NodeID   string   `json:"node_id"`
	Online   bool     `json:"online"`
	Features []string `json:"features"`
}

type SessionHistoryTruncated struct {
	Envelope
	SessionID string `json:"session_id"`
	FirstSeq  int64  `json:"first_seq"`
}

type HubCall struct {
	Envelope
	SessionID string          `json:"session_id"`
	Method    string          `json:"method"`
	Params    json.RawMessage `json:"params"`
}

type Transcript struct {
	CLISessionID string `json:"cli_session_id"`
	Path         string `json:"path"`
	Cwd          string `json:"cwd"`
	GitBranch    string `json:"git_branch"`
	FirstTS      string `json:"first_ts"`
	LastTS       string `json:"last_ts"`
	Lines        int    `json:"lines"`
	Bytes        int64  `json:"bytes"`
	Title        string `json:"title"`
	FirstPrompt  string `json:"first_prompt"`
}
type HistoryPage struct {
	Events   []json.RawMessage `json:"events"`
	NextLine int               `json:"next_line"`
	EOF      bool              `json:"eof"`
}

package hub

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"
)

// The Qwen router: one call to the local Qwen llama-server that picks a role, a workstream and a
// model tier for a new Personal chat. The answer is bound to a JSON schema whose enums are the
// real role and workstream names, so it is always valid. The prompt was tuned against the
// 68-chat evaluation (see TestQwenEval); change it only together with a new run of that.

const (
	qwenDefaultURL     = "http://127.0.0.1:8096"
	qwenDefaultTimeout = 30 * time.Second
	qwenMaxReply       = 1 << 20
)

// QwenRouter implements personalRouter against a llama-server.
type QwenRouter struct {
	URL     string
	Timeout time.Duration
	Client  *http.Client
}

// NewQwenRouter builds the router from hub.toml's [qwen].
func NewQwenRouter(c QwenConfig) *QwenRouter {
	return &QwenRouter{
		URL:     strings.TrimRight(firstNonEmptyString(c.URL, qwenDefaultURL), "/"),
		Timeout: parseDur(c.Timeout, qwenDefaultTimeout),
	}
}

type qwenAnswer struct {
	Role       string `json:"role"`
	Workstream string `json:"workstream"`
	Tier       string `json:"tier"`
}

const qwenSystem = `You route a new chat message to the right role, workstream and model tier.

ROLES
%s
WORKSTREAMS
%s
Rules for the role:
- Pick "none" (the Generalist) for personal errands, shopping, buying or comparing products,
  prices, product research, researching a topic on the web, forums or Reddit, summarizing or
  learning from a video or social media link, travel, cooking, writing letters, spreadsheets,
  general questions and quick lookups. Most of these have nothing to do with code.
- Pick an engineer role only when the message is about building, fixing, testing, deploying or
  reviewing that project's own software: its code, UI, hub, nodes, builds, bugs or features.
- If unsure, pick "none".

Rules for the workstream: pick the workstream only when the message is about that work. Pick
"new" for anything else.

Rules for the tier (the model that will answer):
- haiku: only a trivial mechanical chore or plain lookup that needs no thinking, such as renaming
  something, a one-line edit, or reading a value out; also a bare video or social media link
  with a request to summarize or fetch it, or a short note to tidy up or re-word.
- opus: only heavy work: a bug report about errors (500s, crashes, something that keeps failing)
  or an outage whose cause is unknown,
  a ticket to work through end to end, planning or designing a whole new system or feature, a request to investigate how to build
  something, or a question that needs a plan to
  package, share or set something up for other people, a
  long handoff or todo that must be turned into steps, or research that needs digging through
  many sources. A small UI tweak, a quick fix or a question is never opus.
- sonnet: ordinary work: a small fix, a question about the code, an errand, a purchase,
  a comparison.
- If unsure, pick sonnet.

Examples:
"find me a used standing desk under 5000 pesos" -> role none, workstream new, tier sonnet
"which air fryer should I buy" -> role none, workstream new, tier sonnet
"the settings page crashes when I save, fix it" -> engineer role, workstream of that project, tier sonnet
"design a new queue system for background jobs across the hub and nodes" -> engineer role, tier opus
"rename the variable foo to bar in utils.go" -> engineer role, tier haiku
"can you open this link and tell me what it is" -> role none, workstream new, tier sonnet`

func qwenRoleLines(roles []Role) (lines string, names []string, generalist bool) {
	var b strings.Builder
	for _, r := range roles {
		if !r.Enabled {
			continue
		}
		if isGeneralist(r) {
			generalist = true
			continue
		}
		desc := firstNonEmptyString(r.Description, clipPlain(r.InstructionsMD, 200), r.Name)
		fmt.Fprintf(&b, "- %q: %s\n", r.Name, strings.Join(strings.Fields(desc), " "))
		names = append(names, r.Name)
	}
	fmt.Fprintf(&b, "- %q: %s\n", routeNone, routeNoneRole)
	return b.String(), append(names, routeNone), generalist
}

func qwenWorkstreamLines(wss []Workstream) (lines string, names []string) {
	var b strings.Builder
	for _, w := range wss {
		fmt.Fprintf(&b, "- %q: %s\n", w.Name, workstreamBlurb(w))
		names = append(names, w.Name)
	}
	fmt.Fprintf(&b, "- %q: %s\n", routeNew, routeNewDesc)
	return b.String(), append(names, routeNew)
}

// qwenRequest is the chat-completions body for one routing question.
func qwenRequest(in personalRouteInput) ([]byte, []string, []string) {
	roleText, roleNames, _ := qwenRoleLines(in.Roles)
	wsText, wsNames := qwenWorkstreamLines(in.Workstreams)
	if len(in.Workstreams) == 0 {
		wsNames = []string{routeNew}
	}
	user := "Message:\n" + routeMessage(in.Prompt)
	if in.Cwd != "" {
		user = "Folder: " + in.Cwd + "\n" + user
	}
	schema := map[string]any{
		"type": "object",
		"properties": map[string]any{
			"role":       map[string]any{"enum": roleNames},
			"workstream": map[string]any{"enum": wsNames},
			"tier":       map[string]any{"enum": []string{"haiku", "sonnet", "opus"}},
		},
		"required":             []string{"role", "workstream", "tier"},
		"additionalProperties": false,
	}
	body, _ := json.Marshal(map[string]any{
		"messages": []map[string]string{
			{"role": "system", "content": fmt.Sprintf(qwenSystem, roleText, wsText)},
			{"role": "user", "content": user},
		},
		"temperature": 0,
		"max_tokens":  80,
		"response_format": map[string]any{
			"type":        "json_schema",
			"json_schema": map[string]any{"name": "route", "strict": true, "schema": schema},
		},
	})
	return body, roleNames, wsNames
}

// ask sends one routing question and returns the raw answer.
func (q *QwenRouter) ask(ctx context.Context, body []byte) (qwenAnswer, error) {
	var ans qwenAnswer
	timeout := q.Timeout
	if timeout <= 0 {
		timeout = qwenDefaultTimeout
	}
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	req, err := http.NewRequestWithContext(
		ctx, http.MethodPost, q.URL+"/v1/chat/completions", bytes.NewReader(body))
	if err != nil {
		return ans, err
	}
	req.Header.Set("Content-Type", "application/json")
	client := q.Client
	if client == nil {
		client = http.DefaultClient
	}
	resp, err := client.Do(req)
	if err != nil {
		return ans, err
	}
	defer resp.Body.Close()
	raw, err := io.ReadAll(io.LimitReader(resp.Body, qwenMaxReply))
	if err != nil {
		return ans, err
	}
	if resp.StatusCode != http.StatusOK {
		return ans, fmt.Errorf("qwen: %s: %s", resp.Status, clipPlain(string(raw), 200))
	}
	var out struct {
		Choices []struct {
			Message struct {
				Content string `json:"content"`
			} `json:"message"`
		} `json:"choices"`
		Usage struct {
			Prompt     int `json:"prompt_tokens"`
			Completion int `json:"completion_tokens"`
		} `json:"usage"`
	}
	if err := json.Unmarshal(raw, &out); err != nil || len(out.Choices) == 0 {
		return ans, errors.New("qwen: unreadable reply")
	}
	gpuNoteTokens(ctx, out.Usage.Prompt, out.Usage.Completion)
	if err := json.Unmarshal([]byte(out.Choices[0].Message.Content), &ans); err != nil {
		return ans, fmt.Errorf("qwen: bad answer: %w", err)
	}
	return ans, nil
}

// Route implements personalRouter.
func (q *QwenRouter) Route(ctx context.Context, in personalRouteInput) (personalRoute, error) {
	var out personalRoute
	body, _, _ := qwenRequest(in)
	ans, err := q.ask(ctx, body)
	if err != nil {
		return out, err
	}
	if in.WantRole {
		for _, r := range in.Roles {
			if !r.Enabled {
				continue
			}
			switch {
			case ans.Role == routeNone && isGeneralist(r), ans.Role == r.Name && !isGeneralist(r):
				out.RoleID = r.ID
			}
		}
	}
	if in.WantWorkstream && ans.Workstream != routeNew {
		for _, w := range in.Workstreams {
			if w.Name == ans.Workstream {
				out.WorkstreamID = w.ID
			}
		}
	}
	switch strings.ToLower(ans.Tier) {
	case "haiku", "sonnet", "opus":
		out.ModelTier = strings.ToLower(ans.Tier)
	}
	return out, nil
}

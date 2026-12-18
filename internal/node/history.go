package node

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"syscall"
	"time"

	"github.com/example/switchboard/internal/proto"
)

type Transcript = proto.Transcript
type HistoryPage = proto.HistoryPage

func (n *Node) analysisDir() string {
	dir := n.Config.DataDir
	if dir == "" {
		dir = Expand("~/.local/share/switchboard")
	}
	return filepath.Join(Expand(dir), "analysis")
}
func within(path, root string) bool {
	p, _ := filepath.Abs(Expand(path))
	r, _ := filepath.Abs(Expand(root))
	rel, err := filepath.Rel(r, p)
	return err == nil && rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator))
}
func transcriptEvent(raw []byte) (map[string]any, json.RawMessage) {
	var v map[string]any
	if json.Unmarshal(raw, &v) != nil {
		return nil, nil
	}
	if v["isMeta"] == true || v["isSidechain"] == true || v["sidechain"] == true {
		return v, nil
	}
	if v["type"] != "user" && v["type"] != "assistant" {
		return v, nil
	}
	m, ok := v["message"].(map[string]any)
	if !ok {
		return v, nil
	}
	if blocks, ok := m["content"].([]any); ok {
		kept := []any{}
		for _, b := range blocks {
			block, ok := b.(map[string]any)
			if !ok {
				continue
			}
			if block["type"] == "image" || block["type"] == "document" {
				continue
			}
			if block["type"] == "tool_result" {
				switch c := block["content"].(type) {
				case string:
					if len(c) > 16384 {
						block["content"] = c[:16384] + "\n[truncated by Switchboard]"
					}
				case []any:
					budget := 16384
					trimmed := []any{}
					for _, item := range c {
						x, ok := item.(map[string]any)
						if !ok || x["type"] != "text" {
							continue
						}
						t, _ := x["text"].(string)
						if len(t) > budget {
							t = t[:budget] + "\n[truncated by Switchboard]"
						}
						budget -= min(len(t), budget)
						trimmed = append(trimmed, map[string]any{"type": "text", "text": t})
						if budget == 0 {
							break
						}
					}
					block["content"] = trimmed
				}
			}
			kept = append(kept, block)
		}
		m["content"] = kept
	}
	return v, proto.Raw(
		map[string]any{"type": v["type"], "message": m, "timestamp": v["timestamp"]},
	)
}
func (n *Node) knowledgeRPC(ctx context.Context, method string, raw json.RawMessage) (any, error) {
	var p struct {
		Agent    string          `json:"agent"`
		Path     string          `json:"path"`
		FromLine int             `json:"from_line"`
		MaxBytes int             `json:"max_bytes"`
		Roots    []string        `json:"roots"`
		Model    string          `json:"model"`
		System   string          `json:"system"`
		Input    string          `json:"input"`
		Schema   json.RawMessage `json:"json_schema"`
		Session  string          `json:"session_id"`
		Images   []proto.Image   `json:"images"`
		Paths    []string        `json:"paths"`
	}
	if err := json.Unmarshal(raw, &p); err != nil {
		return nil, err
	}
	profile, err := n.profile(p.Agent)
	if err != nil {
		return nil, err
	}
	if method == "history.delete" {
		return historyDelete(profile, p.Session)
	}
	if method == "history.missing" {
		return historyMissing(profile, p.Paths), nil
	}
	if profile.Kind == "copilot" {
		switch method {
		case "analyze":
			return n.copilotAnalyze(ctx, profile, p.Model, p.System, p.Input, p.Schema)
		case "history.list":
			out, err := n.copilotHistoryList(profile, p.Roots)
			if err != nil {
				return nil, err
			}
			return map[string]any{
				"transcripts": out,
				"roots":       expandRoots(p.Roots),
				"repos":       n.repoDirs(p.Roots),
				"repo_info":   n.repoInfos(p.Roots),
			}, nil
		case "history.read":
			maxBytes := p.MaxBytes
			if maxBytes <= 0 || maxBytes > 4<<20 {
				maxBytes = 4 << 20
			}
			return n.copilotHistoryRead(profile, p.Path, p.FromLine, maxBytes)
		}
		return nil, fmt.Errorf("unknown knowledge RPC")
	}
	if profile.Kind != "claude" {
		return nil, fmt.Errorf("requires Claude profile")
	}
	if method == "analyze" {
		if !json.Valid(p.Schema) {
			return nil, fmt.Errorf("invalid JSON schema")
		}
		if err = os.MkdirAll(n.analysisDir(), 0700); err != nil {
			return nil, err
		}
		ctx, cancel := context.WithTimeout(ctx, 5*time.Minute)
		defer cancel()
		tools := ""
		if len(p.Images) > 0 {
			var paths []string
			dir, e := n.writeAnalysisImages(p.Images)
			if e != nil {
				return nil, e
			}
			defer os.RemoveAll(dir)
			tools = "Read"
			for i, img := range p.Images {
				paths = append(paths, filepath.Join(dir, imageFileName(i, img.MediaType)))
			}
			p.Input = imagePaths(p.Input, paths)
		}
		var out []byte
		var runErr, parseErr error
		var response struct {
			Structured json.RawMessage `json:"structured_output"`
			Text       string          `json:"result"`
			Cost       float64         `json:"total_cost_usd"`
			IsError    bool            `json:"is_error"`
		}
		// --strict-mcp-config keeps the user's MCP servers out of analysis, but
		// managed (enterprise) Claude installs refuse it; tools stay disabled either way.
		for _, strict := range []bool{true, false} {
			args := []string{"-p", "--no-session-persistence", "--tools", tools}
			if tools != "" {
				args = append(args, "--allowedTools", tools)
			}
			if strict {
				args = append(args, "--strict-mcp-config")
			}
			args = append(
				args,
				"--output-format",
				"json",
				"--json-schema",
				string(p.Schema),
				"--model",
				p.Model,
				"--system-prompt",
				p.System,
			)
			cmd := exec.CommandContext(ctx, Expand(profile.Bin), args...)
			cmd.Dir = n.analysisDir()
			cmd.Env = profile.environ()
			release := markProcess(cmd)
			cmd.Stdin = strings.NewReader(p.Input)
			cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
			cmd.Cancel = func() error { return syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL) }
			cmd.WaitDelay = time.Second
			out, runErr = boundedOutput(cmd)
			release()
			response.Structured, response.Text, response.Cost, response.IsError = nil, "", 0, false
			parseErr = json.Unmarshal(out, &response)
			var exit *exec.ExitError
			refused := strings.Contains(response.Text+string(out), "strict-mcp-config") ||
				(errors.As(runErr, &exit) && strings.Contains(string(exit.Stderr), "strict-mcp-config"))
			if !strict || !refused {
				break
			}
		}
		if runErr != nil || response.IsError {
			if strings.TrimSpace(response.Text) != "" {
				return nil, fmt.Errorf("analysis: %s", response.Text)
			}
			var exit *exec.ExitError
			if errors.As(runErr, &exit) {
				lines := strings.Split(strings.TrimSpace(string(exit.Stderr)), "\n")
				if len(lines) > 8 {
					lines = lines[len(lines)-8:]
				}
				if detail := strings.TrimSpace(strings.Join(lines, "\n")); detail != "" {
					return nil, fmt.Errorf("analysis: %s", detail)
				}
			}
			if runErr == nil {
				return nil, fmt.Errorf("analysis returned an error")
			}
			return nil, fmt.Errorf("analysis process: %v", runErr)
		}
		if parseErr != nil {
			return nil, parseErr
		}
		result := response.Structured
		if len(result) == 0 {
			s := strings.TrimSpace(response.Text)
			s = strings.TrimPrefix(s, "```json")
			s = strings.TrimPrefix(s, "```")
			s = strings.TrimSuffix(s, "```")
			result = json.RawMessage(strings.TrimSpace(s))
		}
		if !json.Valid(result) || string(result) == "null" {
			return nil, fmt.Errorf("analysis did not return structured JSON")
		}
		return map[string]any{"result": result, "cost_usd": response.Cost}, nil
	}
	if method == "history.list" {
		paths, err := filepath.Glob(filepath.Join(profile.configDir(), "projects", "*", "*.jsonl"))
		if err != nil {
			return nil, err
		}
		out := []Transcript{}
		for _, path := range paths {
			resolved, e := Resolve(path, []string{profile.configDir()}, false)
			if e != nil || n.checkSecretPath(path) != nil || n.checkSecretPath(resolved) != nil {
				continue
			}
			f, e := os.Open(resolved)
			if e != nil {
				return nil, e
			}
			info, e := f.Stat()
			if e != nil {
				f.Close()
				return nil, e
			}
			t := Transcript{
				Path:         path,
				CLISessionID: strings.TrimSuffix(filepath.Base(path), ".jsonl"),
				Bytes:        info.Size(),
			}
			s := bufio.NewScanner(f)
			s.Buffer(make([]byte, 4096), proto.MaxFrameSize)
			for s.Scan() {
				t.Lines++
				v, event := transcriptEvent(s.Bytes())
				if v == nil {
					continue
				}
				if v["type"] == "ai-title" {
					if x, ok := v["aiTitle"].(string); ok {
						t.Title = x
					}
				}
				if event == nil {
					continue
				}
				if x, ok := v["cwd"].(string); ok {
					t.Cwd = x
				}
				if x, ok := v["gitBranch"].(string); ok {
					t.GitBranch = x
				}
				if x, ok := v["timestamp"].(string); ok {
					if t.FirstTS == "" {
						t.FirstTS = x
					}
					t.LastTS = x
				}
				if t.FirstPrompt == "" && v["type"] == "user" {
					m, _ := v["message"].(map[string]any)
					t.FirstPrompt = messageText(m)
				}
			}
			e = s.Err()
			f.Close()
			if e != nil {
				return nil, e
			}
			if t.Cwd == "" || within(t.Cwd, n.analysisDir()) {
				continue
			}
			if len(p.Roots) > 0 {
				match := false
				for _, r := range p.Roots {
					if within(t.Cwd, r) {
						match = true
					}
				}
				if !match {
					continue
				}
			}
			out = append(out, t)
		}
		return map[string]any{
			"transcripts": out,
			"roots":       expandRoots(p.Roots),
			"repos":       n.repoDirs(p.Roots),
			"repo_info":   n.repoInfos(p.Roots),
		}, nil
	}
	if method != "history.read" {
		return nil, fmt.Errorf("unknown knowledge RPC")
	}
	return n.claudeHistoryRead(profile, p.Path, p.FromLine, p.MaxBytes)
}

func expandRoots(roots []string) []string {
	expanded := []string{}
	for _, r := range roots {
		a, _ := filepath.Abs(Expand(r))
		expanded = append(expanded, a)
	}
	return expanded
}

type RepoInfo struct {
	Path       string   `json:"path"`
	Parent     string   `json:"parent"`
	Branch     string   `json:"branch"`
	RefTickets []string `json:"ref_tickets,omitempty"`
}

var refTicket = regexp.MustCompile(`(?i)(?:^|[^A-Za-z0-9])([A-Za-z][A-Za-z0-9]+-\d+)(?:[^0-9]|$)`)

func gitRepoInfo(path, resolved string) RepoInfo {
	info := RepoInfo{Path: path, Parent: path}
	run := func(args ...string) string {
		ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		defer cancel()
		out, err := boundedOutput(
			exec.CommandContext(
				ctx,
				"git",
				append([]string{"--no-optional-locks", "-C", resolved}, args...)...),
		)
		if err != nil {
			return ""
		}
		return strings.TrimSpace(string(out))
	}
	if common := run("rev-parse", "--path-format=absolute", "--git-common-dir"); filepath.Base(
		common,
	) == ".git" {
		parent := filepath.Dir(common)
		if rel, err := filepath.Rel(filepath.Dir(resolved), parent); err == nil &&
			!strings.HasPrefix(rel, "..") {
			info.Parent = filepath.Join(filepath.Dir(path), rel)
		} else {
			info.Parent = parent
		}
	}
	info.Branch = run("branch", "--show-current")
	if info.Parent == path {
		seen := map[string]bool{}
		refs := run("for-each-ref", "--format=%(refname:short)", "refs/heads", "refs/remotes")
		for _, ref := range strings.Split(refs, "\n") {
			for _, m := range refTicket.FindAllStringSubmatch(ref, -1) {
				k := strings.ToUpper(m[1])
				if !seen[k] {
					seen[k] = true
					info.RefTickets = append(info.RefTickets, k)
				}
			}
		}
	}
	return info
}

func (n *Node) repoInfos(roots []string) []RepoInfo {
	out := []RepoInfo{}
	for _, repo := range n.repoDirs(roots) {
		resolved, err := Resolve(repo, n.Config.AllowedRoots, false)
		if err != nil {
			continue
		}
		out = append(out, gitRepoInfo(repo, resolved))
	}
	return out
}

func (n *Node) repoDirs(roots []string) []string {
	repos := []string{}
	for _, root := range expandRoots(roots) {
		resolved, e := Resolve(root, n.Config.AllowedRoots, false)
		if e != nil || n.checkSecretPath(root) != nil || n.checkSecretPath(resolved) != nil {
			continue
		}
		entries, e := os.ReadDir(resolved)
		if e != nil {
			continue
		}
		for _, entry := range entries {
			if strings.HasPrefix(entry.Name(), ".") {
				continue
			}
			path := filepath.Join(root, entry.Name())
			rp, e := Resolve(path, n.Config.AllowedRoots, false)
			if e != nil || n.checkSecretPath(path) != nil || n.checkSecretPath(rp) != nil {
				continue
			}
			if _, e := os.Stat(filepath.Join(rp, ".git")); e == nil {
				repos = append(repos, path)
			}
		}
	}
	return repos
}

func (n *Node) claudeHistoryRead(
	profile Profile,
	transcript string,
	fromLine, maxBytes int,
) (any, error) {
	p := struct {
		Path     string
		FromLine int
		MaxBytes int
	}{transcript, fromLine, maxBytes}
	if p.FromLine < 0 {
		return nil, fmt.Errorf("from_line must be nonnegative")
	}
	path, err := Resolve(p.Path, []string{profile.configDir()}, false)
	if err != nil {
		return nil, err
	}
	if n.checkSecretPath(p.Path) != nil || n.checkSecretPath(path) != nil ||
		filepath.Ext(path) != ".jsonl" {
		return nil, fmt.Errorf("transcript path denied")
	}
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	maxBytes = p.MaxBytes
	if maxBytes <= 0 || maxBytes > 4<<20 {
		maxBytes = 4 << 20
	}
	page := HistoryPage{Events: []json.RawMessage{}, NextLine: p.FromLine}
	s := bufio.NewScanner(f)
	s.Buffer(make([]byte, 4096), proto.MaxFrameSize)
	line, size := 0, 0
	for s.Scan() {
		line++
		if line <= p.FromLine {
			continue
		}
		v, event := transcriptEvent(s.Bytes())
		if p.FromLine == 0 && len(page.Events) == 0 && event != nil {
			page.Events = append(
				page.Events,
				proto.Raw(
					map[string]any{
						"type":       "system",
						"subtype":    "imported",
						"cwd":        v["cwd"],
						"git_branch": v["gitBranch"],
						"timestamp":  v["timestamp"],
					},
				),
			)
		}
		if event != nil && size+len(event) > maxBytes && size > 0 {
			return page, nil
		}
		page.NextLine = line
		if event != nil {
			if len(event) > maxBytes {
				return nil, fmt.Errorf("transcript event exceeds max_bytes")
			}
			page.Events = append(page.Events, event)
			size += len(event)
		}
	}
	if err = s.Err(); err != nil && err != io.EOF {
		return nil, err
	}
	page.EOF = true
	return page, nil
}
func messageText(m map[string]any) string {
	if m == nil {
		return ""
	}
	if s, ok := m["content"].(string); ok {
		return s
	}
	out := []string{}
	if a, ok := m["content"].([]any); ok {
		for _, b := range a {
			v, _ := b.(map[string]any)
			if v["type"] == "text" {
				s, _ := v["text"].(string)
				out = append(out, s)
			}
		}
	}
	return strings.Join(out, "\n")
}

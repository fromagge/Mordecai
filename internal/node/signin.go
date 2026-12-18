package node

import (
	"os"
	"path/filepath"
	"strings"
	"syscall"

	"github.com/example/switchboard/internal/proto"
)

// Lines an agent CLI prints when its own login (not the project's code) has
// expired. Matching is limited to stderr and to the CLI's error events, so a
// chat that merely talks about tokens never trips it.
var signInSigns = map[string][]string{
	"codex": {
		"refresh token",
		"sign in again",
		"log out and sign in",
		"unauthorized (401)",
		"not logged in",
		"codex login",
	},
	"claude": {
		"invalid api key",
		"please run /login",
		"oauth token has expired",
		"oauth token revoked",
		"authentication_error",
		"not logged in",
	},
	"copilot": {
		"no authentication information found",
		"not logged in",
		"please log in",
		"authentication required",
		"use /login",
	},
}

func (r *processRunner) agentKind() string {
	switch {
	case r.codex:
		return "codex"
	case r.copilot:
		return "copilot"
	}
	return "claude"
}

// signInCommand is what the person runs on this machine to sign the CLI back in.
func (r *processRunner) signInCommand() string {
	bin := filepath.Base(r.profile.Bin)
	switch r.agentKind() {
	case "codex":
		return bin + " logout && " + bin + " login"
	case "copilot":
		return bin + " (then type /login)"
	}
	return bin + " (then type /login)"
}

// errorLine reports whether a stdout line is one of the CLI's own error events,
// the only stdout lines worth checking for a lost login.
func errorLine(line string) bool {
	return strings.Contains(line, `"type":"error"`) || strings.Contains(line, `"turn.failed"`) ||
		(strings.Contains(line, `"type":"result"`) && strings.Contains(line, `"is_error":true`))
}

// needsSignIn checks one line of CLI output. The first time it sees the CLI's
// login has expired it tells the chat once (instead of the CLI's retry spam),
// stops the turn, and leaves the chat ready to continue after a new sign-in.
// It returns true for lines that should be dropped as noise.
func (r *processRunner) needsSignIn(kind string, line []byte) bool {
	text := string(line)
	if kind == "stdout" && !errorLine(text) {
		return false
	}
	lower := strings.ToLower(text)
	matched := false
	for _, sign := range signInSigns[r.agentKind()] {
		if strings.Contains(lower, sign) {
			matched = true
			break
		}
	}
	r.mu.Lock()
	first := matched && !r.signIn
	already := r.signIn
	if first {
		r.signIn = true
		r.reason = "signin"
	}
	r.mu.Unlock()
	if first {
		host, _ := os.Hostname()
		detail := strings.TrimSpace(text)
		if i := strings.Index(detail, "ERROR "); i >= 0 {
			detail = detail[i+6:]
		}
		if len(detail) > 300 {
			detail = detail[:300] + "…"
		}
		r.emit(
			proto.Raw(
				map[string]any{
					"type":   "auth_required",
					"agent":  r.agentKind(),
					"host":   host,
					"login":  r.signInCommand(),
					"detail": detail,
				},
			),
		)
		r.mu.Lock()
		if r.cmd != nil && r.cmd.Process != nil {
			syscall.Kill(-r.cmd.Process.Pid, syscall.SIGTERM)
		}
		r.mu.Unlock()
		return true
	}
	// Once the login is known to be gone, the CLI's retries and reconnect notices are noise.
	return already && kind == "stderr"
}

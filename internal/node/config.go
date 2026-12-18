package node

import (
	"context"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/BurntSushi/toml"
)

type Profile struct {
	Name      string            `toml:"name"       json:"name"`
	Kind      string            `toml:"kind"       json:"kind"`
	Bin       string            `toml:"bin"        json:"bin"`
	Env       map[string]string `toml:"env"        json:"env,omitempty"`
	DenyTools []string          `toml:"deny_tools" json:"-"`
	// Powers turns on the hub's shared extras for this profile: web_search /
	// web_fetch tools and the repo's skills and agents the hub serves.
	Powers bool `toml:"powers"     json:"powers,omitempty"`
}
type IdleShutdownConfig struct {
	After      string `toml:"after"`
	DailyAfter string `toml:"daily_after"`
	DailyGrace string `toml:"daily_grace"`
	Timezone   string `toml:"timezone"`
	DryRun     bool   `toml:"dry_run"`
}

type Config struct {
	IdleShutdown *IdleShutdownConfig `toml:"idle_shutdown"`

	DataDir      string       `toml:"data_dir"`
	AutoUpdate   *bool        `toml:"auto_update"`
	Jira         *JiraConfig  `toml:"jira"           json:"-"`
	Slack        *SlackConfig `toml:"slack"          json:"-"`
	IdleTimeout  string       `toml:"idle_timeout"`
	HubURL       string       `toml:"hub_url"`
	NodeID       string       `toml:"node_id"`
	Token        string       `toml:"token"`
	AllowedRoots []string     `toml:"allowed_roots"`
	Agents       []Profile    `toml:"agents"`
	PowerOffFile string       `toml:"power_off_file"`
	VPN          *VPNConfig   `toml:"vpn"`
	// BackgroundCap: how long an idle chat may stay alive for its running
	// background tasks before the idle timeout applies anyway (default 6h).
	BackgroundCap string `toml:"background_cap"`
}

func Expand(s string) string {
	if s == "~" || strings.HasPrefix(s, "~/") {
		h, _ := os.UserHomeDir()
		return filepath.Join(h, strings.TrimPrefix(s, "~"))
	}
	return s
}
func LoadConfig(path string) (Config, error) {
	var c Config
	_, err := toml.DecodeFile(Expand(path), &c)
	if err != nil {
		return c, err
	}
	if c.HubURL == "" || c.NodeID == "" || c.Token == "" {
		return c, fmt.Errorf("hub_url, node_id and token are required")
	}
	for i, r := range c.AllowedRoots {
		c.AllowedRoots[i] = Expand(r)
	}
	seen := map[string]bool{}
	for i := range c.Agents {
		a := &c.Agents[i]
		if a.Name == "" || seen[a.Name] {
			return c, fmt.Errorf("agent names must be unique and nonempty")
		}
		seen[a.Name] = true
		if a.Kind != "claude" && a.Kind != "copilot" && a.Kind != "codex" {
			return c, fmt.Errorf("unsupported agent kind %q", a.Kind)
		}
		if a.Bin == "" {
			a.Bin = a.Kind
		}
		a.Bin = Expand(a.Bin)
		for k, v := range a.Env {
			a.Env[k] = Expand(v)
		}
	}
	c.Agents = withDetectedCodex(c.Agents)
	if _, err := c.idleTimeout(); err != nil {
		return c, err
	}
	if _, err := c.IdleShutdown.policy(); err != nil {
		return c, err
	}
	if c.Jira != nil {
		if err := c.Jira.validate(); err != nil {
			return c, err
		}
	}
	if c.Slack != nil {
		if err := c.Slack.validate(); err != nil {
			return c, err
		}
	}
	return c, nil
}

// withDetectedCodex adds a codex agent when the CLI is installed but the
// config predates codex support (the installer only wrote claude/copilot).
func withDetectedCodex(agents []Profile) []Profile {
	for _, a := range agents {
		if a.Kind == "codex" || a.Name == "codex" {
			return agents
		}
	}
	bin, err := exec.LookPath("codex")
	if err != nil && !lookLoginPath("codex", &bin) {
		return agents
	}
	return append(agents, Profile{Name: "codex", Kind: "codex", Bin: bin})
}

// Resolve follows symlinks before checking containment, including the parent
// directory of a new file. Callers never authorize paths by string prefix alone.
func Resolve(path string, roots []string, create bool) (string, error) {
	p, err := filepath.Abs(Expand(path))
	if err != nil {
		return "", err
	}
	resolved, err := filepath.EvalSymlinks(p)
	if err != nil && create && os.IsNotExist(err) {
		if _, e := os.Lstat(p); e == nil {
			return "", fmt.Errorf("cannot create through unresolved symlink: %s", p)
		}
		missing := []string{filepath.Base(p)}
		parent := filepath.Dir(p)
		for {
			if _, e := os.Lstat(parent); e == nil || !os.IsNotExist(e) ||
				parent == filepath.Dir(parent) {
				break
			}
			missing = append([]string{filepath.Base(parent)}, missing...)
			parent = filepath.Dir(parent)
		}
		real, e := filepath.EvalSymlinks(parent)
		if e != nil {
			return "", e
		}
		resolved = filepath.Join(append([]string{real}, missing...)...)
		err = nil
	}
	if err != nil {
		return "", err
	}
	for _, r := range roots {
		root, e := filepath.Abs(Expand(r))
		if e != nil {
			continue
		}
		root, e = filepath.EvalSymlinks(root)
		if e != nil {
			continue
		}
		rel, e := filepath.Rel(root, resolved)
		if e == nil && rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
			return resolved, nil
		}
	}
	return "", fmt.Errorf("path outside allowed roots: %s", path)
}

var loginPathOnce sync.Once
var loginPathValue string

func loginPath() string {
	loginPathOnce.Do(func() {
		shell := os.Getenv("SHELL")
		if shell == "" {
			shell = "/bin/sh"
		}
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		out, err := exec.CommandContext(ctx, shell, "-lic", `printf '\n__SB_PATH__%s\n' "$PATH"`).
			Output()
		if err != nil && len(out) == 0 {
			return
		}
		for _, line := range strings.Split(string(out), "\n") {
			if v, ok := strings.CutPrefix(line, "__SB_PATH__"); ok && v != "" {
				loginPathValue = v
			}
		}
	})
	return loginPathValue
}

func mergePath(current, login string) string {
	seen := map[string]bool{}
	out := []string{}
	for _, list := range []string{current, login} {
		for _, dir := range filepath.SplitList(list) {
			if dir != "" && !seen[dir] {
				seen[dir] = true
				out = append(out, dir)
			}
		}
	}
	return strings.Join(out, string(os.PathListSeparator))
}

func (p Profile) environ() []string {
	env := os.Environ()
	if lp := loginPath(); lp != "" {
		for i, entry := range env {
			if v, ok := strings.CutPrefix(entry, "PATH="); ok {
				env[i] = "PATH=" + mergePath(v, lp)
			}
		}
	}
	for k, v := range p.Env {
		prefix := k + "="
		next := env[:0]
		for _, entry := range env {
			if !strings.HasPrefix(entry, prefix) {
				next = append(next, entry)
			}
		}
		env = append(next, prefix+Expand(v))
	}
	return env
}

func (c Config) idleTimeout() (time.Duration, error) {
	if c.IdleTimeout == "" {
		return 30 * time.Minute, nil
	}
	d, err := time.ParseDuration(c.IdleTimeout)
	if err != nil || d <= 0 {
		return 0, fmt.Errorf("idle_timeout must be a positive duration")
	}
	return d, nil
}
func (c Config) backgroundCap() (time.Duration, error) {
	if c.BackgroundCap == "" {
		return 6 * time.Hour, nil
	}
	d, err := time.ParseDuration(c.BackgroundCap)
	if err != nil || d <= 0 {
		return 0, fmt.Errorf("background_cap must be a positive duration")
	}
	return d, nil
}

func (p Profile) configDir() string {
	dir := p.Env["CLAUDE_CONFIG_DIR"]
	if p.Kind == "copilot" {
		dir = p.Env["COPILOT_HOME"]
		if dir == "" {
			dir = "~/.copilot"
		}
	}
	if p.Kind == "codex" {
		dir = p.Env["CODEX_HOME"]
		if dir == "" {
			dir = "~/.codex"
		}
	}
	if dir == "" {
		dir = "~/.claude"
	}
	absolute, err := filepath.Abs(Expand(dir))
	if err == nil {
		return absolute
	}
	return Expand(dir)
}

package node

import (
	"context"
	"log/slog"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"time"

	switchboard "github.com/example/switchboard"
)

// Nodes installed before ffmpeg and graphify joined the installer get them here: when either
// is missing (or graphify isn't the installer's pinned version) the node runs its embedded
// install.sh --deps-only, at most once a day.
var graphifyPin = regexp.MustCompile(`(?m)^GRAPHIFY_VERSION=\$\{GRAPHIFY_VERSION:-([0-9.]+)\}`)

func depsMissing() []string {
	var missing []string
	if _, err := exec.LookPath("ffmpeg"); err != nil {
		var p string
		if !lookLoginPath("ffmpeg", &p) {
			missing = append(missing, "ffmpeg")
		}
	}
	want := ""
	if m := graphifyPin.FindStringSubmatch(switchboard.NodeInstaller); m != nil {
		want = m[1]
	}
	bin := graphifyBin()
	if bin == "" {
		return append(missing, "graphify")
	}
	if want != "" {
		ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
		defer cancel()
		out, _ := exec.CommandContext(ctx, bin, "--version").Output()
		if !strings.Contains(string(out), want) {
			missing = append(missing, "graphify "+want)
		}
	}
	return missing
}

func (n *Node) ensureDeps(ctx context.Context) {
	missing := depsMissing()
	if len(missing) == 0 {
		return
	}
	dir, err := os.UserConfigDir()
	if err != nil {
		return
	}
	stamp := filepath.Join(dir, "switchboard", "deps-attempt")
	if info, err := os.Stat(stamp); err == nil && time.Since(info.ModTime()) < 24*time.Hour {
		return
	}
	os.MkdirAll(filepath.Dir(stamp), 0o700)
	os.WriteFile(stamp, []byte(strings.Join(missing, ",")+"\n"), 0o600)
	script, err := os.CreateTemp("", "switchboard-install-*.sh")
	if err != nil {
		return
	}
	defer os.Remove(script.Name())
	script.WriteString(switchboard.NodeInstaller)
	script.Close()
	cctx, cancel := context.WithTimeout(ctx, 20*time.Minute)
	defer cancel()
	cmd := exec.CommandContext(cctx, "/bin/sh", script.Name(), "--deps-only")
	cmd.Env = ghEnv()
	var stderr strings.Builder
	cmd.Stderr = &stderr
	slog.Info("installing node tools", "missing", missing)
	out, err := boundedOutput(cmd)
	slog.Info(
		"node tools",
		"error",
		err,
		"output",
		tail(string(out)+stderr.String(), 600),
		"still_missing",
		depsMissing(),
	)
}

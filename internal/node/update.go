package node

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"syscall"
	"time"

	"github.com/example/switchboard/internal/proto"
)

func replaceExecutable(ctx context.Context, executable string, update proto.Message) error {
	return replaceExecutableWithClient(
		ctx,
		executable,
		update,
		&http.Client{
			Timeout: 5 * time.Minute,
			CheckRedirect: func(
				*http.Request,
				[]*http.Request,
			) error {
				return fmt.Errorf("update redirects refused")
			},
		},
	)
}

func replaceExecutableWithClient(
	ctx context.Context,
	executable string,
	update proto.Message,
	client *http.Client,
) error {
	target, err := filepath.EvalSymlinks(executable)
	if err != nil {
		return err
	}
	expected, err := hex.DecodeString(update.SHA256)
	if err != nil || len(expected) != sha256.Size {
		return fmt.Errorf("invalid update digest")
	}
	req, err := http.NewRequestWithContext(ctx, "GET", update.URL, nil)
	if err != nil {
		return err
	}

	resp, err := client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("update download: HTTP %d", resp.StatusCode)
	}
	f, err := os.CreateTemp(filepath.Dir(target), ".switchboard-update-*")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	defer f.Close()
	hash := sha256.New()
	const maxSize = 256 << 20
	size, err := io.Copy(io.MultiWriter(f, hash), io.LimitReader(resp.Body, maxSize+1))
	if err != nil {
		return err
	}
	if size > maxSize {
		return fmt.Errorf("update exceeds size limit")
	}
	if hex.EncodeToString(hash.Sum(nil)) != hex.EncodeToString(expected) {
		return fmt.Errorf("update checksum mismatch")
	}
	if err = f.Chmod(0755); err != nil {
		return err
	}
	if err = f.Sync(); err != nil {
		return err
	}
	if err = f.Close(); err != nil {
		return err
	}
	return os.Rename(f.Name(), target)
}

func (n *Node) updateBusyLocked() bool {
	if len(n.terms) != 0 {
		return true
	}
	for _, status := range n.statuses {
		if status != "idle" && status != "sleeping" {
			return true
		}
	}
	return false
}

func runningSHA256() string {
	exe, err := os.Executable()
	if err != nil {
		return ""
	}
	if resolved, err := filepath.EvalSymlinks(exe); err == nil {
		exe = resolved
	}
	f, err := os.Open(exe)
	if err != nil {
		return ""
	}
	defer f.Close()
	h := sha256.New()
	if _, err := io.Copy(h, f); err != nil {
		return ""
	}
	return hex.EncodeToString(h.Sum(nil))
}

func (n *Node) acceptUpdate(m proto.Message) error {
	if n.Config.AutoUpdate != nil && !*n.Config.AutoUpdate || m.Version == "" {
		return nil
	}
	if n.selfSHA == "" {
		n.selfSHA = runningSHA256()
	}
	if n.selfSHA != "" && m.SHA256 == n.selfSHA {
		if !n.sameBytesLogged {
			slog.Info(
				"update offer matches the running binary; ignoring",
				"offered_version",
				m.Version,
				"version",
				n.Version,
			)
			n.sameBytesLogged = true
		}
		return nil
	}
	hub, err := url.Parse(n.Config.HubURL)
	if err != nil {
		return err
	}
	u, err := url.Parse(m.URL)
	if err != nil {
		return err
	}
	scheme := "http"
	if hub.Scheme == "wss" {
		scheme = "https"
	}
	if u.Scheme != scheme || u.Host != hub.Host || u.User != nil {
		return fmt.Errorf("update URL must use the hub origin")
	}
	n.pendingUpdate = &m
	return nil
}

func (n *Node) tryUpdate(ctx context.Context) error {
	if n.pendingUpdate == nil {
		return nil
	}
	n.mu.Lock()
	busy := n.updateBusyLocked() || n.draining
	n.mu.Unlock()
	if busy {
		return nil
	}
	executable, err := os.Executable()
	if err != nil {
		return err
	}
	executable, err = filepath.EvalSymlinks(executable)
	if err != nil {
		return err
	}
	if !n.updateInstalled {
		if err = replaceExecutable(ctx, executable, *n.pendingUpdate); err != nil {
			return err
		}
		n.mu.Lock()
		n.updateInstalled = true
		n.mu.Unlock()
		slog.Info("node update installed", "version", n.pendingUpdate.Version)
	}
	n.mu.Lock()
	var idle []Runner
	for _, runner := range n.runners {
		idle = append(idle, runner)
	}
	drained := len(n.streams) == 0 && len(idle) == 0
	n.mu.Unlock()
	for _, runner := range idle {
		runner.Stop()
	}
	if !drained {
		return nil
	}
	if n.launchdRefreshStarted {
		return nil
	}
	home, _ := os.UserHomeDir()
	script := launchdRefreshScript(
		runtime.GOOS,
		os.Getenv("XPC_SERVICE_NAME"),
		home,
		os.Getuid(),
		os.Getpid(),
		os.Args,
	)
	if script != "" {
		cmd := exec.Command("/bin/sh", "-c", script)
		cmd.SysProcAttr = &syscall.SysProcAttr{Setsid: true}
		err := cmd.Start()
		if err == nil {
			n.launchdRefreshStarted = true
			slog.Info("re-registering launchd job to start the update")
			go cmd.Wait()
			return nil
		}
		slog.Warn("launchd re-register failed; restarting in place", "error", err)
	}
	return syscall.Exec(executable, os.Args, os.Environ())
}

const launchdLabel = "com.switchboard.node"

// launchdRefreshScript returns a shell script that boots the node's LaunchAgent
// out and back in, or "" when the node is not running under it. macOS ties a
// LaunchAgent's launch approval to the binary, so after a self-update that only
// execs in place the next launchd spawn (reboot, crash, kickstart) fails with
// EX_CONFIG ("Unable to get updated LWCR"). Bootout stops this process (pid);
// if bootstrap keeps failing and launchd is not running the job, the script
// starts the node unmanaged so the hub can still reach the machine.
func launchdRefreshScript(
	goos, service, home string,
	uid, pid int,
	args []string,
) string {
	if goos != "darwin" || service != launchdLabel || home == "" {
		return ""
	}
	plist := filepath.Join(home, "Library", "LaunchAgents", launchdLabel+".plist")
	if _, err := os.Stat(plist); err != nil {
		return ""
	}
	domain := fmt.Sprintf("gui/%d", uid)
	quoted := make([]string, len(args))
	for i, a := range args {
		quoted[i] = shellQuote(a)
	}
	job := domain + "/" + launchdLabel
	return fmt.Sprintf(`sleep 1
launchctl bootout %[1]s || kill %[4]d
sleep 1
for i in 1 2 3 4 5; do
  launchctl bootstrap %[2]s %[3]s && exit 0
  launchctl print %[1]s 2>/dev/null | grep -q "state = running" && exit 0
  sleep 2
done
exec %[5]s
`, job, domain, shellQuote(plist), pid, strings.Join(quoted, " "))
}

func shellQuote(s string) string {
	return "'" + strings.ReplaceAll(s, "'", `'\''`) + "'"
}

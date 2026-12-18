package node

import (
	"context"
	"errors"
	"io/fs"
	"log/slog"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"syscall"
	"time"
)

const (
	housekeepEvery = 6 * time.Hour
	staleUpload    = 24 * time.Hour
	staleCache     = 48 * time.Hour
	lowDisk        = 10 << 30
)

// Build caches that agents point at the temp dir (GOCACHE=/tmp/x-gocache and similar).
var tempCache = regexp.MustCompile(
	`(?i)(go-?(build-?)?cache|gomod(cache)?|npm-cache|pip-cache|uv-cache)`,
)

var housekeepDirs = func() []string { return []string{os.TempDir(), "/tmp"} }

type DiskReport struct {
	At      time.Time `json:"at"`
	Path    string    `json:"path"`
	Free    uint64    `json:"free"`
	Total   uint64    `json:"total"`
	Freed   int64     `json:"freed"`
	Removed []string  `json:"removed"`
	Low     bool      `json:"low"`
}

func (n *Node) housekeepLoop(ctx context.Context) {
	timer := time.NewTimer(5 * time.Minute)
	defer timer.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-timer.C:
		}
		r := n.housekeep(ctx, time.Now())
		if len(r.Removed) > 0 || r.Low {
			slog.Info(
				"housekeeping",
				"freed_mb",
				r.Freed>>20,
				"removed",
				len(r.Removed),
				"free_gb",
				r.Free>>30,
				"low",
				r.Low,
			)
		}
		timer.Reset(housekeepEvery)
	}
}

func (n *Node) housekeep(ctx context.Context, now time.Time) DiskReport {
	home, _ := os.UserHomeDir()
	r := DiskReport{At: now, Path: home}
	r.Free, r.Total = diskSpace(home)
	low := r.Total > 0 && (r.Free < lowDisk || r.Free < r.Total/10)
	cacheAge := staleCache
	if low {
		cacheAge = time.Hour
	}
	remove := func(path string) {
		size := treeSize(path)
		filepath.WalkDir(path, func(p string, d fs.DirEntry, err error) error {
			if err == nil && d.IsDir() {
				os.Chmod(p, 0o700)
			}
			return nil
		})
		if os.RemoveAll(path) == nil {
			r.Freed += size
			r.Removed = append(r.Removed, path)
		}
	}
	seen := map[string]bool{}
	for _, dir := range housekeepDirs() {
		real, err := filepath.EvalSymlinks(dir)
		if err != nil || seen[real] {
			continue
		}
		seen[real] = true
		entries, _ := os.ReadDir(real)
		for _, e := range entries {
			path := filepath.Join(real, e.Name())
			info, err := os.Lstat(path)
			if err != nil || !ownedByMe(info) || info.Mode()&os.ModeSymlink != 0 {
				continue
			}
			switch {
			case strings.HasPrefix(e.Name(), "switchboard-attachment-") &&
				now.Sub(info.ModTime()) > staleUpload:
				remove(path)
			case e.Name() == "switchboard-paste" && e.IsDir():
				files, _ := os.ReadDir(path)
				for _, f := range files {
					if fi, err := f.Info(); err == nil && now.Sub(fi.ModTime()) > staleUpload {
						remove(filepath.Join(path, f.Name()))
					}
				}
			case e.IsDir() && tempCache.MatchString(e.Name()) && untouchedSince(path, now.Add(-cacheAge)):
				remove(path)
			}
		}
	}
	if exe, err := os.Executable(); err == nil {
		leftovers, _ := filepath.Glob(filepath.Join(filepath.Dir(exe), ".switchboard-update-*"))
		for _, path := range leftovers {
			if info, err := os.Stat(path); err == nil && now.Sub(info.ModTime()) > time.Hour {
				remove(path)
			}
		}
	}
	for _, path := range staleCodexReleases(home, now) {
		remove(path)
	}
	if low {
		for _, c := range []struct {
			name, label string
			args        []string
		}{
			{"go", "go build cache", []string{"clean", "-cache"}},
			{"npm", "npm cache", []string{"cache", "clean", "--force"}},
		} {
			bin, err := exec.LookPath(c.name)
			if err != nil && !lookLoginPath(c.name, &bin) {
				continue
			}
			cctx, cancel := context.WithTimeout(ctx, 5*time.Minute)
			cmd := exec.CommandContext(cctx, bin, c.args...)
			cmd.Env = ghEnv()
			before, _ := diskSpace(home)
			if cmd.Run() == nil {
				r.Removed = append(r.Removed, c.label)
			}
			after, _ := diskSpace(home)
			if after > before {
				r.Freed += int64(after - before)
			}
			cancel()
		}
		r.Free, r.Total = diskSpace(home)
	}
	r.Low = r.Total > 0 && (r.Free < lowDisk || r.Free < r.Total/10)
	n.mu.Lock()
	n.lastHousekeep = &r
	n.mu.Unlock()
	return r
}

func (n *Node) diskStatus() DiskReport {
	n.mu.Lock()
	last := n.lastHousekeep
	n.mu.Unlock()
	home, _ := os.UserHomeDir()
	r := DiskReport{Path: home}
	if last != nil {
		r = *last
	}
	r.Free, r.Total = diskSpace(home)
	r.Low = r.Total > 0 && (r.Free < lowDisk || r.Free < r.Total/10)
	return r
}

func lookLoginPath(name string, out *string) bool {
	for _, dir := range filepath.SplitList(loginPath()) {
		p := filepath.Join(dir, name)
		if info, err := os.Stat(p); err == nil && !info.IsDir() && info.Mode()&0o111 != 0 {
			*out = p
			return true
		}
	}
	return false
}

func diskSpace(path string) (free, total uint64) {
	var st syscall.Statfs_t
	if syscall.Statfs(path, &st) != nil {
		return 0, 0
	}
	return st.Bavail * uint64(st.Bsize), st.Blocks * uint64(st.Bsize)
}

func ownedByMe(info os.FileInfo) bool {
	st, ok := info.Sys().(*syscall.Stat_t)
	return ok && int(st.Uid) == os.Getuid()
}

var errRecent = errors.New("recent")

func untouchedSince(root string, cutoff time.Time) bool {
	err := filepath.WalkDir(root, func(_ string, d fs.DirEntry, err error) error {
		if err != nil {
			return nil
		}
		if info, e := d.Info(); e == nil && info.ModTime().After(cutoff) {
			return errRecent
		}
		return nil
	})
	return err == nil
}

func treeSize(root string) int64 {
	var size int64
	filepath.WalkDir(root, func(_ string, d fs.DirEntry, err error) error {
		if err == nil && !d.IsDir() {
			if info, e := d.Info(); e == nil {
				size += info.Size()
			}
		}
		return nil
	})
	return size
}

// Codex keeps every app-server release it downloads (~430 MB each) and never removes old ones.
// Keep the newest, anything a running process uses, and anything touched in the last day.
func staleCodexReleases(home string, now time.Time) []string {
	dir := filepath.Join(home, ".codex", "packages", "app-server-daemon", "releases")
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil
	}
	type rel struct {
		path string
		mod  time.Time
	}
	var rels []rel
	for _, e := range entries {
		info, err := os.Lstat(filepath.Join(dir, e.Name()))
		if err != nil || !info.IsDir() || !ownedByMe(info) {
			continue
		}
		rels = append(rels, rel{filepath.Join(dir, e.Name()), info.ModTime()})
	}
	if len(rels) < 2 {
		return nil
	}
	sort.Slice(rels, func(i, j int) bool { return rels[i].mod.After(rels[j].mod) })
	running := runningExecutables()
	keepNewest := 1
	if running == nil {
		keepNewest = 2 // can't tell which release is in use, so keep the previous one too
	}
	var out []string
	for i, r := range rels {
		if i < keepNewest || now.Sub(r.mod) < 24*time.Hour {
			continue
		}
		busy := false
		for _, exe := range running {
			if within(exe, r.path) {
				busy = true
			}
		}
		if !busy {
			out = append(out, r.path)
		}
	}
	return out
}

// Executables of this user's running processes, where the OS exposes them (/proc on Linux).
var runningExecutables = func() []string {
	procs, _ := filepath.Glob("/proc/[0-9]*/exe")
	var out []string
	for _, p := range procs {
		if exe, err := os.Readlink(p); err == nil {
			out = append(out, strings.TrimSuffix(exe, " (deleted)"))
		}
	}
	return out
}

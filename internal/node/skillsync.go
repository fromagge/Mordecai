package node

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io/fs"
	"log/slog"
	"maps"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/example/switchboard/internal/skillpack"
)

// Skills sync. The repo's skills/ and agents/ reach every node as one zip the hub lists in
// /dl/manifest.json. The node verifies it, unpacks it into the config dir of each Claude
// profile with powers (skills/<name>/ and agents/<name>.md), and keeps a manifest of what it
// wrote. Before every Claude run and on every sync tick the files are re-hashed against the
// verified bundle; a changed, missing or extra file is put back and logged.

// managedManifestName is written into the config dir next to skills/ and agents/.
const managedManifestName = ".switchboard-managed.json"

// managedManifest lists every file the node installed, with its sha256 and mode.
type managedManifest struct {
	Version int                    `json:"version"`
	Bundle  string                 `json:"bundle_sha256"`
	Files   map[string]managedFile `json:"files"`
}

type managedFile struct {
	SHA256 string `json:"sha256"`
	Mode   uint32 `json:"mode"`
}

// skillBundle is the verified zip held in memory: the source every repair is made from.
type skillBundle struct {
	sha    string
	files  []skillpack.File
	byPath map[string]skillpack.File
	sums   map[string]string
	names  map[string]bool // top-level entries: "skills/<name>" and "agents/<file>"

	skillsView     *skillBundle // the bundle without agents/, for Copilot config dirs
	skillsViewOnce sync.Once
}

// skillsOnly is the bundle without agents/: Copilot reads skills/<name>/SKILL.md like Claude
// but has its own agent format, so its config dir gets only the skills.
func (b *skillBundle) skillsOnly() *skillBundle {
	b.skillsViewOnce.Do(func() {
		v := &skillBundle{sha: b.sha, byPath: map[string]skillpack.File{}, sums: map[string]string{},
			names: map[string]bool{}}
		for _, f := range b.files {
			if !strings.HasPrefix(f.Path, "skills/") {
				continue
			}
			v.files = append(v.files, f)
			v.byPath[f.Path] = f
			v.sums[f.Path] = b.sums[f.Path]
			v.names[topEntry(f.Path)] = true
		}
		b.skillsView = v
	})
	return b.skillsView
}

// skillKinds are the agent kinds whose config dir gets the bundle.
func skillKind(kind string) bool { return kind == "claude" || kind == "copilot" }

// forKind is the part of the bundle a config dir of that agent kind gets.
func (b *skillBundle) forKind(kind string) *skillBundle {
	if kind == "copilot" {
		return b.skillsOnly()
	}
	return b
}

type skillSet struct {
	sync.Mutex // guards bundle and dirs
	bundle     *skillBundle
	dirs       map[string]string // config dir -> agent kind, seen on powered sessions
	update     sync.Mutex        // serializes bundle download/replace (loop vs. first powered chat)
	apply      sync.Mutex        // serializes writes into config dirs
}

// skillFile is the hub manifest entry (and the cached current.json) for the bundle.
type skillFile struct {
	Name   string `json:"name"`
	SHA256 string `json:"sha256"`
	Size   int64  `json:"size"`
}

const skillsBundleName = "skills.zip"

var sha256Hex = regexp.MustCompile(`^[0-9a-f]{64}$`)

func (n *Node) skillsDir() string {
	dir := n.Config.DataDir
	if dir == "" {
		dir = "~/.local/share/switchboard"
	}
	return filepath.Join(Expand(dir), "skills")
}

func (n *Node) skillsBackupDir() string {
	return filepath.Join(filepath.Dir(n.skillsDir()), "skills-backup")
}

func (f skillFile) cacheName() string { return "skills-" + f.SHA256[:16] + ".zip" }

func newSkillBundle(zipBytes []byte, sha string) (*skillBundle, error) {
	files, err := skillpack.Parse(zipBytes)
	if err != nil {
		return nil, err
	}
	b := &skillBundle{
		sha:    sha,
		files:  files,
		byPath: map[string]skillpack.File{},
		sums:   map[string]string{},
		names:  map[string]bool{},
	}
	for _, f := range files {
		sum := sha256.Sum256(f.Data)
		b.byPath[f.Path] = f
		b.sums[f.Path] = hex.EncodeToString(sum[:])
		b.names[topEntry(f.Path)] = true
	}
	return b, nil
}

// topEntry maps skills/<name>/x to skills/<name> and agents/<file> to itself.
func topEntry(p string) string {
	parts := strings.Split(p, "/")
	if parts[0] == "skills" {
		return parts[0] + "/" + parts[1]
	}
	return p
}

// poweredDirs maps the Claude and Copilot config dirs that get the bundle to their agent
// kind: every configured profile with powers, plus dirs of profiles a project's powers flag
// turned on.
func (n *Node) poweredDirs() map[string]string {
	set := map[string]string{}
	for _, a := range n.Config.Agents {
		if skillKind(a.Kind) && a.Powers {
			set[a.configDir()] = a.Kind
		}
	}
	n.skills.Lock()
	for d, kind := range n.skills.dirs {
		set[d] = kind
	}
	n.skills.Unlock()
	return set
}

func (n *Node) currentBundle() *skillBundle {
	n.skills.Lock()
	defer n.skills.Unlock()
	return n.skills.bundle
}

// loadCachedSkills reads the bundle the last sync verified, so runs started before the hub
// answers (or while it is down) still get verified skills. False when there is none.
func (n *Node) loadCachedSkills() bool {
	b, err := os.ReadFile(filepath.Join(n.skillsDir(), "current.json"))
	if err != nil {
		return false
	}
	var f skillFile
	if json.Unmarshal(b, &f) != nil || !sha256Hex.MatchString(f.SHA256) {
		return false
	}
	bundle, err := n.readCachedZip(f)
	if err != nil {
		slog.Warn("skills: cached bundle is not usable", "error", err)
		return false
	}
	n.skills.Lock()
	n.skills.bundle = bundle
	n.skills.Unlock()
	return true
}

func (n *Node) readCachedZip(f skillFile) (*skillBundle, error) {
	data, err := os.ReadFile(filepath.Join(n.skillsDir(), f.cacheName()))
	if err != nil {
		return nil, err
	}
	sum := sha256.Sum256(data)
	if hex.EncodeToString(sum[:]) != f.SHA256 {
		return nil, fmt.Errorf("%s does not match its sha256", f.cacheName())
	}
	return newSkillBundle(data, f.SHA256)
}

// syncSkills fetches the hub manifest, downloads and verifies a changed bundle, then makes
// every powered config dir match it.
func (n *Node) syncSkills(ctx context.Context) error {
	n.skills.update.Lock()
	defer n.skills.update.Unlock()
	n.removeLegacyPlugins()
	base, err := n.hubHTTP("/dl/manifest.json")
	if err != nil {
		return err
	}
	var manifest struct {
		Skills *skillFile `json:"skills"`
	}
	if err := getJSON(ctx, base, &manifest); err != nil {
		return err
	}
	if f := manifest.Skills; f != nil {
		if f.Name != skillsBundleName || !sha256Hex.MatchString(f.SHA256) || f.Size > 64<<20 {
			slog.Warn("skills sync: bad manifest entry", "name", f.Name)
		} else if cur := n.currentBundle(); cur == nil || cur.sha != f.SHA256 {
			if err := n.installBundle(ctx, *f); err != nil {
				slog.Warn("skills sync: download failed", "error", err)
			}
		} else if err := n.ensureZipOnDisk(ctx, *f); err != nil {
			slog.Warn("skills sync: cached bundle repair failed", "error", err)
		}
	}
	n.applyAll(true)
	return nil
}

// installBundle downloads f, verifies sha256 and content, caches it and makes it current.
func (n *Node) installBundle(ctx context.Context, f skillFile) error {
	dir := n.skillsDir()
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	src, err := n.hubHTTP("/dl/" + f.Name)
	if err != nil {
		return err
	}
	zipPath := filepath.Join(dir, f.cacheName())
	if err := downloadVerified(ctx, src, zipPath, f.SHA256, f.Size); err != nil {
		return err
	}
	bundle, err := n.readCachedZip(f)
	if err != nil {
		os.Remove(zipPath)
		return err
	}
	meta, _ := json.Marshal(f)
	if err := writeFileAtomic(filepath.Join(dir, "current.json"), meta, 0o600); err != nil {
		return err
	}
	n.skills.Lock()
	n.skills.bundle = bundle
	n.skills.Unlock()
	slog.Info("skills bundle synced", "sha256", f.SHA256[:16], "files", len(bundle.files))
	if entries, err := os.ReadDir(dir); err == nil {
		for _, e := range entries {
			if e.Name() != "current.json" && e.Name() != f.cacheName() {
				os.Remove(filepath.Join(dir, e.Name()))
			}
		}
	}
	return nil
}

// ensureZipOnDisk re-downloads the cached zip when its sha256 no longer matches.
func (n *Node) ensureZipOnDisk(ctx context.Context, f skillFile) error {
	if _, err := n.readCachedZip(f); err == nil {
		return nil
	}
	slog.Warn(
		"skills: cached bundle failed verification, downloading again",
		"sha256",
		f.SHA256[:16],
	)
	return n.installBundle(ctx, f)
}

// removeLegacyPlugins drops the plugin zips older nodes cached under data_dir/plugins.
func (n *Node) removeLegacyPlugins() {
	dir := filepath.Join(filepath.Dir(n.skillsDir()), "plugins")
	entries, err := os.ReadDir(dir)
	if err != nil {
		return
	}
	for _, e := range entries {
		if strings.HasSuffix(e.Name(), ".zip") || e.Name() == "current.json" ||
			strings.HasPrefix(e.Name(), ".plugin-") {
			os.Remove(filepath.Join(dir, e.Name()))
		}
	}
	os.Remove(dir)
}

// applyAll verifies and repairs every powered config dir.
func (n *Node) applyAll(report bool) {
	b := n.currentBundle()
	if b == nil {
		return
	}
	dirs := n.poweredDirs()
	for _, dir := range slices.Sorted(maps.Keys(dirs)) {
		n.applyDir(dir, b.forKind(dirs[dir]), report)
	}
}

// startSkillLoop starts the background sync once, with the node's long-lived ctx. Boot calls
// it when a profile has powers; otherwise the first powered session does.
func (n *Node) startSkillLoop(ctx context.Context) {
	n.skillOnce.Do(func() {
		n.loadCachedSkills()
		go n.skillLoop(ctx)
	})
}

func (n *Node) skillLoop(ctx context.Context) {
	for {
		if err := n.syncSkills(ctx); err != nil && ctx.Err() == nil {
			slog.Warn("skills sync", "error", err)
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(skillSyncEvery):
		}
	}
}

var skillSyncEvery = 10 * time.Minute

// prepareSkills runs before a powered Claude or Copilot run: it starts the lazy sync, waits up to 20s for
// the first bundle if none is cached, and re-verifies the profile's config dir so the run
// starts from files that match the bundle.
func (n *Node) prepareSkills(ctx context.Context, p Profile) {
	if !skillKind(p.Kind) {
		return
	}
	base := n.runCtx
	if base == nil {
		base = context.WithoutCancel(ctx)
	}
	n.startSkillLoop(base)
	dir := p.configDir()
	n.skills.Lock()
	if n.skills.dirs == nil {
		n.skills.dirs = map[string]string{}
	}
	n.skills.dirs[dir] = p.Kind
	n.skills.Unlock()
	if n.currentBundle() == nil {
		sctx, cancel := context.WithTimeout(ctx, 20*time.Second)
		defer cancel()
		if err := n.syncSkills(sctx); err != nil {
			slog.Warn("skills sync", "error", err)
		}
	}
	b := n.currentBundle()
	if b == nil {
		return
	}
	n.applyDir(dir, b.forKind(p.Kind), false)
}

// applyDir makes configDir hold exactly the bundle's files under skills/ and agents/, and
// refreshes its managed manifest. It returns the number of repairs. report logs the
// unmanaged skills and agents found there.
func (n *Node) applyDir(configDir string, b *skillBundle, report bool) int {
	n.skills.apply.Lock()
	defer n.skills.apply.Unlock()
	if err := os.MkdirAll(configDir, 0o700); err != nil {
		slog.Warn("skills: config dir", "dir", configDir, "error", err)
		return 0
	}
	prev := readManagedManifest(configDir)
	repairs := 0
	// A same-named skill or agent the node did not install is moved aside first.
	for top := range b.names {
		if n.backupUnmanaged(configDir, top, prev) {
			repairs++
		}
	}
	for top := range b.names {
		dest := filepath.Join(configDir, filepath.FromSlash(top))
		if st, err := os.Lstat(dest); err == nil && st.Mode()&fs.ModeSymlink != 0 &&
			strings.HasPrefix(top, "skills/") {
			slog.Warn("skills: a managed skill dir was a symlink, replacing it", "path", dest)
			os.Remove(dest)
			repairs++
		}
	}
	manifest := managedManifest{Version: 1, Bundle: b.sha, Files: map[string]managedFile{}}
	for _, f := range b.files {
		manifest.Files[f.Path] = managedFile{SHA256: b.sums[f.Path], Mode: uint32(f.Mode)}
		dest := filepath.Join(configDir, filepath.FromSlash(f.Path))
		if fileMatches(dest, b.sums[f.Path], f.Mode) {
			continue
		}
		if err := ensureRealDirs(configDir, path.Dir(f.Path)); err != nil {
			slog.Warn("skills: cannot restore", "file", dest, "error", err)
			continue
		}
		_, seen := prev.Files[f.Path]
		if _, err := os.Lstat(dest); err == nil || seen {
			slog.Warn("skills: managed file was changed or missing, restoring", "file", dest)
			repairs++
		}
		if err := writeFileAtomic(dest, f.Data, f.Mode); err != nil {
			slog.Warn("skills: cannot write", "file", dest, "error", err)
		}
	}
	repairs += removeExtraFiles(configDir, b)
	for p := range prev.Files {
		if _, ok := b.byPath[p]; ok || !skillpack.ValidPath(p) {
			continue
		}
		dest := filepath.Join(configDir, filepath.FromSlash(p))
		if st, err := os.Lstat(dest); err == nil && !st.IsDir() {
			slog.Warn("skills: removing a managed file no longer in the bundle", "file", dest)
			os.Remove(dest)
			repairs++
		}
		pruneEmptyDirs(configDir, path.Dir(p))
	}
	writeManagedManifest(configDir, manifest)
	if report {
		if names := unmanagedNames(configDir, b); len(names) > 0 {
			slog.Info("skills: unmanaged skills and agents left alone",
				"dir", configDir, "names", names)
		}
	}
	return repairs
}

func readManagedManifest(configDir string) managedManifest {
	var m managedManifest
	b, err := os.ReadFile(filepath.Join(configDir, managedManifestName))
	if err != nil || json.Unmarshal(b, &m) != nil || m.Files == nil {
		return managedManifest{Files: map[string]managedFile{}}
	}
	return m
}

func writeManagedManifest(configDir string, m managedManifest) {
	data, _ := json.MarshalIndent(m, "", "  ")
	data = append(data, '\n')
	dest := filepath.Join(configDir, managedManifestName)
	if old, err := os.ReadFile(dest); err == nil && bytes.Equal(old, data) {
		return
	}
	if err := writeFileAtomic(dest, data, 0o644); err != nil {
		slog.Warn("skills: cannot write the managed manifest", "file", dest, "error", err)
	}
}

// fileMatches is true when dest is a regular file (not a link) with the bundle's content
// and permission bits.
func fileMatches(dest, sum string, mode fs.FileMode) bool {
	st, err := os.Lstat(dest)
	if err != nil || !st.Mode().IsRegular() || st.Mode().Perm() != mode.Perm() {
		return false
	}
	got, err := sha256File(dest)
	return err == nil && got == sum
}

// backupUnmanaged moves a skill dir or agent file the node did not install out of the way of
// a bundle entry with the same name. It reports whether it moved something.
func (n *Node) backupUnmanaged(configDir, top string, prev managedManifest) bool {
	dest := filepath.Join(configDir, filepath.FromSlash(top))
	if _, err := os.Lstat(dest); err != nil {
		return false
	}
	for p := range prev.Files {
		if p == top || strings.HasPrefix(p, top+"/") {
			return false // installed by us earlier
		}
	}
	backup := filepath.Join(n.skillsBackupDir(), time.Now().UTC().Format("20060102T150405Z"),
		filepath.Base(configDir), filepath.FromSlash(top))
	if err := os.MkdirAll(filepath.Dir(backup), 0o700); err == nil {
		err = os.Rename(dest, backup)
		if err == nil {
			slog.Warn("skills: moved an unmanaged skill that has a managed namesake",
				"from", dest, "to", backup)
			return true
		}
		slog.Warn("skills: cannot move an unmanaged namesake", "path", dest, "error", err)
	}
	return false
}

// ensureRealDirs creates rel (slash path) under root with 0755 dirs, replacing a file or link
// found where a dir belongs. The first level (skills, agents) may itself be a link.
func ensureRealDirs(root, rel string) error {
	cur := root
	for i, part := range strings.Split(rel, "/") {
		cur = filepath.Join(cur, part)
		st, err := os.Lstat(cur)
		switch {
		case err == nil && st.IsDir():
		case err == nil && i == 0 && st.Mode()&fs.ModeSymlink != 0 && isDir(cur):
		case err == nil:
			if err := os.Remove(cur); err != nil {
				return err
			}
			fallthrough
		default:
			if err := os.Mkdir(cur, 0o755); err != nil {
				return err
			}
		}
	}
	return nil
}

func isDir(p string) bool {
	st, err := os.Stat(p)
	return err == nil && st.IsDir()
}

// removeExtraFiles deletes anything inside a managed skill dir that the bundle doesn't have.
func removeExtraFiles(configDir string, b *skillBundle) int {
	removed := 0
	for top := range b.names {
		if !strings.HasPrefix(top, "skills/") {
			continue
		}
		root := filepath.Join(configDir, filepath.FromSlash(top))
		if st, err := os.Lstat(root); err != nil || !st.IsDir() {
			continue
		}
		var dirs []string
		filepath.WalkDir(root, func(p string, d fs.DirEntry, err error) error {
			if err != nil {
				return nil
			}
			rel, _ := filepath.Rel(configDir, p)
			rel = filepath.ToSlash(rel)
			if d.IsDir() {
				if d.Name() == "__pycache__" { // Python's bytecode cache from running a skill's scripts
					return fs.SkipDir
				}
				dirs = append(dirs, p)
				return nil
			}
			if _, ok := b.byPath[rel]; !ok {
				slog.Warn("skills: removing an unexpected file from a managed skill", "file", p)
				os.Remove(p)
				removed++
			}
			return nil
		})
		for i := len(dirs) - 1; i > 0; i-- { // deepest first; the skill dir itself stays
			os.Remove(dirs[i]) // only succeeds when empty
		}
	}
	return removed
}

// pruneEmptyDirs removes rel and its parents under root while they are empty, stopping
// before the top-level skills/ and agents/ dirs.
func pruneEmptyDirs(root, rel string) {
	for rel != "." && rel != "skills" && rel != "agents" && rel != "" {
		if os.Remove(filepath.Join(root, filepath.FromSlash(rel))) != nil {
			return
		}
		rel = path.Dir(rel)
	}
}

// unmanagedNames lists skills and agents in configDir that are not part of the bundle.
func unmanagedNames(configDir string, b *skillBundle) []string {
	var names []string
	skills, _ := os.ReadDir(filepath.Join(configDir, "skills"))
	for _, e := range skills {
		if e.Name() != "synced" && !b.names["skills/"+e.Name()] {
			names = append(names, "skills/"+e.Name())
		}
	}
	agents, _ := os.ReadDir(filepath.Join(configDir, "agents"))
	for _, e := range agents {
		if !b.names["agents/"+e.Name()] {
			names = append(names, "agents/"+e.Name())
		}
	}
	slices.Sort(names)
	return names
}

// writeFileAtomic writes data to a temp file in the same dir, sets mode, then renames it
// into place.
func writeFileAtomic(dest string, data []byte, mode fs.FileMode) error {
	tmp, err := os.CreateTemp(filepath.Dir(dest), ".switchboard-tmp-*")
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name())
	_, err = tmp.Write(data)
	if err == nil {
		err = tmp.Chmod(mode.Perm())
	}
	if cerr := tmp.Close(); err == nil {
		err = cerr
	}
	if err != nil {
		return err
	}
	if st, err := os.Lstat(dest); err == nil && st.IsDir() {
		os.RemoveAll(dest)
	}
	return os.Rename(tmp.Name(), dest)
}

// Package skillpack builds and reads the skills bundle: the repo's skills/ and agents/
// folders as one deterministic zip. The hub serves it, nodes verify and unpack it.
package skillpack

import (
	"archive/zip"
	"bytes"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
)

const (
	maxFileSize  = 8 << 20
	maxTotalSize = 64 << 20
	// 2026-01-01 00:00 as a DOS date: every entry carries it, so builds are reproducible.
	dosDate = (2026-1980)<<9 | 1<<5 | 1
)

// File is one bundle entry: a slash path like skills/gsap/SKILL.md, the permission bits
// (0644, or 0755 for executables) and the content.
type File struct {
	Path string
	Mode fs.FileMode
	Data []byte
}

var (
	namePart   = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$`)
	agentName  = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}\.md$`)
	segmentRe  = regexp.MustCompile(`^[^/\\\x00]+$`)
	reservedBy = map[string]bool{"synced": true}
)

// ValidPath reports whether p is an allowed bundle path: skills/<name>/<file...> or
// agents/<name>.md, with clean segments and no reserved skill name.
func ValidPath(p string) bool {
	parts := strings.Split(p, "/")
	for _, s := range parts {
		if s == "." || s == ".." || !segmentRe.MatchString(s) {
			return false
		}
	}
	switch parts[0] {
	case "skills":
		return len(parts) >= 3 && namePart.MatchString(parts[1]) && !reservedBy[parts[1]]
	case "agents":
		return len(parts) == 2 && agentName.MatchString(parts[1])
	}
	return false
}

// Collect reads root/skills and root/agents. Skill folders whose name starts with "_" or "."
// (such as skills/_upstream) are not part of the bundle; every skill needs a SKILL.md.
func Collect(root string) ([]File, error) {
	var out []File
	skills, err := os.ReadDir(filepath.Join(root, "skills"))
	if err != nil {
		return nil, err
	}
	for _, e := range skills {
		name := e.Name()
		if strings.HasPrefix(name, "_") || strings.HasPrefix(name, ".") || !e.IsDir() {
			continue
		}
		base := filepath.Join(root, "skills", name)
		if _, err := os.Stat(filepath.Join(base, "SKILL.md")); err != nil {
			return nil, fmt.Errorf("skill %s has no SKILL.md", name)
		}
		err := filepath.WalkDir(base, func(p string, d fs.DirEntry, err error) error {
			if err != nil || d.IsDir() {
				return err
			}
			if d.Name() == ".DS_Store" {
				return nil
			}
			rel, _ := filepath.Rel(root, p)
			return add(&out, p, filepath.ToSlash(rel), d)
		})
		if err != nil {
			return nil, err
		}
	}
	agents, err := os.ReadDir(filepath.Join(root, "agents"))
	if err != nil && !os.IsNotExist(err) {
		return nil, err
	}
	for _, e := range agents {
		if e.IsDir() || !strings.HasSuffix(e.Name(), ".md") {
			continue
		}
		if err := add(&out, filepath.Join(root, "agents", e.Name()), "agents/"+e.Name(), e); err != nil {
			return nil, err
		}
	}
	slices.SortFunc(out, func(a, b File) int { return strings.Compare(a.Path, b.Path) })
	return out, nil
}

func add(out *[]File, full, rel string, d fs.DirEntry) error {
	info, err := d.Info()
	if err != nil {
		return err
	}
	if !info.Mode().IsRegular() {
		return fmt.Errorf("%s is not a regular file", rel)
	}
	if !ValidPath(rel) {
		return fmt.Errorf("%s is not an allowed bundle path", rel)
	}
	if info.Size() > maxFileSize {
		return fmt.Errorf("%s is too large", rel)
	}
	data, err := os.ReadFile(full)
	if err != nil {
		return err
	}
	mode := fs.FileMode(0o644)
	if info.Mode()&0o111 != 0 {
		mode = 0o755
	}
	*out = append(*out, File{Path: rel, Mode: mode, Data: data})
	return nil
}

// Zip writes files (already sorted by Path) as a reproducible archive: fixed timestamps,
// fixed creator, no extra fields, only the permission bits.
func Zip(files []File) ([]byte, error) {
	var buf bytes.Buffer
	w := zip.NewWriter(&buf)
	for _, f := range files {
		h := &zip.FileHeader{Name: f.Path, Method: zip.Deflate, ModifiedDate: dosDate}
		h.SetMode(f.Mode.Perm())
		fw, err := w.CreateHeader(h)
		if err != nil {
			return nil, err
		}
		if _, err := fw.Write(f.Data); err != nil {
			return nil, err
		}
	}
	if err := w.Close(); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}

// Build is Collect + Zip for a repo checkout.
func Build(root string) ([]byte, error) {
	files, err := Collect(root)
	if err != nil {
		return nil, err
	}
	if len(files) == 0 {
		return nil, fmt.Errorf("no skills or agents under %s", root)
	}
	return Zip(files)
}

// Parse reads a bundle, refusing any entry that is not an allowed regular file path, so a
// hostile zip can't write outside skills/ and agents/. Files come back sorted by path.
func Parse(data []byte) ([]File, error) {
	r, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		return nil, err
	}
	var out []File
	seen := map[string]bool{}
	var total int64
	for _, zf := range r.File {
		if strings.HasSuffix(zf.Name, "/") {
			continue
		}
		if path.Clean(zf.Name) != zf.Name || !ValidPath(zf.Name) || seen[zf.Name] {
			return nil, fmt.Errorf("bad bundle entry %q", zf.Name)
		}
		if !zf.Mode().IsRegular() || zf.UncompressedSize64 > maxFileSize {
			return nil, fmt.Errorf("bad bundle entry %q", zf.Name)
		}
		rc, err := zf.Open()
		if err != nil {
			return nil, err
		}
		b, err := io.ReadAll(io.LimitReader(rc, maxFileSize+1))
		rc.Close()
		if err != nil {
			return nil, err
		}
		if total += int64(len(b)); total > maxTotalSize || len(b) > maxFileSize {
			return nil, fmt.Errorf("bundle is too large")
		}
		mode := fs.FileMode(0o644)
		if zf.Mode()&0o111 != 0 {
			mode = 0o755
		}
		seen[zf.Name] = true
		out = append(out, File{Path: zf.Name, Mode: mode, Data: b})
	}
	slices.SortFunc(out, func(a, b File) int { return strings.Compare(a.Path, b.Path) })
	return out, nil
}

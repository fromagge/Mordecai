package hub

import (
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"

	switchboard "github.com/example/switchboard"
	"github.com/example/switchboard/internal/proto"
)

type downloadFile struct {
	Name   string `json:"name"`
	OS     string `json:"os"`
	Arch   string `json:"arch"`
	SHA256 string `json:"sha256"`
	Size   int64  `json:"size"`
}
type downloadManifest struct {
	Version string         `json:"version"`
	Files   []downloadFile `json:"files"`
	// Skills is the repo's skills and agents as one reproducible zip
	// (downloads/skills.zip) that every node profile with powers = true keeps
	// installed and verified. Absent when the hub has no bundle.
	Skills *downloadFile `json:"skills,omitempty"`
}
type downloads struct {
	sync.RWMutex
	manifest downloadManifest
}

func (h *Hub) ReloadDownloads() error {
	m := downloadManifest{
		Version: h.Config.Version,
		Files:   []downloadFile{},
	}
	for _, osName := range []string{"linux", "darwin"} {
		for _, arch := range []string{"amd64", "arm64"} {
			name := "switchboard-node-" + osName + "-" + arch
			path := filepath.Join(h.Config.DownloadsDir, name)
			st, err := os.Lstat(path)
			if os.IsNotExist(err) {
				continue
			}
			if err != nil {
				return err
			}
			if !st.Mode().IsRegular() {
				return fmt.Errorf("download %s must be a regular file", name)
			}
			sum, size, err := fileSHA256(path)
			if err != nil {
				return err
			}
			m.Files = append(m.Files, downloadFile{name, osName, arch, sum, size})
		}
	}
	skills, err := scanSkills(filepath.Join(h.Config.DownloadsDir, skillsBundle))
	if err != nil {
		return err
	}
	m.Skills = skills
	h.downloads.Lock()
	h.downloads.manifest = m
	h.downloads.Unlock()
	return nil
}

// skillsBundle is the download name of the skills and agents zip.
const skillsBundle = "skills.zip"

// scanSkills describes downloads/skills.zip; a missing file is no bundle.
func scanSkills(path string) (*downloadFile, error) {
	st, err := os.Lstat(path)
	if os.IsNotExist(err) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	if !st.Mode().IsRegular() {
		return nil, fmt.Errorf("download %s must be a regular file", skillsBundle)
	}
	sum, size, err := fileSHA256(path)
	if err != nil {
		return nil, err
	}
	return &downloadFile{Name: skillsBundle, SHA256: sum, Size: size}, nil
}

func fileSHA256(path string) (string, int64, error) {
	f, err := os.Open(path)
	if err != nil {
		return "", 0, err
	}
	defer f.Close()
	hash := sha256.New()
	size, err := io.Copy(hash, f)
	if err != nil {
		return "", 0, err
	}
	return hex.EncodeToString(hash.Sum(nil)), size, nil
}

func requestOrigin(r *http.Request) string {
	scheme := "http"
	if r.TLS != nil {
		scheme = "https"
	}
	return scheme + "://" + r.Host
}
func (h *Hub) download(w http.ResponseWriter, r *http.Request) {
	if r.Method != "GET" && r.Method != "HEAD" {
		w.WriteHeader(405)
		return
	}
	h.downloads.RLock()
	m := h.downloads.manifest
	h.downloads.RUnlock()
	if r.URL.Path == "/dl/manifest.json" {
		respond(w, 200, m)
		return
	}
	name := strings.TrimPrefix(r.URL.Path, "/dl/")
	if m.Skills != nil && name == m.Skills.Name {
		http.ServeFile(w, r, filepath.Join(h.Config.DownloadsDir, m.Skills.Name))
		return
	}
	for _, file := range m.Files {
		if name != file.Name {
			continue
		}
		path := filepath.Join(h.Config.DownloadsDir, name)
		st, err := os.Lstat(path)
		if err != nil || !st.Mode().IsRegular() {
			http.NotFound(w, r)
			return
		}
		http.ServeFile(w, r, path)
		return
	}
	http.NotFound(w, r)
}
func (h *Hub) installer(w http.ResponseWriter, r *http.Request) {
	if r.Method != "GET" && r.Method != "HEAD" {
		w.WriteHeader(405)
		return
	}
	ws := "ws"
	if h.secure(r) {
		ws = "wss"
	}
	hub := "'" + strings.ReplaceAll(ws+"://"+r.Host+"/node", "'", "'\"'\"'") + "'"
	script := strings.Replace(switchboard.NodeInstaller, "hub=''", "hub="+hub, 1)
	w.Header().Set("Content-Type", "text/x-shellscript; charset=utf-8")
	io.WriteString(w, script)
}
func (h *Hub) nodeUpdate(hello proto.Message, origin string) proto.Message {
	h.downloads.RLock()
	defer h.downloads.RUnlock()
	m := h.downloads.manifest
	if m.Version == "" || (hello.SHA256 == "" && m.Version == hello.Version) {
		return proto.Message{}
	}
	for _, f := range m.Files {
		if f.OS == hello.OS && f.Arch == hello.Arch {
			if hello.SHA256 != "" && f.SHA256 == hello.SHA256 {
				return proto.Message{}
			}
			return proto.Message{
				Type:    "node_update",
				Version: m.Version,
				URL:     origin + "/dl/" + f.Name,
				SHA256:  f.SHA256,
			}
		}
	}
	return proto.Message{}
}

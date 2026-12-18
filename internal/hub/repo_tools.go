package hub

import (
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io/fs"
	"log/slog"
	"path"
	"slices"
	"strings"
)

// Repo tools: tools/<name>/ in the Mordecai repo holds TOOL.md, tool.json (summary, scope,
// platforms, run and optionally project) and the script files. The hub embeds them and, at
// startup, imports a tool only when its content hash differs from the one last imported, so
// edits agents make through save_tool survive restarts until the repo copy changes.

const repoToolNote = "From repo"

type repoTool struct {
	in   toolInput
	hash string
}

type repoToolMeta struct {
	Summary   string   `json:"summary"`
	Scope     string   `json:"scope"`
	Platforms []string `json:"platforms"`
	Run       string   `json:"run"`
	// Project (id or name) is needed only to create a project-scoped tool that the hub
	// doesn't have yet; an existing tool keeps its project.
	Project string `json:"project"`
}

// loadRepoTools reads every tools/<name>/ folder of fsys.
func loadRepoTools(fsys fs.FS) ([]repoTool, error) {
	entries, err := fs.ReadDir(fsys, "tools")
	if err != nil {
		return nil, err
	}
	var out []repoTool
	for _, e := range entries {
		if !e.IsDir() {
			continue
		}
		t, err := readRepoTool(fsys, e.Name())
		if err != nil {
			slog.Warn("repo tool skipped", "tool", e.Name(), "error", err)
			continue
		}
		out = append(out, t)
	}
	return out, nil
}

func readRepoTool(fsys fs.FS, name string) (repoTool, error) {
	dir := path.Join("tools", name)
	entries, err := fs.ReadDir(fsys, dir)
	if err != nil {
		return repoTool{}, err
	}
	var meta repoToolMeta
	var toolMD string
	var haveMD, haveMeta bool
	files := map[string]string{}
	for _, e := range entries {
		if e.IsDir() {
			return repoTool{}, fmt.Errorf("%s: subfolders are not supported", e.Name())
		}
		b, err := fs.ReadFile(fsys, path.Join(dir, e.Name()))
		if err != nil {
			return repoTool{}, err
		}
		switch e.Name() {
		case "TOOL.md":
			toolMD, haveMD = string(b), true
		case "tool.json":
			if err := json.Unmarshal(b, &meta); err != nil {
				return repoTool{}, fmt.Errorf("tool.json: %w", err)
			}
			haveMeta = true
		default:
			files[e.Name()] = string(b)
		}
	}
	if !haveMD || !haveMeta {
		return repoTool{}, fmt.Errorf("needs TOOL.md and tool.json")
	}
	in := toolInput{
		name: name, summary: meta.Summary, scope: meta.Scope, projectID: meta.Project,
		platforms: normalPlatforms(meta.Platforms), toolMD: toolMD, run: meta.Run, files: files,
	}
	return repoTool{in: in, hash: repoToolHash(in)}, nil
}

// repoToolHash covers everything that ends up in the tool, in a fixed order.
func repoToolHash(in toolInput) string {
	h := sha256.New()
	put := func(parts ...string) {
		for _, p := range parts {
			fmt.Fprintf(h, "%d:%s;", len(p), p)
		}
	}
	put(in.name, in.summary, in.scope, in.projectID, strings.Join(in.platforms, ","), in.run,
		in.toolMD)
	names := make([]string, 0, len(in.files))
	for n := range in.files {
		names = append(names, n)
	}
	slices.Sort(names)
	for _, n := range names {
		put(n, in.files[n])
	}
	return hex.EncodeToString(h.Sum(nil))
}

// ImportRepoTools imports the tools whose repo copy changed since the last import and returns
// their names. A tool the repo no longer has stays in the Toolbox.
func (h *Hub) ImportRepoTools(fsys fs.FS) ([]string, error) {
	tools, err := loadRepoTools(fsys)
	if err != nil {
		return nil, err
	}
	var imported []string
	for _, t := range tools {
		var last string
		err := h.db.QueryRow("SELECT hash FROM tool_repo_imports WHERE name=?", t.in.name).
			Scan(&last)
		if err != nil && err != sql.ErrNoRows {
			return imported, err
		}
		if last == t.hash {
			continue
		}
		if err := h.importRepoTool(t); err != nil {
			slog.Warn("repo tool not imported", "tool", t.in.name, "error", err)
			continue
		}
		if _, err := h.db.Exec(
			"INSERT INTO tool_repo_imports(name,hash) VALUES(?,?) "+
				"ON CONFLICT(name) DO UPDATE SET hash=excluded.hash,"+
				"at=strftime('%Y-%m-%dT%H:%M:%SZ','now')", t.in.name, t.hash,
		); err != nil {
			return imported, err
		}
		slog.Info("repo tool imported", "tool", t.in.name)
		imported = append(imported, t.in.name)
	}
	return imported, nil
}

func (h *Hub) importRepoTool(t repoTool) error {
	in := t.in
	cur, err := h.toolRow(in.name)
	switch {
	case err == sql.ErrNoRows:
		if in.scope == "project" {
			in.projectID = h.projectByIDOrName(in.projectID)
		}
		_, err = h.writeTool(in, true, true, repoToolNote, "", "")
		return err
	case err != nil:
		return err
	}
	if in.scope == "project" {
		in.projectID = cur.ProjectID // the repo can't know which project it was saved in
		if cur.Scope == "shared" {
			in.projectID = h.projectByIDOrName(t.in.projectID)
		}
	}
	_, err = h.writeTool(in, false, true, repoToolNote, "", "")
	return err
}

// projectByIDOrName resolves a tool.json "project" to a project id, "" when unknown.
func (h *Hub) projectByIDOrName(ref string) string {
	if ref == "" {
		return ""
	}
	var id string
	h.db.QueryRow("SELECT id FROM projects WHERE id=? OR lower(name)=lower(?) LIMIT 1", ref, ref).
		Scan(&id)
	return id
}

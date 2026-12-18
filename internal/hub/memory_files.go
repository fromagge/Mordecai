package hub

import (
	"fmt"
	"path/filepath"
	"sort"
	"strings"
)

func (h *Hub) memoryFiles(project string, ws []Workstream, paths map[string]string) error {
	memories, err := h.memories(project, "", "", "", "")
	if err != nil {
		return err
	}
	sort.SliceStable(memories, func(i, j int) bool { return memories[i].Kind < memories[j].Kind })
	for _, target := range append([]Workstream{{Name: "Project"}}, ws...) {
		var b strings.Builder
		fmt.Fprintf(&b, "# %s memory\n", target.Name)
		kind := ""
		for _, m := range memories {
			if !m.Enabled || m.Scope == "chat" || m.WorkstreamID != target.ID {
				continue
			}
			if m.Kind != kind {
				kind = m.Kind
				fmt.Fprintf(&b, "\n## %s\n", kind)
			}
			fmt.Fprintf(&b, "\n### %s\n\n%s\n", m.Title, m.BodyMD)
		}
		path := "MEMORY.md"
		if target.ID != "" {
			path = filepath.Join(target.Slug, path)
		}
		paths[path] = b.String()
	}
	roles, err := h.roles(project)
	if err != nil {
		return err
	}
	var b strings.Builder
	b.WriteString("# Roles\n")
	for _, r := range roles {
		if !r.Enabled {
			continue
		}
		id := r.ID
		if len(id) > 8 {
			id = id[:8]
		}
		path := filepath.Join("roles", slug(r.Name)+".md")
		if _, exists := paths[path]; exists {
			path = filepath.Join("roles", slug(r.Name)+"-"+id+".md")
		}
		paths[path] = "# " + r.Name + "\n\n" + r.Description + "\n\n" + r.InstructionsMD + "\n"
		fmt.Fprintf(&b, "\n- [%s](%s): %s\n", r.Name, filepath.ToSlash(path), r.Description)
	}
	paths["ROLES.md"] = b.String()
	return nil
}

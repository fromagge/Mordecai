package node

import (
	"encoding/json"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"

	"github.com/example/switchboard/internal/proto"
)

const (
	maxSkills           = 300
	maxSkillDescription = 300
	maxSkillFile        = 64 << 10
)

// scanSkills lists the skills the node's Claude and Copilot agents can use: those in each config dir's
// skills folder, "repo" when the node installed them from the repo bundle (they are in the
// dir's managed manifest) and "unmanaged" otherwise, plus the skills of installed Claude
// plugins (the plugin's name). It reads only the SKILL.md frontmatter, never fails, and is
// capped at maxSkills.
func scanSkills(agents []Profile) []proto.Skill {
	seenDir := map[string]bool{}
	seen := map[string]bool{}
	out := []proto.Skill{}
	keep := func(s proto.Skill) {
		if seen[s.Source+"\x00"+s.Name] {
			return
		}
		seen[s.Source+"\x00"+s.Name] = true
		out = append(out, s)
	}
	add := func(file, source string) {
		if s, ok := readSkill(file, source); ok {
			keep(s)
		}
	}
	for _, a := range agents {
		if !skillKind(a.Kind) {
			continue
		}
		dir := a.configDir()
		if seenDir[dir] {
			continue
		}
		seenDir[dir] = true
		managed := readManagedManifest(dir).Files
		files, _ := filepath.Glob(filepath.Join(dir, "skills", "*", "SKILL.md"))
		for _, f := range files {
			name := filepath.Base(filepath.Dir(f))
			if _, ok := managed["skills/"+name+"/SKILL.md"]; ok {
				add(f, "repo")
			} else {
				add(f, "unmanaged")
			}
		}
		for _, pl := range installedPlugins(dir) {
			files, _ = filepath.Glob(filepath.Join(pl.path, "skills", "*", "SKILL.md"))
			for _, f := range files {
				add(f, pl.name)
			}
		}
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Name != out[j].Name {
			return out[i].Name < out[j].Name
		}
		return out[i].Source < out[j].Source
	})
	if len(out) > maxSkills {
		out = out[:maxSkills]
	}
	return out
}

type pluginDir struct{ name, path string }

// installedPlugins reads plugins/installed_plugins.json (name@marketplace -> install paths). When
// that file is missing it falls back to the plugin cache layout cache/<market>/<plugin>/<ver>.
func installedPlugins(configDir string) []pluginDir {
	var out []pluginDir
	raw, err := os.ReadFile(filepath.Join(configDir, "plugins", "installed_plugins.json"))
	if err == nil {
		var doc struct {
			Plugins map[string][]struct {
				InstallPath string `json:"installPath"`
			} `json:"plugins"`
		}
		if json.Unmarshal(raw, &doc) == nil {
			for key, installs := range doc.Plugins {
				name, _, _ := strings.Cut(key, "@")
				for _, in := range installs {
					if in.InstallPath != "" {
						out = append(out, pluginDir{name, in.InstallPath})
					}
				}
			}
			sort.Slice(out, func(i, j int) bool { return out[i].path < out[j].path })
			return out
		}
	}
	dirs, _ := filepath.Glob(filepath.Join(configDir, "plugins", "cache", "*", "*", "*"))
	for _, d := range dirs {
		out = append(out, pluginDir{filepath.Base(filepath.Dir(d)), d})
	}
	return out
}

func readSkill(file, source string) (proto.Skill, bool) {
	f, err := os.Open(file)
	if err != nil {
		return proto.Skill{}, false
	}
	defer f.Close()
	buf := make([]byte, maxSkillFile)
	n, _ := f.Read(buf)
	return parseSkill(string(buf[:n]), filepath.Base(filepath.Dir(file)), source), true
}

func parseSkill(text, dirName, source string) proto.Skill {
	front := skillFrontmatter(text)
	name := front["name"]
	if name == "" {
		name = dirName
	}
	desc := strings.Join(strings.Fields(front["description"]), " ")
	if r := []rune(desc); len(r) > maxSkillDescription {
		desc = string(r[:maxSkillDescription])
	}
	return proto.Skill{Name: name, Description: desc, Source: source}
}

var frontKey = regexp.MustCompile(`^([A-Za-z_-]+):\s*(.*)$`)

// skillFrontmatter parses the leading "---" block of a SKILL.md: top-level "key: value" lines,
// with quoted values and folded (">", "|") multi-line values. Nested keys are ignored.
func skillFrontmatter(text string) map[string]string {
	out := map[string]string{}
	text = strings.TrimPrefix(text, "\xef\xbb\xbf")
	lines := strings.Split(strings.ReplaceAll(text, "\r\n", "\n"), "\n")
	if len(lines) == 0 || strings.TrimSpace(lines[0]) != "---" {
		return out
	}
	key := ""
	for _, line := range lines[1:] {
		if strings.TrimSpace(line) == "---" {
			break
		}
		if m := frontKey.FindStringSubmatch(line); m != nil {
			key = m[1]
			v := strings.TrimSpace(m[2])
			if v == ">" || v == "|" || v == ">-" || v == "|-" {
				v = ""
			}
			out[key] = unquote(v)
			continue
		}
		if key != "" && (strings.HasPrefix(line, " ") || strings.HasPrefix(line, "\t")) {
			out[key] = strings.TrimSpace(out[key] + " " + strings.TrimSpace(line))
		}
	}
	return out
}

func unquote(v string) string {
	if len(v) >= 2 && (v[0] == '"' && v[len(v)-1] == '"' || v[0] == '\'' && v[len(v)-1] == '\'') {
		return v[1 : len(v)-1]
	}
	return v
}

var skillName = regexp.MustCompile(`^[A-Za-z0-9_.:-]{1,100}$`)

// skillDenyRules turns skill names into Claude permission deny rules, dropping anything that is
// not a plain skill name.
func skillDenyRules(names []string) []string {
	var rules []string
	for _, n := range names {
		if skillName.MatchString(n) {
			rules = append(rules, "Skill("+n+")")
		}
	}
	return rules
}

package node

import (
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

func writeSkill(t *testing.T, dir, body string) {
	t.Helper()
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "SKILL.md"), []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
}

func TestSkillFrontmatter(t *testing.T) {
	cases := []struct {
		name, in, wantName, wantDesc string
	}{
		{"plain", "---\nname: pdf\ndescription: Read PDFs\n---\nbody", "pdf", "Read PDFs"},
		{"quoted", "---\nname: \"x\"\ndescription: 'It: works'\n---\n", "x", "It: works"},
		{"folded", "---\nname: a\ndescription: >\n  one\n  two\n---\n", "a", "one two"},
		{"crlf", "---\r\nname: b\r\ndescription: d\r\n---\r\n", "b", "d"},
		{"none", "# Title\nname: nope", "", ""},
	}
	for _, c := range cases {
		got := skillFrontmatter(c.in)
		if got["name"] != c.wantName || got["description"] != c.wantDesc {
			t.Errorf("%s: %v", c.name, got)
		}
	}
}

func TestScanSkills(t *testing.T) {
	dir := t.TempDir()
	writeSkill(t, filepath.Join(dir, "skills", "gsap"),
		"---\nname: gsap\ndescription: Animate things\n---\n")
	writeSkill(t, filepath.Join(dir, "skills", "nameless"), "no frontmatter")
	install := filepath.Join(dir, "plugins", "cache", "market", "impeccable", "1.0")
	writeSkill(t, filepath.Join(install, "skills", "impeccable"),
		"---\nname: impeccable\ndescription: Design UI\n---\n")
	os.WriteFile(filepath.Join(dir, "plugins", "installed_plugins.json"),
		[]byte(fmt.Sprintf(`{"version":2,"plugins":{"impeccable@market":[{"installPath":%q}]}}`,
			install)), 0o644)
	// A marketplace checkout that is not installed must not be listed.
	writeSkill(t, filepath.Join(dir, "plugins", "marketplaces", "m", "plugins", "x", "skills", "x"),
		"---\nname: x\ndescription: not installed\n---\n")

	agents := []Profile{
		{Name: "claude", Kind: "claude", Env: map[string]string{"CLAUDE_CONFIG_DIR": dir}},
		{Name: "claude2", Kind: "claude", Env: map[string]string{"CLAUDE_CONFIG_DIR": dir}},
		{Name: "cp", Kind: "copilot"},
	}
	got := scanSkills(agents)
	var names []string
	for _, s := range got {
		names = append(names, s.Name+"/"+s.Source)
	}
	want := []string{"gsap/unmanaged", "impeccable/impeccable", "nameless/unmanaged"}
	if !slices.Equal(names, want) {
		t.Fatalf("got %v", names)
	}
	if got[0].Description != "Animate things" {
		t.Fatalf("%+v", got[0])
	}
}

func TestScanSkillsCacheFallbackAndCap(t *testing.T) {
	dir := t.TempDir()
	for i := range maxSkills + 20 {
		writeSkill(t, filepath.Join(dir, "plugins", "cache", "m", "p", "1", "skills",
			fmt.Sprintf("s%03d", i)), fmt.Sprintf("---\nname: s%03d\n---\n", i))
	}
	got := scanSkills([]Profile{{Kind: "claude", Env: map[string]string{"CLAUDE_CONFIG_DIR": dir}}})
	if len(got) != maxSkills || got[0].Source != "p" {
		t.Fatalf("%d skills, first %+v", len(got), got[0])
	}
	if scanSkills(nil) == nil {
		t.Fatal("no agents should give an empty list, not nil")
	}
}

func TestSkillDenyRules(t *testing.T) {
	got := skillDenyRules([]string{"docs", "plug:name", "bad name", "x) Bash(*", ""})
	if strings.Join(got, ",") != "Skill(docs),Skill(plug:name)" {
		t.Fatalf("%v", got)
	}
}

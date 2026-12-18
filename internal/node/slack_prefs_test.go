package node

import (
	"reflect"
	"testing"
)

func TestParseSlackPrefs(t *testing.T) {
	all := `{"global":{"global_desktop":"mentions_dms"},"channels":{` +
		`"C1":{"desktop":"everything"},"C2":{"desktop":"default","muted":true},` +
		`"C3":{"desktop":"nothing"},"D4":{"desktop":"default"}}}`
	p := parseSlackPrefs("C9, C10", all, "deploy, rollback ,", [][2]int64{{1, 2}})
	want := slackPrefs{
		Default: "mentions",
		Channels: map[string]string{
			"C1":  "everything",
			"C2":  "nothing",
			"C3":  "nothing",
			"C9":  "nothing",
			"C10": "nothing",
		},
		Keywords: []string{"deploy", "rollback"},
		Quiet:    [][2]int64{{1, 2}},
	}
	if !reflect.DeepEqual(p, want) {
		t.Fatalf("got %+v", p)
	}
	if d := parseSlackPrefs("", "", "", nil).Default; d != "mentions" {
		t.Fatalf("default without prefs: %q", d)
	}
}

func TestMatchesKeyword(t *testing.T) {
	kw := []string{"deploy", "on-call"}
	for text, want := range map[string]bool{
		"Who's on deploy today?": true,
		"DEPLOY is stuck":        true,
		"redeployed it":          false,
		"deployment notes":       false,
		"ping on-call please":    true,
		"nothing to see":         false,
		"":                       false,
	} {
		if got := matchesKeyword(text, kw); got != want {
			t.Errorf("%q: got %v", text, got)
		}
	}
}

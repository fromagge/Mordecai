package node

import (
	"os"
	"testing"
)

func TestTermEnvSetsTerminalAndLocale(t *testing.T) {
	env := termEnv([]string{"PATH=/bin", "TERM=dumb", "LANG="})
	want := map[string]bool{
		"TERM=xterm-256color": true,
		"COLORTERM=truecolor": true,
		"LANG=en_US.UTF-8":    true,
		"PATH=/bin":           true,
	}
	for _, e := range env {
		delete(want, e)
		if e == "TERM=dumb" {
			t.Fatal("kept TERM=dumb")
		}
	}
	if len(want) != 0 {
		t.Fatalf("missing %v in %v", want, env)
	}
	for _, e := range termEnv([]string{"LC_ALL=es_CO.UTF-8"}) {
		if e == "LANG=en_US.UTF-8" {
			t.Fatal("overrode an existing locale")
		}
	}
}

func TestPowerOffOnlyWhenConfigured(t *testing.T) {
	n := New(Config{})
	if _, err := n.powerOff(); err == nil {
		t.Fatal("laptop node accepted poweroff")
	}
	flag := t.TempDir() + "/poweroff"
	n = New(Config{PowerOffFile: flag})
	if _, err := n.powerOff(); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(flag); err != nil {
		t.Fatal("flag file not written")
	}
}

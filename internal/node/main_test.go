package node

import (
	"os"
	"testing"
)

// Tests run with a throwaway HOME so nothing they cache (e.g. the Slack
// user cache under ~/.local/share/switchboard) leaks into the real home
// directory or from one test into another.
func TestMain(m *testing.M) {
	home, err := os.MkdirTemp("", "switchboard-node-test-home-")
	if err != nil {
		panic(err)
	}
	os.Setenv("HOME", home)
	code := m.Run()
	os.RemoveAll(home)
	os.Exit(code)
}

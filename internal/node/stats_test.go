package node

import (
	"runtime"
	"testing"
)

func TestSystemStatsReportsMachine(t *testing.T) {
	n := &Node{
		Config:   Config{Agents: []Profile{{Name: "claude-team", Kind: "claude"}}},
		statuses: map[string]string{"a": "running", "b": "idle"},
		terms:    map[string]*terminal{},
		Version:  "test",
	}
	s := n.systemStats()
	if s.CPUs < 1 || s.Disk.Total == 0 || s.Running != 1 || len(s.Agents) != 1 || len(s.Tools) == 0 {
		t.Fatalf("stats: %+v", s)
	}
	if runtime.GOOS == "linux" && (s.MemTotal == 0 || s.MemAvail == 0 || len(s.Load) != 3 || s.UptimeSecs <= 0) {
		t.Fatalf("linux stats missing: %+v", s)
	}
}

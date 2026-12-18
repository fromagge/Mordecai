package node

import (
	"bufio"
	"context"
	"os"
	"os/exec"
	"runtime"
	"strconv"
	"strings"
	"time"
)

// NodeStats is the snapshot behind a project's Node tab (RPC system.stats). The page asks
// for it every few seconds while it's open; nothing here is pushed or streamed.
type NodeStats struct {
	At         time.Time   `json:"at"`
	Hostname   string      `json:"hostname"`
	OS         string      `json:"os"`
	Arch       string      `json:"arch"`
	Version    string      `json:"version"`
	CPUs       int         `json:"cpus"`
	Load       []float64   `json:"load,omitempty"`
	MemTotal   uint64      `json:"mem_total,omitempty"`
	MemAvail   uint64      `json:"mem_available,omitempty"`
	UptimeSecs int64       `json:"uptime_seconds,omitempty"`
	NodeMemory uint64      `json:"node_memory"`
	Disk       DiskReport  `json:"disk"`
	Running    int         `json:"running_chats"`
	Terminals  int         `json:"open_terminals"`
	Agents     []AgentStat `json:"agents"`
	Tools      []ToolStat  `json:"tools"`
}

type AgentStat struct {
	Name string `json:"name"`
	Kind string `json:"kind"`
}

type ToolStat struct {
	Name string `json:"name"`
	Path string `json:"path,omitempty"`
}

func (n *Node) systemStats() NodeStats {
	host, _ := os.Hostname()
	s := NodeStats{
		At:       time.Now(),
		Hostname: host,
		OS:       runtime.GOOS,
		Arch:     runtime.GOARCH,
		Version:  n.Version,
		CPUs:     runtime.NumCPU(),
		Disk:     n.diskStatus(),
	}
	var mem runtime.MemStats
	runtime.ReadMemStats(&mem)
	s.NodeMemory = mem.Sys
	s.MemTotal, s.MemAvail = memoryInfo()
	s.Load = loadAverage()
	s.UptimeSecs = uptimeSeconds()

	n.mu.Lock()
	for _, status := range n.statuses {
		if status == "running" {
			s.Running++
		}
	}
	s.Terminals = len(n.terms)
	n.mu.Unlock()

	for _, agent := range n.Config.Agents {
		s.Agents = append(s.Agents, AgentStat{Name: agent.Name, Kind: agent.Kind})
	}
	for _, tool := range []string{"git", "graphify", "ffmpeg", "gh", "node"} {
		path, err := exec.LookPath(tool)
		if err != nil && !lookLoginPath(tool, &path) {
			path = ""
		}
		s.Tools = append(s.Tools, ToolStat{Name: tool, Path: path})
	}
	return s
}

// memoryInfo returns total and available RAM in bytes (0, 0 when unknown).
func memoryInfo() (total, available uint64) {
	if runtime.GOOS == "linux" {
		f, err := os.Open("/proc/meminfo")
		if err != nil {
			return 0, 0
		}
		defer f.Close()
		// In containers (LXC with lxcfs) MemAvailable can read as the whole limit; free +
		// buffers + cache is the more honest figure there, so take the smaller of the two.
		var reclaimable uint64
		scanner := bufio.NewScanner(f)
		for scanner.Scan() {
			fields := strings.Fields(scanner.Text())
			if len(fields) < 2 {
				continue
			}
			kb, _ := strconv.ParseUint(fields[1], 10, 64)
			switch fields[0] {
			case "MemTotal:":
				total = kb << 10
			case "MemAvailable:":
				available = kb << 10
			case "MemFree:", "Buffers:", "Cached:":
				reclaimable += kb << 10
			}
		}
		if reclaimable > 0 && (available == 0 || reclaimable < available) {
			available = reclaimable
		}
		return total, available
	}
	if runtime.GOOS == "darwin" {
		total, _ = strconv.ParseUint(sysctl("hw.memsize"), 10, 64)
		pageSize, _ := strconv.ParseUint(sysctl("hw.pagesize"), 10, 64)
		out := commandOutput("vm_stat")
		var pages uint64
		for _, line := range strings.Split(out, "\n") {
			for _, kind := range []string{"Pages free:", "Pages inactive:", "Pages speculative:"} {
				if rest, ok := strings.CutPrefix(line, kind); ok {
					count, _ := strconv.ParseUint(strings.Trim(strings.TrimSpace(rest), "."), 10, 64)
					pages += count
				}
			}
		}
		return total, pages * pageSize
	}
	return 0, 0
}

func loadAverage() []float64 {
	var raw string
	switch runtime.GOOS {
	case "linux":
		data, _ := os.ReadFile("/proc/loadavg")
		raw = string(data)
	case "darwin":
		raw = strings.Trim(sysctl("vm.loadavg"), "{} ")
	}
	fields := strings.Fields(raw)
	var load []float64
	for i := 0; i < len(fields) && i < 3; i++ {
		if value, err := strconv.ParseFloat(fields[i], 64); err == nil {
			load = append(load, value)
		}
	}
	return load
}

func uptimeSeconds() int64 {
	switch runtime.GOOS {
	case "linux":
		data, _ := os.ReadFile("/proc/uptime")
		if fields := strings.Fields(string(data)); len(fields) > 0 {
			secs, _ := strconv.ParseFloat(fields[0], 64)
			return int64(secs)
		}
	case "darwin":
		// kern.boottime: "{ sec = 1793800000, usec = 0 } Wed Nov  4 ..."
		out := sysctl("kern.boottime")
		if _, rest, ok := strings.Cut(out, "sec = "); ok {
			if value, _, ok := strings.Cut(rest, ","); ok {
				if boot, err := strconv.ParseInt(value, 10, 64); err == nil {
					return time.Now().Unix() - boot
				}
			}
		}
	}
	return 0
}

func sysctl(name string) string { return strings.TrimSpace(commandOutput("sysctl", "-n", name)) }

func commandOutput(name string, args ...string) string {
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	out, _ := exec.CommandContext(ctx, name, args...).Output()
	return string(out)
}

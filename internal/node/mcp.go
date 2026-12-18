package node

import (
	"encoding/json"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
)

type MCPServer struct {
	Name   string `json:"name"`
	Target string `json:"target"`
	Status string `json:"status"`
	Detail string `json:"detail,omitempty"`
	Source string `json:"source"`
}

var mcpLine = regexp.MustCompile(`^(.+?): (.+) - (✔|✓|✗|✘|!|⚠)\s*(.*)$`)

func parseMCPList(out string) []MCPServer {
	servers := []MCPServer{}
	for _, line := range strings.Split(out, "\n") {
		m := mcpLine.FindStringSubmatch(strings.TrimSpace(line))
		if m == nil {
			continue
		}
		s := MCPServer{Name: m[1], Target: m[2], Detail: strings.TrimSpace(m[4]), Source: "user"}
		if name, ok := strings.CutPrefix(s.Name, "claude.ai "); ok {
			s.Name, s.Source = name, "claude.ai"
		}
		switch {
		case m[3] == "✔" || m[3] == "✓":
			s.Status = "connected"
		case strings.Contains(strings.ToLower(s.Detail), "auth"):
			s.Status = "needs_auth"
		default:
			s.Status = "failed"
		}
		servers = append(servers, s)
	}
	rank := map[string]int{"connected": 0, "needs_auth": 1, "failed": 2}
	sort.SliceStable(servers, func(i, j int) bool {
		if rank[servers[i].Status] != rank[servers[j].Status] {
			return rank[servers[i].Status] < rank[servers[j].Status]
		}
		return strings.ToLower(servers[i].Name) < strings.ToLower(servers[j].Name)
	})
	return servers
}

func copilotMCPList(p Profile) (any, error) {
	servers := []MCPServer{
		{Name: "github-mcp-server", Target: "built in", Status: "configured", Source: "builtin"},
	}
	data, err := os.ReadFile(filepath.Join(p.configDir(), "mcp-config.json"))
	if err == nil {
		var cfg struct {
			MCPServers map[string]struct {
				Type    string   `json:"type"`
				Command string   `json:"command"`
				Args    []string `json:"args"`
				URL     string   `json:"url"`
			} `json:"mcpServers"`
		}
		if json.Unmarshal(data, &cfg) == nil {
			for name, s := range cfg.MCPServers {
				target := s.URL
				if target == "" {
					target = strings.TrimSpace(s.Command + " " + strings.Join(s.Args, " "))
				}
				servers = append(
					servers,
					MCPServer{Name: name, Target: target, Status: "configured", Source: "user"},
				)
			}
		}
	}
	sort.SliceStable(
		servers[1:],
		func(i, j int) bool { return servers[i+1].Name < servers[j+1].Name },
	)
	return map[string]any{"servers": servers}, nil
}

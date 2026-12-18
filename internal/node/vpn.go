package node

import (
	"context"
	"fmt"
	"os"
	"os/exec"
	"strings"
	"time"
)

type VPNConfig struct {
	Name        string `toml:"name"`
	RequestFile string `toml:"request_file"`
	StatusFile  string `toml:"status_file"`
	StatusCmd   string `toml:"status_cmd"`
}

// usable says whether a VPN is set up enough to report on: watched by a command, or driven
// through a request and a status file.
func (v *VPNConfig) usable() bool {
	return v != nil &&
		(v.StatusCmd != "" && v.RequestFile == "" || v.RequestFile != "" && v.StatusFile != "")
}

// GlobalProtect is up when one of its utuns has an IPv4 address and traffic is routed through it.
// The address alone isn't enough: GlobalProtect leaves it on the utun after disconnecting, and
// only removes the routes. (macOS's own utuns are IPv6 link-local.)
const globalProtectStatus = `for i in $(/sbin/ifconfig | awk '/^utun/{u=$1; sub(":", "", u)} ` +
	`/^[a-z]/ && !/^utun/{u=""} u && /inet [0-9]/{print u}'); do ` +
	`/usr/sbin/netstat -rn -f inet | grep -qw "$i" && exit 0; done; exit 1`

func (n *Node) vpnWatch(v *VPNConfig) (any, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	cmd := v.StatusCmd
	if cmd == "globalprotect" {
		cmd = globalProtectStatus
	}
	status := "down"
	if exec.CommandContext(ctx, "/bin/sh", "-c", cmd).Run() == nil {
		status = "up"
	}
	return map[string]any{"name": v.Name, "status": status, "readonly": true}, nil
}

func (n *Node) vpnRPC(method string) (any, error) {
	v := n.Config.VPN
	if v != nil && v.StatusCmd != "" && v.RequestFile == "" {
		if method != "vpn.status" {
			return nil, fmt.Errorf("%s is connected from its own app on that machine", v.Name)
		}
		return n.vpnWatch(v)
	}
	if v == nil || v.RequestFile == "" || v.StatusFile == "" {
		return nil, fmt.Errorf("no VPN configured on this node")
	}
	switch method {
	case "vpn.up", "vpn.down":
		want := strings.TrimPrefix(method, "vpn.")
		if err := os.WriteFile(Expand(v.RequestFile), []byte(want+"\n"), 0o644); err != nil {
			return nil, err
		}
		if want == "up" {
			return map[string]string{"name": v.Name, "status": "connecting"}, nil
		}
		return map[string]string{"name": v.Name, "status": "disconnecting"}, nil
	case "vpn.status":
		b, err := os.ReadFile(Expand(v.StatusFile))
		status := strings.TrimSpace(string(b))
		if err != nil || status == "" {
			status = "down"
		}
		return map[string]string{"name": v.Name, "status": status}, nil
	}
	return nil, fmt.Errorf("unknown VPN RPC")
}

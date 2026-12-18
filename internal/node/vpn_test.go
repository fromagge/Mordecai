package node

import (
	"os"
	"path/filepath"
	"testing"
)

func TestVPNRPC(t *testing.T) {
	if _, err := New(Config{}).vpnRPC("vpn.up"); err == nil {
		t.Fatal("vpn.up without a VPN")
	}
	dir := t.TempDir()
	n := New(
		Config{
			VPN: &VPNConfig{
				Name:        "Acme",
				RequestFile: filepath.Join(dir, "req"),
				StatusFile:  filepath.Join(dir, "status"),
			},
		},
	)
	if out, _ := n.vpnRPC("vpn.status"); out.(map[string]string)["status"] != "down" {
		t.Fatalf("initial status %v", out)
	}
	if _, err := n.vpnRPC("vpn.up"); err != nil {
		t.Fatal(err)
	}
	if b, _ := os.ReadFile(filepath.Join(dir, "req")); string(b) != "up\n" {
		t.Fatalf("request %q", b)
	}
	os.WriteFile(filepath.Join(dir, "status"), []byte("up\n"), 0o644)
	if out, _ := n.vpnRPC("vpn.status"); out.(map[string]string)["status"] != "up" {
		t.Fatalf("status %v", out)
	}
}

func TestVPNAdvertisedOnlyWhenUsable(t *testing.T) {
	for _, c := range []struct {
		v    *VPNConfig
		want bool
	}{
		{nil, false},
		{&VPNConfig{Name: "Corp"}, false},
		{&VPNConfig{Name: "Corp", RequestFile: "/tmp/req"}, false},
		{&VPNConfig{Name: "GlobalProtect", StatusCmd: "globalprotect"}, true},
		{&VPNConfig{Name: "WireGuard", RequestFile: "/tmp/req", StatusFile: "/tmp/status"}, true},
	} {
		if got := c.v.usable(); got != c.want {
			t.Errorf("%+v: usable=%v", c.v, got)
		}
	}
}

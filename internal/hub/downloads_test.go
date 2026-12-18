package hub

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	"github.com/example/switchboard/internal/proto"
)

func TestDistribution(t *testing.T) {
	dir := t.TempDir()
	name := "switchboard-node-linux-amd64"
	payload := []byte("node binary")
	sum := sha256.Sum256(payload)
	if err := os.WriteFile(filepath.Join(dir, name), payload, 0600); err != nil {
		t.Fatal(err)
	}
	h := &Hub{Config: Config{DownloadsDir: dir, Version: "v2"}}
	if err := h.ReloadDownloads(); err != nil {
		t.Fatal(err)
	}
	handler := h.Handler()
	request := func(path string) *httptest.ResponseRecorder {
		r := httptest.NewRequest("GET", "http://hub:7777"+path, nil)
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, r)
		return w
	}
	w := request("/dl/manifest.json")
	var m downloadManifest
	if err := json.Unmarshal(w.Body.Bytes(), &m); err != nil {
		t.Fatal(err)
	}
	if w.Code != 200 || m.Version != "v2" || len(m.Files) != 1 ||
		m.Files[0].SHA256 != hex.EncodeToString(sum[:]) ||
		m.Files[0].Size != int64(len(payload)) {
		t.Fatalf("manifest: %+v", m)
	}
	if w := request("/dl/" + name); w.Code != 200 || w.Body.String() != string(payload) {
		t.Fatal(w)
	}
	for _, path := range []string{
		"/dl/unknown",
		"/dl/%2e%2e%2fsecret",
		"/dl/%2fetc%2fpasswd",
		"/dl/switchboard-node-linux-amd64/extra",
	} {
		if w := request(path); w.Code == 200 {
			t.Fatalf("path served: %s", path)
		}
	}
	w = request("/install.sh")
	if w.Code != 200 || !strings.Contains(w.Body.String(), "hub='ws://hub:7777/node'") ||
		!strings.Contains(w.Body.String(), "[Service]") ||
		!strings.Contains(w.Body.String(), "<plist") {
		t.Fatal("installer missing host or services")
	}
	hello := proto.Message{OS: "linux", Arch: "amd64", Version: "v1"}
	update := h.nodeUpdate(hello, "http://hub:7777")
	if update.Type != "node_update" || update.SHA256 != m.Files[0].SHA256 ||
		update.URL != "http://hub:7777/dl/"+name {
		t.Fatalf("update: %+v", update)
	}
	hello.Version = "v2"
	if h.nodeUpdate(hello, "").Type != "" {
		t.Fatal("same version updated")
	}
	if err := os.WriteFile(filepath.Join(dir, name), []byte("new"), 0600); err != nil {
		t.Fatal(err)
	}
	if h.nodeUpdate(proto.Message{OS: "linux", Arch: "amd64"}, "").SHA256 != update.SHA256 {
		t.Fatal("cache changed without reload")
	}
	if err := h.ReloadDownloads(); err != nil {
		t.Fatal(err)
	}
	if h.nodeUpdate(proto.Message{OS: "linux", Arch: "amd64"}, "").SHA256 == update.SHA256 {
		t.Fatal("reload did not refresh digest")
	}
}

func TestPipedInstaller(t *testing.T) {
	dir := t.TempDir()
	commands := filepath.Join(dir, "commands")
	if err := os.Mkdir(commands, 0700); err != nil {
		t.Fatal(err)
	}
	payload := []byte("#!/bin/sh\nexit 0\n")
	sum := sha256.Sum256(payload)
	fixture := filepath.Join(dir, "binary")
	if err := os.WriteFile(fixture, payload, 0600); err != nil {
		t.Fatal(err)
	}
	manifest := filepath.Join(dir, "manifest")
	name := "switchboard-node-" + runtime.GOOS + "-" + runtime.GOARCH
	data, _ := json.Marshal(
		downloadManifest{
			Version: "v2",
			Files:   []downloadFile{{Name: name, SHA256: hex.EncodeToString(sum[:])}},
		},
	)
	if err := os.WriteFile(manifest, data, 0600); err != nil {
		t.Fatal(err)
	}
	stub := "#!/bin/sh\n" +
		"case $2 in */manifest.json) cp \"$FIXTURES/manifest\" \"$4\";; " +
		"*) cp \"$FIXTURES/binary\" \"$4\";; esac\n"
	if err := os.WriteFile(filepath.Join(commands, "curl"), []byte(stub), 0700); err != nil {
		t.Fatal(err)
	}
	h := &Hub{}
	w := httptest.NewRecorder()
	h.installer(w, httptest.NewRequest("GET", "http://hub:7777/install.sh", nil))
	run := func(wantSuccess bool) {
		t.Helper()
		cmd := exec.Command(
			"sh",
			"-s",
			"--",
			"--id",
			"work2",
			"--token",
			"test-token",
			"--no-service",
		)
		cmd.Dir = dir
		cmd.Stdin = strings.NewReader(w.Body.String())
		cmd.Env = append(
			os.Environ(),
			"HOME="+dir,
			"PATH="+commands+":"+os.Getenv("PATH"),
			"FIXTURES="+dir,
		)
		out, err := cmd.CombinedOutput()
		if (err == nil) != wantSuccess {
			t.Fatalf("installer: %v\n%s", err, out)
		}
	}
	run(true)
	installed := filepath.Join(dir, ".local/bin/switchboard-node")
	if b, err := os.ReadFile(installed); err != nil || string(b) != string(payload) {
		t.Fatal("binary missing", err)
	}
	conf, err := os.ReadFile(filepath.Join(dir, ".config/switchboard/node.toml"))
	if err != nil || !strings.Contains(string(conf), `hub_url = "ws://hub:7777/node"`) {
		t.Fatal("hub not prefilled", err)
	}
	if err := os.WriteFile(fixture, []byte("corrupt"), 0600); err != nil {
		t.Fatal(err)
	}
	run(false)
	if b, _ := os.ReadFile(installed); string(b) != string(payload) {
		t.Fatal("checksum failure replaced binary")
	}
}

package hub

import (
	"context"
	"io"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"

	"github.com/coder/websocket"
)

// Scout: the shared browser's screen in Switchboard, for the moments a person
// has to drive it (logging in to a marketplace, solving a verification page).
// /scout/ serves noVNC behind the normal Switchboard login; /scout/ws bridges
// it to x11vnc's unix socket on the hub, so the screen never listens on the
// network. deploy/hub/scout sets up the display, browser and x11vnc.

func (h *Hub) noVNCDir() string {
	if h.Config.Browser.NoVNC != "" {
		return h.Config.Browser.NoVNC
	}
	return "/usr/share/novnc"
}

func (h *Hub) vncSocket() string {
	if h.Config.Browser.VNCSocket != "" {
		return h.Config.Browser.VNCSocket
	}
	return "/run/scout/vnc.sock"
}

// The stock page starts noVNC from an inline script, which the hub's CSP
// blocks; this page loads the same UI from a file instead.
const scoutPage = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Scout: shared browser</title>
<link rel="stylesheet" href="app/styles/base.css">
<link rel="stylesheet" href="app/styles/input.css">
<script type="module" crossorigin="anonymous" src="app/error-handler.js"></script>
<script type="module" src="boot.js"></script>
</head>
<body>
BODY
</body></html>`

const scoutBoot = `import UI from "./app/ui.js";
UI.start({ settings: { defaults: {}, mandatory: {
  path: "ws", autoconnect: true, reconnect: true, resize: "remote",
  encrypt: location.protocol === "https:", show_dot: true,
} } });
`

var noVNCBody = regexp.MustCompile(`(?s)<body>(.*)</body>`)

func (h *Hub) scout(w http.ResponseWriter, r *http.Request) {
	rel := strings.TrimPrefix(r.URL.Path, "/scout/")
	switch rel {
	case "ws":
		h.scoutWS(w, r)
		return
	case "", "vnc.html":
		page, err := os.ReadFile(filepath.Join(h.noVNCDir(), "vnc.html"))
		m := noVNCBody.FindSubmatch(page)
		if err != nil || m == nil {
			http.Error(w, "noVNC is not installed on the hub (see deploy/hub/scout)", 503)
			return
		}
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		io.WriteString(w, strings.Replace(scoutPage, "BODY", string(m[1]), 1))
		return
	case "boot.js":
		w.Header().Set("Content-Type", "text/javascript; charset=utf-8")
		io.WriteString(w, scoutBoot)
		return
	}
	clean := filepath.Clean("/" + rel)
	if strings.Contains(clean, "..") || !(strings.HasPrefix(clean, "/app/") ||
		strings.HasPrefix(clean, "/core/") || strings.HasPrefix(clean, "/vendor/") ||
		clean == "/defaults.json" || clean == "/mandatory.json" || clean == "/package.json") {
		http.NotFound(w, r)
		return
	}
	if strings.HasSuffix(clean, ".js") {
		w.Header().Set("Content-Type", "text/javascript; charset=utf-8")
	}
	http.ServeFile(w, r, filepath.Join(h.noVNCDir(), clean))
}

func (h *Hub) scoutWS(w http.ResponseWriter, r *http.Request) {
	vnc, err := net.DialTimeout("unix", h.vncSocket(), 5*time.Second)
	if err != nil {
		http.Error(w, "the shared browser's screen is not running", 503)
		return
	}
	defer vnc.Close()
	c, err := websocket.Accept(w, r, &websocket.AcceptOptions{Subprotocols: []string{"binary"}})
	if err != nil {
		return
	}
	defer c.CloseNow()
	c.SetReadLimit(16 << 20)
	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()
	stream := websocket.NetConn(ctx, c, websocket.MessageBinary)
	go func() {
		io.Copy(vnc, stream)
		cancel()
	}()
	io.Copy(stream, vnc)
}

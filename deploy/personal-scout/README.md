# Scout on the Personal node

Scout (the shared agent browser) runs on the Personal node, not the hub. The hub had no RAM to
spare (swap full), and headless-looking Chromium without WebGL tripped bot checks (Google Flights
"Oops"). Now it is Google Chrome in a real window on Xvfb + openbox, with WebGL through Mesa
llvmpipe (`--use-angle=gl`); bot.sannysoft.com passes every test.

Personal use only: everything binds to 127.0.0.1, and the hub reaches it through an ssh tunnel.

Personal node (`/etc/systemd/system/`):
- `scout-xvfb`, `scout-wm` (openbox), `scout-browser` (Chrome, DevTools 127.0.0.1:9222,
  profile `/var/lib/scout/profile`), `scout-vnc` (x11vnc on 127.0.0.1:5999)
- `scout-tunnel`: `ssh -R` hub 127.0.0.1:9222 and :5999 back to this node

Hub:
- `scout-vnc-proxy`: socat `/run/scout/vnc.sock` -> 127.0.0.1:5999, so /scout/ works unchanged
- `scout-xvfb`, `scout-browser`, `scout-vnc` are disabled (don't rerun `deploy/hub/scout/install.sh`
  unless switching back; it would take port 9222 and break the tunnel)

The hub code needs no change: it still talks to 127.0.0.1:9222 and /run/scout/vnc.sock.

Switch back to the hub (e.g. Personal node down for long):

    ssh hub 'sudo systemctl disable --now scout-vnc-proxy && sudo systemctl enable --now scout-browser scout-vnc'

(the hub profile is the pre-move copy from 2026-12-14). Then on Personal:
`sudo systemctl disable --now scout-tunnel`.

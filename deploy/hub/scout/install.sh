#!/bin/sh
# Install Scout, the hub's shared agent browser: Xvfb display :99, one headful
# Chromium profile (DevTools on 127.0.0.1:9222 only) and x11vnc on a unix socket
# that Switchboard serves at /scout/ behind its login. Run as root in the hub LXC.
# Packages come from Debian 13 (security updates via unattended-upgrades).
set -eu
here=$(cd "$(dirname "$0")" && pwd)
[ "$(id -u)" -eq 0 ] || { echo "run as root" >&2; exit 1; }
DEBIAN_FRONTEND=noninteractive apt-get install -y -q --no-install-recommends \
  chromium xvfb x11vnc novnc fonts-liberation fonts-noto-color-emoji xauth unattended-upgrades \
  >/dev/null
id scout >/dev/null 2>&1 || useradd -r -m -d /var/lib/scout -s /usr/sbin/nologin scout
chmod 700 /var/lib/scout
for u in scout-xvfb scout-browser scout-vnc; do
  install -m 644 "$here/$u.service" /etc/systemd/system/
done
systemctl daemon-reload
systemctl enable --now scout-browser scout-vnc >/dev/null 2>&1
sleep 4
curl -fsS -m 5 http://127.0.0.1:9222/json/version | grep -q Browser && echo "scout browser ok"
[ -S /run/scout/vnc.sock ] && echo "scout screen ok"

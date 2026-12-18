#!/bin/sh
# Installs jeff.service on the hub. Expects /opt/jeff/bin (llama.cpp Vulkan build) and
# /opt/jeff/jeff-q8.gguf already in place. Never touches switchboard-hub or whisper-server.
set -eu

[ "$(id -u)" -eq 0 ] || { echo "error: run as root" >&2; exit 1; }
here=$(cd "$(dirname "$0")" && pwd)
[ -x /opt/jeff/bin/llama-server ] || { echo "error: /opt/jeff/bin/llama-server missing" >&2; exit 1; }
[ -f /opt/jeff/jeff-q8.gguf ] || { echo "error: /opt/jeff/jeff-q8.gguf missing" >&2; exit 1; }

id jeff >/dev/null 2>&1 || useradd --system --no-create-home --shell /usr/sbin/nologin jeff
usermod -aG render,video jeff
install -m 0644 "$here/jeff.service" /etc/systemd/system/jeff.service
systemctl daemon-reload
systemctl enable jeff.service
systemctl restart jeff.service
for _ in $(seq 1 30); do
  curl -fsS http://127.0.0.1:8095/health >/dev/null 2>&1 && { echo "jeff is up"; exit 0; }
  sleep 1
done
systemctl --no-pager status jeff.service || true
echo "error: jeff did not become healthy" >&2
exit 1

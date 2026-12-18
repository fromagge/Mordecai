#!/bin/sh
# Sets the hub up for the GPU queue: polkit rule so user switchboard can start/stop the model
# units, qwen.service, the Qwen model in /opt/qwen, and the three units disabled and stopped (the
# hub starts a model when a job needs it). Safe to run again. Then set [gpu] enabled = true in
# hub.toml and restart switchboard-hub.
set -eu

[ "$(id -u)" -eq 0 ] || { echo "error: run as root" >&2; exit 1; }
here=$(cd "$(dirname "$0")" && pwd)
model=Qwen3-4B-Instruct-2507-Q4_K_M.gguf
src=/var/tmp/vltest/models/$model

command -v pkaction >/dev/null 2>&1 || apt-get install -y polkitd
install -d -m 0755 /etc/polkit-1/rules.d
install -m 0644 "$here/50-switchboard-gpu.rules" /etc/polkit-1/rules.d/50-switchboard-gpu.rules

install -d -m 0755 /opt/qwen
if [ ! -f "/opt/qwen/$model" ]; then
  [ -f "$src" ] || { echo "error: $src missing and /opt/qwen/$model not installed" >&2; exit 1; }
  mv "$src" "/opt/qwen/$model"
fi
chmod 0644 "/opt/qwen/$model"

install -m 0644 "$here/qwen.service" /etc/systemd/system/qwen.service
install -m 0644 "$here/jeff.service" /etc/systemd/system/jeff.service
install -m 0644 "$here/whisper-server.service" /etc/systemd/system/whisper-server.service
systemctl daemon-reload
for u in whisper-server jeff qwen; do
  systemctl disable "$u.service" 2>/dev/null || true
  systemctl stop "$u.service"
done
systemctl restart polkit.service 2>/dev/null || true
echo "gpu queue installed: units disabled and stopped; set [gpu] enabled = true in hub.toml"

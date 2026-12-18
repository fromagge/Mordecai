#!/bin/sh
set -eu

here=$(cd "$(dirname "$0")" && pwd)
bin=
nodes=
while [ $# -gt 0 ]; do
  case $1 in
    --bin) bin=${2:?--bin needs a path}; shift 2 ;;
    -h|--help) sed -n 2,4p "$0"; exit 0 ;;
    *) nodes="$nodes $1"; shift ;;
  esac
done

[ "$(id -u)" -eq 0 ] || { echo "run as root" >&2; exit 1; }

if [ -z "$bin" ]; then
  for c in "$here/switchboard-hub" "$here/switchboard-hub-linux-amd64" \
           "$here/../../dist/switchboard-hub-linux-amd64"; do
    [ -f "$c" ] && { bin=$c; break; }
  done
fi
if [ -z "$bin" ] || [ ! -f "$bin" ]; then
  echo "hub binary not found; pass --bin PATH" >&2
  exit 1
fi

getent group switchboard >/dev/null || groupadd --system switchboard
id switchboard >/dev/null 2>&1 || useradd --system --gid switchboard \
  --home-dir /var/lib/switchboard --shell /usr/sbin/nologin switchboard

install -d -m 0755 /opt/switchboard
install -d -m 0750 -o root -g switchboard /etc/switchboard
install -d -m 0750 -o switchboard -g switchboard /var/lib/switchboard
install -m 0755 "$bin" /opt/switchboard/switchboard-hub.new
mv -f /opt/switchboard/switchboard-hub.new /opt/switchboard/switchboard-hub
install -m 0644 "$here/switchboard-hub.service" /etc/systemd/system/switchboard-hub.service

install -d -m 0750 -o switchboard -g switchboard /var/lib/switchboard/downloads
for downloads in "$here/downloads" "$(dirname "$bin")/downloads" "$here/../../dist/downloads"; do
  [ -d "$downloads" ] || continue
  for node in "$downloads"/switchboard-node-*; do
    [ -f "$node" ] || continue
    install -m 0644 -o switchboard -g switchboard "$node" "/var/lib/switchboard/downloads/$(basename "$node").new"
    mv -f "/var/lib/switchboard/downloads/$(basename "$node").new" "/var/lib/switchboard/downloads/$(basename "$node")"
  done
  break
done

conf=/etc/switchboard/hub.toml
if [ ! -f "$conf" ]; then
  gen() { head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n'; }
  password=$(gen | cut -c1-20)
  hash=$(/opt/switchboard/switchboard-hub hash-password "$password" 2>/dev/null)
  umask 027
  {
    echo 'listen = "0.0.0.0:7777"'
    echo "password_bcrypt = '$hash'"
    echo 'data_dir = "/var/lib/switchboard"'
  } > "$conf"
  echo "Created $conf"
  echo "UI password (save it, not stored in plaintext): $password"
  for n in $nodes; do
    t=$(gen)
    printf '\n[[nodes]]\nid = "%s"\ntoken = "%s"\n' "$n" "$t" >> "$conf"
    echo "node $n token: $t"
  done
  chown root:switchboard "$conf"; chmod 0640 "$conf"
else
  echo "$conf exists; left untouched"
  [ -z "$nodes" ] || echo "Add [[nodes]] entries manually for:$nodes"
fi

systemctl daemon-reload
systemctl kill -s HUP switchboard-hub 2>/dev/null || true # reload the downloads manifest if already running
systemctl enable switchboard-hub.service >/dev/null
systemctl restart switchboard-hub.service
systemctl --no-pager --lines=5 status switchboard-hub.service || true

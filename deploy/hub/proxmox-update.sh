#!/bin/sh
set -eu

die() { echo "error: $*" >&2; exit 1; }

here=$(cd "$(dirname "$0")" && pwd)
vmid=
bin=$here/switchboard-hub-linux-amd64
while [ $# -gt 0 ]; do
  case $1 in
    --vmid) vmid=${2:?--vmid needs a value}; shift 2 ;;
    --bin) bin=${2:?--bin needs a path}; shift 2 ;;
    -h|--help) sed -n 2,6p "$0"; exit 0 ;;
    *) die "unknown argument: $1" ;;
  esac
done

[ "$(id -u)" -eq 0 ] || die "run as root"
command -v pct >/dev/null 2>&1 || die "pct not found; run this on the Proxmox host"
case $vmid in
  ''|*[!0-9]*) die "--vmid N is required (numeric)" ;;
esac
[ -f "$bin" ] || die "binary not found: $bin"
pct status "$vmid" | grep -q running || die "CT $vmid is not running"

if [ -d "$here/downloads" ]; then
  for f in "$here"/downloads/switchboard-node-*; do
    [ -f "$f" ] || continue
    n=$(basename "$f")
    pct push "$vmid" "$f" "/var/lib/switchboard/downloads/$n.new" --perms 0644 --user switchboard --group switchboard
    pct exec "$vmid" -- mv -f "/var/lib/switchboard/downloads/$n.new" "/var/lib/switchboard/downloads/$n"
  done
  pct exec "$vmid" -- systemctl kill -s HUP switchboard-hub || true
fi

pct push "$vmid" "$bin" /opt/switchboard/switchboard-hub.new --perms 0755
pct exec "$vmid" -- mv -f /opt/switchboard/switchboard-hub.new /opt/switchboard/switchboard-hub
pct exec "$vmid" -- systemctl restart switchboard-hub
pct exec "$vmid" -- systemctl --no-pager --lines=5 status switchboard-hub || true

#!/bin/sh
set -eu

LAN=192.168.10.0/24
PORT=7777
BIN=switchboard-hub-linux-amd64

vmid=
hostname=switchboard
memory=256
disk=2
template=
download=0
nodes=

die() { echo "error: $*" >&2; exit 1; }

while [ $# -gt 0 ]; do
  case $1 in
    --vmid) vmid=${2:?--vmid needs a value}; shift 2 ;;
    --hostname) hostname=${2:?--hostname needs a value}; shift 2 ;;
    --memory) memory=${2:?--memory needs MiB}; shift 2 ;;
    --disk) disk=${2:?--disk needs GiB}; shift 2 ;;
    --template) template=${2:?--template needs a volume id}; shift 2 ;;
    --download-template) download=1; shift ;;
    -h|--help) sed -n 2,8p "$0"; exit 0 ;;
    -*) die "unknown option: $1" ;;
    *) nodes="$nodes $1"; shift ;;
  esac
done

[ "$(id -u)" -eq 0 ] || die "run as root"
command -v pct >/dev/null 2>&1 || die "pct not found; run this on the Proxmox host"
case $vmid in
  ''|*[!0-9]*) die "--vmid N is required (numeric)" ;;
esac
[ -n "$nodes" ] || die "give at least one NODE_ID"

here=$(cd "$(dirname "$0")" && pwd)
for f in "$BIN" install-lxc.sh switchboard-hub.service; do
  [ -f "$here/$f" ] || die "missing $here/$f"
done

if pct status "$vmid" >/dev/null 2>&1; then
  die "VMID $vmid already exists"
fi
[ ! -e "/etc/pve/firewall/$vmid.fw" ] || die "/etc/pve/firewall/$vmid.fw already exists"

if [ -z "$template" ]; then
  template=$(pveam list local | awk '{print $1}' \
    | grep 'debian-13-standard_.*_amd64\.tar\.zst$' | sort -V | tail -n 1 || true)
fi
if [ -z "$template" ]; then
  name=$(pveam available --section system 2>/dev/null | awk '{print $2}' \
    | grep '^debian-13-standard_.*_amd64\.tar\.zst$' | sort -V | tail -n 1 || true)
  if [ "$download" -eq 1 ]; then
    [ -n "$name" ] || { pveam update; name=$(pveam available --section system | awk '{print $2}' \
      | grep '^debian-13-standard_.*_amd64\.tar\.zst$' | sort -V | tail -n 1); }
    [ -n "$name" ] || die "no debian-13-standard template in pveam available"
    pveam download local "$name"
    template=local:vztmpl/$name
  else
    echo "No debian-13-standard template on 'local'. Download one with:" >&2
    echo "  pveam update && pveam download local ${name:-debian-13-standard_<version>_amd64.tar.zst}" >&2
    echo "or re-run with --download-template." >&2
    exit 1
  fi
fi
echo "Using template $template"

pct create "$vmid" "$template" \
  --hostname "$hostname" \
  --unprivileged 1 \
  --cores 1 \
  --memory "$memory" --swap 0 \
  --rootfs "local:$disk" \
  --net0 "name=eth0,bridge=vmbr0,ip=dhcp,firewall=1" \
  --features nesting=1 \
  --onboot 1

cat > "/etc/pve/firewall/$vmid.fw" <<FW
[OPTIONS]
enable: 1
policy_in: DROP

[RULES]
IN ACCEPT -source $LAN -p tcp -dport $PORT # switchboard
FW

pct start "$vmid"

echo "Waiting for network..."
ip=
i=0
while [ "$i" -lt 60 ]; do
  ip=$(pct exec "$vmid" -- ip -4 -o addr show eth0 2>/dev/null \
    | awk '{sub(/\/.*/, "", $4); print $4; exit}' || true)
  [ -n "$ip" ] && break
  i=$((i + 1))
  sleep 2
done
[ -n "$ip" ] || die "CT $vmid got no IPv4 address on eth0 after 120s (CT left running)"

pkgs=
for p in openssh-server postfix; do
  if pct exec "$vmid" -- dpkg -s "$p" >/dev/null 2>&1; then pkgs="$pkgs $p"; fi
done
if [ -n "$pkgs" ]; then
  # shellcheck disable=SC2086 # $pkgs is a deliberate word list
  pct exec "$vmid" -- env DEBIAN_FRONTEND=noninteractive apt-get purge -y $pkgs
  pct exec "$vmid" -- env DEBIAN_FRONTEND=noninteractive apt-get autoremove -y --purge
fi

pct exec "$vmid" -- mkdir -p /root/switchboard
pct push "$vmid" "$here/$BIN" "/root/switchboard/$BIN" --perms 0755
pct push "$vmid" "$here/install-lxc.sh" /root/switchboard/install-lxc.sh --perms 0755
pct push "$vmid" "$here/switchboard-hub.service" /root/switchboard/switchboard-hub.service --perms 0644
if [ -d "$here/downloads" ]; then
  pct exec "$vmid" -- mkdir -p /root/switchboard/downloads
  for f in "$here"/downloads/switchboard-node-*; do
    [ -f "$f" ] || continue
    pct push "$vmid" "$f" "/root/switchboard/downloads/$(basename "$f")" --perms 0644
  done
fi

# The output holds the UI password and tokens: keep it in a private temp file.
umask 077
out=$(mktemp)
trap 'rm -f "$out"' EXIT
# shellcheck disable=SC2086 # $nodes is a deliberate word list
if ! pct exec "$vmid" -- sh -c 'cd /root/switchboard && ./install-lxc.sh --bin "./$0" "$@"' \
    "$BIN" $nodes > "$out" 2>&1; then
  cat "$out" >&2
  die "install-lxc.sh failed in CT $vmid"
fi

mac=$(pct config "$vmid" | sed -n 's/^net0:.*hwaddr=\([0-9A-Fa-f:]*\).*/\1/p')
ip=$(pct exec "$vmid" -- ip -4 -o addr show eth0 | awk '{sub(/\/.*/, "", $4); print $4; exit}')

echo
cat "$out"
echo
echo "=== Switchboard hub CT $vmid ($hostname) ==="
echo "MAC:        $mac"
echo "Current IP: $ip"
echo "Add an OPNsense DHCP reservation: $mac -> 192.168.10.$vmid"
echo "UI:         http://192.168.10.$vmid:$PORT/ (password above)"
echo
echo "Node install, one per laptop (from deploy/node/):"
sed -n 's/^node \(.*\) token: \(.*\)$/\1 \2/p' "$out" | while read -r id token; do
  echo "  ./install.sh --hub ws://192.168.10.$vmid:$PORT/node --id $id --token $token"
done

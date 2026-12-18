#!/bin/sh
# Runs as root inside the hub CT, only via sudo from the "deploy" user (installed to
# /usr/local/sbin/hub-deploy by proxmox-enable-node-deploy.sh). Installs what the node uploaded to
# /home/deploy/incoming: switchboard-hub-linux-amd64 and downloads/switchboard-node-* and downloads/skills.zip.
set -eu
in=/home/deploy/incoming
die() { echo "error: $*" >&2; exit 1; }
[ -f "$in/switchboard-hub-linux-amd64" ] || die "no hub binary in $in"
bad=$(find "$in" -mindepth 1 ! -type d ! -path "$in/switchboard-hub-linux-amd64" ! -path "$in/downloads/switchboard-node-*" ! -path "$in/downloads/skills.zip" -o -type l)
[ -z "$bad" ] || die "unexpected files in upload: $bad"
systemctl stop switchboard-hub
rm -rf /var/lib/switchboard/pre-deploy-auto
mkdir /var/lib/switchboard/pre-deploy-auto
cp /var/lib/switchboard/switchboard.db* /var/lib/switchboard/pre-deploy-auto/
install -m 0755 "$in/switchboard-hub-linux-amd64" /opt/switchboard/switchboard-hub
for f in "$in"/downloads/switchboard-node-* "$in"/downloads/skills.zip; do
  [ -f "$f" ] || continue
  n=$(basename "$f")
  install -o switchboard -g switchboard -m 0644 "$f" "/var/lib/switchboard/downloads/$n.new"
  mv -f "/var/lib/switchboard/downloads/$n.new" "/var/lib/switchboard/downloads/$n"
done
rm -rf "$in/switchboard-hub-linux-amd64" "$in/downloads"
systemctl start switchboard-hub
sleep 2
systemctl --no-pager --lines=3 status switchboard-hub || true

#!/bin/sh
# Nightly copy of the hub's data and config out of its container onto another disk on the
# Proxmox host, keeping the last KEEP days. Runs on the host (not in the container).
# Install: copy to /usr/local/sbin/switchboard-backup and enable switchboard-backup.timer.
# Restore: stop the hub, untar a copy over /, rename var/lib/switchboard/.backup.db to switchboard.db.
set -eu
ct=${CT:-108}
dest=${DEST:-/mnt/pve/Downloads/switchboard-backups}
keep=${KEEP:-7}
out="$dest/switchboard-$(date -u +%Y-%m-%dT%H%M).tar.zst"
umask 077
mkdir -p "$dest"
# A consistent copy of the live database through SQLite's backup API, so writes during the copy
# don't tear it; the hub keeps running.
pct exec "$ct" -- python3 -c '
import sqlite3
src = sqlite3.connect("file:/var/lib/switchboard/switchboard.db?mode=ro", uri=True)
dst = sqlite3.connect("/var/lib/switchboard/.backup.db")
src.backup(dst)
assert dst.execute("PRAGMA integrity_check").fetchone()[0] == "ok"
dst.close(); src.close()'
trap 'pct exec "$ct" -- rm -f /var/lib/switchboard/.backup.db; rm -f "$out.tmp"' EXIT
pct exec "$ct" -- tar -C / -cf - --exclude='var/lib/switchboard/switchboard.db' --exclude='var/lib/switchboard/switchboard.db-*' \
  --exclude='var/lib/switchboard/switchboard.db.bak-*' --exclude='var/lib/switchboard/downloads' \
  var/lib/switchboard etc/switchboard | zstd -q -T0 -10 > "$out.tmp"
zstd -q -t "$out.tmp"
mv "$out.tmp" "$out"
ls -1 "$dest"/switchboard-*.tar.zst | sort | head -n "-$keep" | xargs -r rm -f
echo "saved $out ($(du -h "$out" | cut -f1))"

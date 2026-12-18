#!/bin/sh
# Install the hub's local SearXNG (agent web_search) at a pinned commit.
# Run as root inside the hub LXC from this directory. Re-running upgrades to
# the pinned commit and lock and keeps the existing secret key.
set -eu

commit=c15647b5a5921858d5147d291c658fbda3cba12c # 2026-10-29, reviewed 2026-11-12
here=$(cd "$(dirname "$0")" && pwd)

[ "$(id -u)" -eq 0 ] || { echo "run as root" >&2; exit 1; }
apt-get install -y -q python3-venv python3-dev build-essential libxslt-dev zlib1g-dev \
  libffi-dev libssl-dev git >/dev/null
id searxng >/dev/null 2>&1 || useradd -r -m -d /opt/searxng -s /usr/sbin/nologin searxng

as() { runuser -u searxng -- "$@"; }
[ -d /opt/searxng/src/.git ] ||
  as git clone -q --filter=blob:none https://github.com/searxng/searxng.git /opt/searxng/src
as git -C /opt/searxng/src fetch -q origin "$commit" 2>/dev/null || true
as git -C /opt/searxng/src -c advice.detachedHead=false checkout -q --force "$commit"
[ "$(as git -C /opt/searxng/src rev-parse HEAD)" = "$commit" ] || { echo "pin mismatch" >&2; exit 1; }
[ -x /opt/searxng/venv/bin/python ] || as python3 -m venv /opt/searxng/venv
as /opt/searxng/venv/bin/pip install -q -r "$here/lock.txt"
as /opt/searxng/venv/bin/pip install -q --no-deps --no-build-isolation -e /opt/searxng/src

install -d -o root -g searxng -m 750 /etc/searxng
key=$(sed -n 's/^  secret_key: "\([0-9a-f]\{64\}\)"$/\1/p' /etc/searxng/settings.yml 2>/dev/null || true)
[ -n "$key" ] || key=$(openssl rand -hex 32)
sed "s/REPLACED_BY_INSTALL/$key/" "$here/settings.yml" > /etc/searxng/settings.yml.new
chown root:searxng /etc/searxng/settings.yml.new
chmod 640 /etc/searxng/settings.yml.new
mv /etc/searxng/settings.yml.new /etc/searxng/settings.yml

install -m 644 "$here/searxng.service" /etc/systemd/system/searxng.service
systemctl daemon-reload
systemctl enable searxng >/dev/null 2>&1
systemctl restart searxng
sleep 4
curl -fsS -m 20 -H 'X-Real-IP: 127.0.0.1' \
  'http://127.0.0.1:8888/search?q=searxng&format=json' >/dev/null && echo "searxng ok"

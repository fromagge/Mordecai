#!/bin/sh
# First run writes /data/hub.toml with a random node token and the password from
# HUB_PASSWORD (or a generated one, printed once). Later runs just start the hub.
set -eu
hub=/opt/switchboard/switchboard-hub
conf=/data/hub.toml

if [ ! -f "$conf" ]; then
  password=${HUB_PASSWORD:-}
  generated=0
  if [ -z "$password" ]; then
    password=$(openssl rand -base64 18 | tr -d '/+=' | cut -c1-16)
    generated=1
  fi
  node_id=${NODE_ID:-main}
  token=$(openssl rand -hex 24)
  hash=$("$hub" hash-password "$password")
  umask 077
  {
    echo 'listen = "0.0.0.0:7777"'
    echo "password_bcrypt = \"$hash\""
    echo 'data_dir = "/data"'
    echo 'downloads_dir = "/opt/switchboard/downloads"'
    echo 'history_limit = 500'
    echo
    echo '[[nodes]]'
    echo "id = \"$node_id\""
    echo "token = \"$token\""
    if [ -n "${WHISPER_URL:-}" ]; then
      echo
      echo '[transcribe]'
      echo "url = \"$WHISPER_URL\""
      echo 'timeout = "120s"'
    fi
    if [ -n "${JEFF_URL:-}" ]; then
      echo
      echo '[jeff]'
      echo "url = \"$JEFF_URL\""
      echo 'timeout = "2s"'
    fi
  } > "$conf"
  public=${HUB_PUBLIC_URL:-http://THIS-MACHINE:7777}
  echo "=================================================================="
  echo " Mordecai hub set up. Config: $conf (volume)"
  [ "$generated" = 1 ] && echo " Login password: $password   (shown once, change via HUB_PASSWORD)"
  echo " Install the node on the host (not in Docker):"
  echo "   curl -fsSL $public/install.sh | sh -s -- --id $node_id --token $token"
  echo "=================================================================="
fi

exec "$hub" --config "$conf" "$@"

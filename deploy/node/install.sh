#!/bin/sh
set -eu

here=$(cd "$(dirname "$0")" && pwd)
hub='' id='' token='' bin='' uninstall=0 purge=0 no_service=0 deps=1 deps_only=0
while [ $# -gt 0 ]; do
  case $1 in
    --hub) hub=${2:?}; shift 2 ;;
    --id) id=${2:?}; shift 2 ;;
    --token) token=${2:?}; shift 2 ;;
    --bin) bin=${2:?}; shift 2 ;;
    --no-service) no_service=1; shift ;;
    --no-deps) deps=0; shift ;;
    --deps-only) deps_only=1; shift ;;
    --uninstall) uninstall=1; shift ;;
    --purge) purge=1; shift ;;
    -h|--help) echo "install.sh --hub ws://HOST:7777/node --id NAME --token TOKEN [--bin PATH] [--no-service] [--no-deps]"; echo "install.sh --deps-only   # just install/upgrade ffmpeg and graphify"; exit 0 ;;
    -*) echo "unknown option: $1" >&2; exit 1 ;;
    *) bin=$1; shift ;;
  esac
done

case $(uname -s) in
  Linux) os=linux ;;
  Darwin) os=darwin ;;
  *) echo "unsupported OS: $(uname -s)" >&2; exit 1 ;;
esac
case $(uname -m) in
  x86_64|amd64) arch=amd64 ;;
  arm64|aarch64) arch=arm64 ;;
  *) echo "unsupported arch: $(uname -m)" >&2; exit 1 ;;
esac

dest=$HOME/.local/bin/switchboard-node
confdir=$HOME/.config/switchboard
conf=$confdir/node.toml
unit=$HOME/.config/systemd/user/switchboard-node.service
plist=$HOME/Library/LaunchAgents/com.switchboard.node.plist
uid=$(id -u)

if [ "$uninstall" = 1 ]; then
  if [ "$no_service" = 1 ]; then
    :
  elif [ "$os" = linux ]; then
    systemctl --user disable --now switchboard-node.service 2>/dev/null || true
    rm -f "$unit"
    systemctl --user daemon-reload 2>/dev/null || true
  else
    launchctl bootout "gui/$uid/com.switchboard.node" 2>/dev/null || true
    rm -f "$plist"
  fi
  rm -f "$dest"
  [ "$purge" = 1 ] && rm -rf "$confdir"
  echo "switchboard-node uninstalled"; [ "$purge" = 1 ] || echo "(kept $conf; use --purge to remove)"
  exit 0
fi

find_bin() {
  for dir in "$HOME/.local/bin" "$HOME/.npm-global/bin" "$HOME/.bun/bin" /opt/homebrew/bin /usr/local/bin; do
    [ -f "$dir/$1" ] && [ -x "$dir/$1" ] && { printf '%s\n' "$dir/$1"; return 0; }
  done
  p=$(command -v "$1" 2>/dev/null) || return 1
  case $p in /*) printf '%s\n' "$p" ;; *) return 1 ;; esac
}

# Tools every node's agents rely on: ffmpeg (screen recordings, audio/video in chats) and
# graphify (each repo's code graph, kept fresh by the node). Failures only warn.
GRAPHIFY_VERSION=${GRAPHIFY_VERSION:-0.9.101}
warn() { echo "warning: $*" >&2; }

install_ffmpeg() {
  if command -v ffmpeg >/dev/null 2>&1; then echo "ffmpeg: $(command -v ffmpeg)"; return 0; fi
  if [ "$os" = darwin ]; then
    if brew=$(find_bin brew); then "$brew" install ffmpeg && return 0; fi
    warn "ffmpeg not installed: install Homebrew (https://brew.sh), then run: brew install ffmpeg"
    return 0
  fi
  sudo=none
  if [ "$(id -u)" = 0 ]; then sudo=''; elif sudo -n true 2>/dev/null; then sudo='sudo -n'; fi
  if [ "$sudo" != none ]; then
    if command -v apt-get >/dev/null 2>&1; then
      $sudo apt-get update -qq && DEBIAN_FRONTEND=noninteractive $sudo apt-get install -y -qq ffmpeg && return 0
    elif command -v dnf >/dev/null 2>&1; then $sudo dnf install -y -q ffmpeg && return 0
    elif command -v pacman >/dev/null 2>&1; then $sudo pacman -S --noconfirm --needed ffmpeg && return 0
    elif command -v apk >/dev/null 2>&1; then $sudo apk add -q ffmpeg && return 0
    elif command -v zypper >/dev/null 2>&1; then $sudo zypper -q install -y ffmpeg && return 0
    fi
  fi
  # No root: a static build in ~/.local/bin.
  ftmp=$(mktemp -d)
  url=https://johnvansickle.com/ffmpeg/releases/ffmpeg-release-$arch-static.tar.xz
  if curl -fsSL --retry 4 --retry-all-errors "$url" -o "$ftmp/ff.tar.xz" &&
     curl -fsSL --retry 4 --retry-all-errors "$url.md5" -o "$ftmp/ff.md5" &&
     [ "$(md5sum "$ftmp/ff.tar.xz" | cut -d ' ' -f 1)" = "$(cut -d ' ' -f 1 "$ftmp/ff.md5")" ] &&
     tar -xJf "$ftmp/ff.tar.xz" -C "$ftmp"; then
    for t in ffmpeg ffprobe; do cp "$ftmp"/ffmpeg-*-static/$t "$HOME/.local/bin/$t" && chmod 0755 "$HOME/.local/bin/$t"; done
    rm -rf "$ftmp"
    echo "ffmpeg: installed a static build in ~/.local/bin"
    return 0
  fi
  rm -rf "$ftmp"
  warn "ffmpeg not installed: install it with your package manager"
}

install_graphify() {
  if g=$(find_bin graphify) && "$g" --version 2>/dev/null | grep -q "$GRAPHIFY_VERSION"; then echo "graphify: $g"; return 0; fi
  py=''
  for c in python3.13 python3.12 python3.11 python3.10 /opt/homebrew/bin/python3 /usr/local/bin/python3 python3; do
    p=$(command -v "$c" 2>/dev/null) || continue
    "$p" -c 'import sys; sys.exit(sys.version_info < (3, 10))' 2>/dev/null && { py=$p; break; }
  done
  venv=$HOME/.local/share/graphify/venv
  if [ -n "$py" ] && "$py" -m venv --clear "$venv" >/dev/null 2>&1 &&
     "$venv/bin/pip" install -q --disable-pip-version-check "graphifyy==$GRAPHIFY_VERSION" >/dev/null; then
    ln -sf "$venv/bin/graphify" "$HOME/.local/bin/graphify"
    ln -sf "$venv/bin/graphify-mcp" "$HOME/.local/bin/graphify-mcp"
  elif uv=$(find_bin uv); then
    "$uv" tool install --force "graphifyy==$GRAPHIFY_VERSION" >/dev/null || { warn "graphify: uv tool install failed"; return 0; }
  else
    warn "graphify not installed: needs Python 3.10+ with venv (Debian/Ubuntu: apt install python3-venv) or uv"
    return 0
  fi
  echo "graphify: $("$HOME/.local/bin/graphify" --version 2>/dev/null || echo installed)"
}

install_deps() {
  mkdir -p "$HOME/.local/bin"
  install_ffmpeg || warn "ffmpeg setup failed"
  install_graphify || warn "graphify setup failed"
}

if [ "$deps_only" = 1 ]; then install_deps; exit 0; fi

if [ -z "$bin" ]; then
  for c in "$here/switchboard-node-$os-$arch" "$here/switchboard-node" \
           "$here/../../dist/switchboard-node-$os-$arch"; do
    [ -f "$c" ] && { bin=$c; break; }
  done
fi
tmp=''
trap '[ -z "$tmp" ] || rm -rf "$tmp"' EXIT HUP INT TERM
if [ -z "$bin" ]; then
  [ -n "$hub" ] || { echo 'download needs --hub' >&2; exit 1; }
  base=$(printf '%s' "$hub" | sed -e 's|^ws:|http:|' -e 's|^wss:|https:|' -e 's|/node$||')
  tmp=$(mktemp -d)
  name=switchboard-node-$os-$arch
  curl -fsSL "$base/dl/manifest.json" -o "$tmp/manifest.json"
  expected=$(tr '{' '\n' < "$tmp/manifest.json" | sed -n '/"name"[[:space:]]*:[[:space:]]*"'"$name"'"/s/.*"sha256"[[:space:]]*:[[:space:]]*"\([a-f0-9]*\)".*/\1/p')
  [ "${#expected}" = 64 ] || { echo 'binary absent from manifest or invalid checksum' >&2; exit 1; }
  bin=$tmp/$name
  curl -fsSL "$base/dl/$name" -o "$bin"
  if command -v sha256sum >/dev/null 2>&1; then
    actual=$(sha256sum "$bin" | cut -d ' ' -f 1)
  else
    actual=$(shasum -a 256 "$bin" | cut -d ' ' -f 1)
  fi
  [ "$actual" = "$expected" ] || { echo 'checksum mismatch' >&2; exit 1; }
fi
[ -f "$bin" ] || { echo 'node binary not found' >&2; exit 1; }

mkdir -p "$HOME/.local/bin" "$confdir"
# Stop first so the binary can be replaced (macOS can refuse otherwise).
if [ "$no_service" = 1 ]; then
  :
elif [ "$os" = linux ]; then
  systemctl --user stop switchboard-node.service 2>/dev/null || true
else
  launchctl bootout "gui/$uid/com.switchboard.node" 2>/dev/null || true
fi
cp "$bin" "$dest.new"; chmod 0755 "$dest.new"; mv -f "$dest.new" "$dest"
echo "installed $dest"

if [ -f "$conf" ]; then
  echo "$conf exists; left untouched"
else
  if [ -z "$hub" ] || [ -z "$id" ] || [ -z "$token" ]; then
    echo "first install needs --hub, --id and --token" >&2
    exit 1
  fi
  umask 077
  {
    printf 'hub_url = "%s"\nnode_id = "%s"\ntoken = "%s"\n' "$hub" "$id" "$token"
    printf 'idle_timeout = "30m"\nauto_update = true\n'
    printf 'allowed_roots = ["%s"]\n' "$HOME"
    claude_bin=$(find_bin claude) || claude_bin=''
    if [ -n "$claude_bin" ]; then
      printf '\n[[agents]]\nname = "claude"\nkind = "claude"\nbin = "%s"\n' "$claude_bin"
      for d in "$HOME"/.claude-*; do
        [ -d "$d" ] || continue
        case $d in *.bak|*.bak.*|*.backup|*~|*.orig|*.old) continue ;; esac
        # Credentials live in the Keychain on macOS, so settings.json or projects/ also count.
        [ -f "$d/.credentials.json" ] || [ -f "$d/settings.json" ] || [ -d "$d/projects" ] || continue
        name=${d##*/.}
        printf '\n[[agents]]\nname = "%s"\nkind = "claude"\nbin = "%s"\nenv = { CLAUDE_CONFIG_DIR = "%s" }\n' "$name" "$claude_bin" "$d"
      done
    fi
    copilot_bin=$(find_bin copilot) || copilot_bin=''
    if [ -n "$copilot_bin" ]; then
      printf '\n[[agents]]\nname = "copilot"\nkind = "copilot"\nbin = "%s"\n' "$copilot_bin"
    fi
    codex_bin=$(find_bin codex) || codex_bin=''
    if [ -n "$codex_bin" ]; then
      printf '\n[[agents]]\nname = "codex"\nkind = "codex"\nbin = "%s"\n' "$codex_bin"
    fi
  } > "$conf"
  echo "wrote $conf (review the [[agents]] entries)"
fi

[ "$deps" = 1 ] && install_deps

if [ "$no_service" = 1 ]; then
  echo "service management skipped (--no-service)"
  exit 0
fi

if [ "$os" = linux ]; then
  mkdir -p "$(dirname "$unit")"
  cat > "$unit" <<'UNIT'
[Unit]
Description=Switchboard node daemon
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
ExecStart=%h/.local/bin/switchboard-node --config %h/.config/switchboard/node.toml
Environment=PATH=%h/.local/bin:/usr/local/bin:/usr/bin:/bin:/opt/homebrew/bin
Restart=always
RestartSec=3

[Install]
WantedBy=default.target
UNIT
  systemctl --user daemon-reload
  systemctl --user enable switchboard-node.service >/dev/null 2>&1 || true
  systemctl --user restart switchboard-node.service
  if command -v loginctl >/dev/null 2>&1 && [ "$(loginctl show-user "$USER" -p Linger --value 2>/dev/null)" != yes ]; then
    echo "note: to run without an active login, run once: sudo loginctl enable-linger $USER"
  fi
  echo "logs: journalctl --user -u switchboard-node -f"
else
  mkdir -p "$(dirname "$plist")" "$HOME/Library/Logs"
  cat <<'PLIST' | sed "s|__HOME__|$HOME|g" > "$plist"
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>com.switchboard.node</string>
  <key>ProgramArguments</key>
  <array>
    <string>__HOME__/.local/bin/switchboard-node</string>
    <string>--config</string>
    <string>__HOME__/.config/switchboard/node.toml</string>
  </array>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>ThrottleInterval</key>
  <integer>3</integer>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>__HOME__/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin</string>
  </dict>
  <key>StandardOutPath</key>
  <string>__HOME__/Library/Logs/switchboard-node.log</string>
  <key>StandardErrorPath</key>
  <string>__HOME__/Library/Logs/switchboard-node.log</string>
</dict>
</plist>
PLIST
  launchctl bootout "gui/$uid/com.switchboard.node" 2>/dev/null || true
  launchctl bootstrap "gui/$uid" "$plist"
  launchctl kickstart -k "gui/$uid/com.switchboard.node" 2>/dev/null || true
  echo "logs: tail -f ~/Library/Logs/switchboard-node.log"
fi

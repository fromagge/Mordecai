# Switchboard

One LAN-only web UI for driving Claude Code and Copilot CLIs on several laptops.
A hub serves the browser and stores projects, notes, and chat history in SQLite;
a node daemon on each laptop runs the installed CLIs and shell terminals.
Claude Code has structured chat and permission support; Copilot is a stub.

```text
                         Trusted LAN
  Browser -- HTTP / WebSocket --> Hub :7777
                                  ^     ^
                     outbound WS  |     |  outbound WS
                                  |     |
                          Laptop A     Laptop B
                          node daemon  node daemon
                          Claude       Claude profiles
                          Copilot      PTY terminals
                          PTY terminals
```

Nodes connect out to the hub; laptops need no inbound listening port.
Agent processes and working files stay on their laptop; chat output passes through the hub.

## Quick start: local trial

Use Linux or macOS with Go 1.27, Node.js/npm for the web build, and an installed,
authenticated Claude Code CLI. Set up each Claude profile's credentials on the
laptop before using it in Switchboard.

Build the UI first so the hub embeds the real frontend:
```sh
make web
make build
bin/hub hash-password
```

Enter your UI password on stdin; copy the printed bcrypt hash into
`config/hub.toml` and replace the token placeholder:

```toml
listen = "127.0.0.1:7777"
password_bcrypt = 'PASTE_BCRYPT_HASH_HERE'
data_dir = "data"

[[nodes]]
id = "laptop"
token = "REPLACE_WITH_A_RANDOM_SECRET"
```

Create `config/node.toml` with the same node ID and token. Set `allowed_roots`
to existing project directories. Multiple profiles can use the same Claude
binary with different `CLAUDE_CONFIG_DIR` values:

```toml
hub_url = "ws://127.0.0.1:7777/node"
node_id = "laptop"
token = "REPLACE_WITH_THE_SAME_RANDOM_SECRET"
allowed_roots = ["~/projects"]
idle_timeout = "30m"
auto_update = false # Keep this local trial on the binary you built.

[[agents]]
name = "claude-personal"
kind = "claude"
bin = "claude"
env = { CLAUDE_CONFIG_DIR = "~/.claude" }

[[agents]]
name = "claude-work"
kind = "claude"
bin = "claude"
env = { CLAUDE_CONFIG_DIR = "~/.claude-work" }
```

Protect the configs; run hub and node in separate terminals:
```sh
chmod 600 config/hub.toml config/node.toml
bin/hub --config config/hub.toml
```

```sh
bin/node --config config/node.toml
```

Open <http://127.0.0.1:7777> and sign in. In **Settings**, create a project,
select the laptop and agent profile, and set its working directory to a path
under `allowed_roots`. Open the project and start a chat or terminal.

## Deploy

### Hub: Proxmox LXC

Build the distribution on your build machine:

```sh
make dist
```

This builds the UI, a Linux amd64 hub, and Linux/macOS amd64/arm64 nodes.
Stage the hub binary and node downloads beside the deployment scripts:

```sh
cp dist/switchboard-hub-linux-amd64 deploy/hub/
cp -R dist/downloads deploy/hub/
```

Copy that `deploy/hub/` directory to the Proxmox host. From its parent project
directory, run as root on that host:

```sh
sh deploy/hub/proxmox-create.sh --vmid 121 --download-template laptop-a laptop-b
```

The script creates an unprivileged Debian 13 LXC and installs the hub as a
systemd service. Save the UI password and per-node tokens printed on first
installation. It uses DHCP on `vmbr0`; use the container's actual IP as `HUB`.
The script's firewall permits port 7777 from `192.168.10.0/24`; adjust its `LAN`
constant for your network before running it.

Staged node downloads are copied to `/var/lib/switchboard/downloads` for laptops to install.

### Laptops

Install and authenticate the agent CLIs first. On each Linux or macOS laptop,
replace `HUB`, `X`, and `Y` with the hub address, that laptop's registered node
ID, and its matching token:

```sh
curl -fsSL http://HUB:7777/install.sh | sh -s -- --id X --token Y
```

The installer downloads and checks the binary's SHA-256, installs it under
`~/.local/bin/`, and starts a systemd user service or macOS launchd agent.
It creates `~/.config/switchboard/node.toml` only if absent, discovering Claude,
`~/.claude-*` profiles, and Copilot. Review it: the installer initially allows
your whole home directory; narrow `allowed_roots` to your project directories.
Restart the node service after config changes. On Linux, use
`sudo loginctl enable-linger "$USER"` if it should run while logged out.

See [deployment details](deploy/README.md) for service commands and offline
installation. Publish matching hub and node builds together; restart the hub
or send it `SIGHUP` after replacing downloads to refresh the manifest.

## Features

- **Projects:** group chats and terminals by laptop, working directory, agent,
  model, permission mode, and useful links.
- **Chats with structured trace:** streamed Claude responses, tool calls and
  results, file diffs, and saved history; resume conversations using CLI session IDs.
- **Browser permission approvals:** allow or deny Claude tool requests, with an
  optional denial message, through the node's permission bridge.
- **Terminals:** interactive PTY shells on the project's laptop.
- **Project notes:** edit Markdown in the browser; notes are injected into new
  Claude chats by default via `--append-system-prompt`, with an opt-out when creating a chat.
- **Agent memory browser:** select a Claude profile to read and edit `CLAUDE.md`
  and Markdown memory files under its config directory.
- **Jira through the node:** search issues with JQL, read details, comment,
  transition issues, and start chats from issues. Credentials come from a laptop
  netrc file or a separate token file.
- **Tickets:** a per-project board (Backlog, Ready, In progress, Done). Record your
  voice, paste or drop screenshots, add some context; the hub transcribes the audio
  and a model turns everything into a titled, typed, prioritised ticket with
  acceptance criteria and open questions. Edit anything, reprocess, drag between
  columns, or start a chat from the ticket with its screenshots attached.
- **Powers (web search, Scout browser, shared skills and tools):** a per-project
  switch in Settings. Chats get `web_search` (local SearXNG), `web_fetch`,
  `market_search`/`market_item` and the `scout` tool, all driven through one shared
  real Chrome (Scout), plus the repo's `skills/`, `agents/` and `tools/`, synced to
  every node. Setup, how Scout runs on the node, and a new-install checklist:
  [deploy/SEARCH-AND-SKILLS.md](deploy/SEARCH-AND-SKILLS.md).
- **Overview:** see online laptops, running chats, unread activity, and pending
  approvals across projects.
- **Search:** the command palette switches tabs, starts chats/terminals, and
  searches stored chat text.
- **Node self-update:** enabled by default; verifies SHA-256 and waits for idle
  sessions and closed terminals before replacing and restarting the node.
  Set `auto_update = false` to opt out.

## Tickets and transcription

The Tickets tab in a project turns a voice note, screenshots and a line of context
into a ready-to-work ticket. Keys are `<PREFIX>-<n>` with a per-project counter (the
prefix is the first letters of the project name). Voice and screenshots are stored in
the hub's blob store (audio up to 25 MB, images up to 5 MB each). Processing runs as a
hub background job through the project's analysis model (default Sonnet); it waits for
the usage reserve like analysis does, and the screenshots reach the model through the
node. Without transcription configured the ticket is built from screenshots and
context, and the detail view says "Transcription not set up" (the audio stays
playable).

Transcription is set in the hub's `[transcribe]` table. `url` is tried first and
`cmd` is the fallback when both are set:

```toml
[transcribe]
url     = "http://192.168.10.30:8080/inference"   # whisper.cpp whisper-server, or an OpenAI-compatible
                                              # /v1/audio/transcriptions (faster-whisper-server, speaches)
model   = ""                                  # optional, sent as the "model" form field
timeout = "120s"                              # default 120s, applies to url and cmd
cmd     = ["/opt/switchboard/transcribe-whisper-cpu.sh", "{file}"]   # transcript on stdout
```

The hub POSTs the audio as multipart (`file`, `response_format=json`) and reads
`{"text": "..."}`, which both `whisper-server` `/inference` and the OpenAI-style
endpoints return. `cmd` runs with `{file}` replaced by the audio path (appended when
absent) and the transcript read from stdout.

**GPU server (AMD RX 6400/6500 XT, 4 GB, Navi 24).** Run whisper.cpp's
`whisper-server` in its own LXC, built for Vulkan (Mesa RADV). ROCm does not support
this GPU (gfx1034), and CUDA does not apply; use Vulkan.

```sh
apt install build-essential cmake git ffmpeg libvulkan-dev glslc mesa-vulkan-drivers vulkan-tools
git clone https://github.com/ggml-org/whisper.cpp && cd whisper.cpp
cmake -B build -DGGML_VULKAN=1 && cmake --build build -j --config Release
sh models/download-ggml-model.sh large-v3-turbo-q5_0
./build/bin/whisper-server -m models/ggml-large-v3-turbo-q5_0.bin \
  --host 0.0.0.0 --port 8080 --convert
```

The q5_0 `large-v3-turbo` model fits in 4 GB. `--convert` makes the server run
`ffmpeg` on browser audio (webm/opus, mp4) before decoding. For the container,
pass the GPU through and map the render group: add `/dev/dri/renderD128` (check
`ls /dev/dri`) to the LXC (`dev0: /dev/dri/renderD128,gid=<render gid in the container>`
in `/etc/pve/lxc/<id>.conf`, or `lxc.cgroup2.devices.allow: c 226:* rwm` plus
`lxc.mount.entry: /dev/dri dev/dri none bind,optional,create=dir`), and make sure the
service user is in the container's `render` group. `vulkaninfo --summary` inside the
container should list the RADV device. Run `whisper-server` from a systemd unit.

**This deployment.** The hub CT already has the RX 6400 (`/dev/dri/renderD128`), so
whisper-server runs on the hub itself: whisper.cpp built with Vulkan in
`/opt/whisper.cpp`, the model at
`/opt/whisper.cpp/models/ggml-large-v3-turbo-q5_0.bin`, and
`deploy/hub/whisper-server.service` (user `whisper` in `render`/`video`, English only
with `-l en`, listening on `127.0.0.1:8178`). `hub.toml` has
`[transcribe] url = "http://127.0.0.1:8178/inference"`. An 11 s clip (wav or
webm/opus) transcribes in about 1–1.5 s.

**CPU fallback.** On the hub itself, with no GPU, install `ffmpeg` and whisper.cpp
(`whisper-cli`), fetch `ggml-base.en.bin`, and point `cmd` at
`deploy/hub/transcribe-whisper-cpu.sh`, which converts to 16 kHz mono WAV with ffmpeg
and runs `whisper-cli -m ggml-base.en.bin -nt -f <wav>` (set `WHISPER_MODEL` to use
another model file).

## Keyboard shortcuts

| Shortcut | Action |
| --- | --- |
| Ctrl/Command + K | Toggle command palette |
| Alt + 0 | Overview |
| Alt + 1–9 | Go to tab 1–9 |
| Alt + [ / Alt + ] | Previous / next tab |
| Alt + W | Close current tab |
| Alt + N | New chat in current project (falls back to first project) |
| Alt + T | New terminal in current project (falls back to first project) |
| ? | Toggle shortcut help when outside a text field |
| Escape | Close palette or dialogs that handle Escape |
| Up / Down, Enter | Select / open a command palette result |
| Enter / Shift + Enter | Send chat message / insert newline |
| Ctrl/Command + Enter | Submit the new-chat dialog from its prompt field |

## Security model

Use a trusted LAN only. Restrict plain HTTP/WebSocket access with your bind address
and firewall. Do not expose the hub to the internet.

The shared UI password is stored as a bcrypt hash. Login issues an HttpOnly,
SameSite=Strict session cookie. Each node authenticates separately with its
configured token; give each laptop a distinct random token.

### Authentik / OIDC login

The hub can sign users in through an OpenID Connect provider such as Authentik
(authorization code + PKCE, state and nonce). Add an `[auth.oidc]` table to
`hub.toml`:

```toml
[auth]
password_login = true   # keep as break-glass; false hides it and /api/login returns 403
trusted_proxies = ["192.168.10.100/32"]   # e.g. Caddy; trusted for X-Forwarded-Proto

[auth.oidc]
issuer = "https://auth.example.com/application/o/switchboard/"
client_id = "switchboard"
client_secret_file = "/etc/switchboard/oidc-secret"   # regular file, mode 0600
redirect_url = "https://switchboard.example.com/api/auth/oidc/callback"
scopes = ["openid", "profile", "email", "groups"]
allowed_groups = ["switchboard-users"]   # `groups` claim; empty allowlists admit any authenticated user
allowed_emails = []
label = "Sign in with Authentik"
```

The hub starts even when the provider is unreachable; discovery is retried on each
login. `GET /api/auth/config` tells the UI which methods exist, `GET /api/me` returns
`{name,email,subject,method}`, and logout of an OIDC session returns `end_session_url`.
Optionally trust an identity header from a proxy outpost with `[auth.forward]`
(honoured only from `trusted_proxies`). Cookies are marked `Secure` over TLS or when
a trusted proxy sends `X-Forwarded-Proto: https`. Step-by-step Authentik setup, a
Caddy block and a blueprint are in [`deploy/hub/authentik.md`](deploy/hub/authentik.md).

Session and terminal working directories must be within `allowed_roots`.
Filesystem browsing/editing also allows configured agent config directories.
Paths are checked after resolving symlinks, and a secrets denylist blocks both
requested and resolved paths, including `.env*`, keys, credentials, token/secret
names, `.ssh`, `.aws`, and configured Jira credential files.
These filesystem rules govern Switchboard's file RPCs; shell commands and agent
tools run with the laptop user's permissions.

Jira credentials stay on the laptop and are sent directly to Jira, never to the
hub or browser. For netrc authentication, add this to the node config:

```toml
[jira]
base_url = "https://acme.atlassian.net"
netrc_file = "~/.config/jira/netrc"
```

Use `machine acme.atlassian.net login EMAIL password API_TOKEN` in the netrc file.
It must have mode `0600`; the node refuses other modes.
The installer and binary download endpoints are available without browser login.

## Config reference

See [hub.example.toml](config/hub.example.toml) and
[node.example.toml](config/node.example.toml) for supported settings.
Default configs: hub `config/hub.toml`, node `~/.config/switchboard/node.toml`.
Both accept `--config PATH`.
The hub's `data_dir` holds `switchboard.db`; `downloads_dir` defaults to
`<data_dir>/downloads`. Node paths and profile environment values support `~`.

## Development

```sh
make web                   # Install web dependencies and build the UI.
make build                 # Build Go binaries; embed web/dist if present.
make test                  # go vet ./... and go test ./...
go test ./...
npm --prefix web test
npm --prefix web run dev   # Vite; /api HTTP and WebSocket proxy to localhost:7777.
```

Keep the hub and node running while using the Vite URL. Without
`web/dist/index.html`, `make build` embeds a placeholder page.

For browser tests, build the UI with `make web`, install the e2e dependencies
with `npm --prefix e2e install`, then run `npm --prefix e2e test`.
The suite builds the binaries and launches a real hub plus two nodes with fake
Claude agents. It uses `/usr/bin/chromium` by default; set `CHROMIUM` to override.
See [e2e/README.md](e2e/README.md).

## Limitations

- Copilot is a per-turn plain-text runner stub; full structured session and
  permission support is not implemented.
- No built-in TLS: LAN only.
- Terminal output is live, not persisted as scrollback on the hub.

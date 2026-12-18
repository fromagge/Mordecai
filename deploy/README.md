# Deploying Switchboard

One hub (Debian 13 LXC) plus one node daemon per laptop. Nodes dial out to the hub;
laptops open no inbound ports. LAN only: do not expose the hub to the internet.

## Build

```sh
make dist   # installs web dependencies, builds the UI, then cross-compiles Go
```

Produces `dist/` binaries for `switchboard-hub` (linux/amd64) and `switchboard-node`
(linux/amd64, linux/arm64, darwin/amd64, darwin/arm64). The installers look for these names in their own directory,
then in `../../dist/`, using `switchboard-hub-linux-amd64` and
`switchboard-node-<os>-<arch>`. Alternatively pass `--bin PATH`.

## Hub (inside the LXC, as root)

Copy `deploy/hub/` and the hub binary into the LXC, then:

```sh
./install-lxc.sh --bin ./switchboard-hub-linux-amd64 laptop-a laptop-b laptop-c
```

This creates the `switchboard` user, `/opt/switchboard/switchboard-hub`,
`/etc/switchboard/hub.toml` (only if absent), state in `/var/lib/switchboard`, and enables
the `switchboard-hub` systemd unit. On first run it prints the generated UI password and
one token per node ID. Save them; they are not shown again. The hub listens on
`0.0.0.0:7777`.

Change the password: `/opt/switchboard/switchboard-hub hash-password 'new'`, paste the
output into `password_bcrypt`, then `systemctl restart switchboard-hub`.

## Hub on Proxmox (one shot)

On the Proxmox host as root, from a directory holding `switchboard-hub-linux-amd64` and
`deploy/hub/` (`install-lxc.sh`, `switchboard-hub.service`, the two `proxmox-*.sh`):

```sh
./proxmox-create.sh --vmid 121 laptop-a laptop-b     # [--hostname --memory --disk --template --download-template]
./proxmox-update.sh --vmid 121                       # later: push a new binary and restart
```

`proxmox-create.sh` refuses an existing VMID, creates an unprivileged Debian 13 LXC
(`ip=dhcp` on vmbr0, nesting on, onboot), writes `/etc/pve/firewall/<id>.fw` (inbound DROP
except 7777/tcp from 192.168.10.0/24), removes SSH and postfix, runs `install-lxc.sh`, then
prints the MAC (add the DHCP reservation for `192.168.10.<VMID>`), the UI password, the node
tokens and a ready-made `install.sh` line per node. If no Debian 13 template is on
`local` it prints the `pveam` command; `--download-template` fetches it instead.

## Node (each laptop, no sudo)

Copy `deploy/node/` and the matching binary to the laptop, then:

```sh
./install.sh --hub ws://HUB_IP:7777/node --id laptop-a --token TOKEN
```

It installs `~/.local/bin/switchboard-node`, writes `~/.config/switchboard/node.toml` if
absent, and starts a systemd user unit (Linux) or launchd agent (macOS). Re-running updates
the binary and unit and keeps your config. The config is auto-detected:

- `claude` on PATH → profile `claude`
- one profile per `~/.claude-*` dir, with `CLAUDE_CONFIG_DIR` set
- `copilot` on PATH → kind `copilot`

It also sets up the tools every node's agents use (skip with `--no-deps`, or run only this
step with `--deps-only`):

- **ffmpeg**: Homebrew on macOS; on Linux the package manager when root or passwordless
  sudo is available, otherwise a static build in `~/.local/bin`.
- **graphify** (pinned by `GRAPHIFY_VERSION`): a venv in `~/.local/share/graphify/venv`
  (Python 3.10+; Debian needs `python3-venv`), linked into `~/.local/bin`, or `uv tool`.

A running node re-runs that step itself (at most daily) when either tool is missing, so
nodes installed earlier catch up after a self-update. Every 30 minutes it rebuilds the code
graph of each git repo under `allowed_roots` whose HEAD moved (`graphify update <repo>`:
code only, no LLM; per repo, never across a folder of repos; paused below 3 GiB free),
keeps `graphify-out/` out of git status via `.git/info/exclude`, and tells every agent
(Claude, Codex, Copilot) to query the repo's graph before searching code by hand.

On Linux, run `sudo loginctl enable-linger $USER` once if the node should run while you
are logged out. Add `--no-service` to install or uninstall without invoking
service managers (use a temporary HOME for isolated checks). Remove with `./install.sh --uninstall [--purge]`.

## Config reference

`node.toml`:

```toml
hub_url = "ws://HUB_IP:7777/node"
node_id = "laptop-a"                  # must match a [[nodes]] id on the hub
token   = "..."                       # must match that node's token
idle_timeout = "30m"                 # reap Claude processes between turns
allowed_roots = ["/home/me"]          # dirs the node may cd into / read

[[agents]]
name = "claude-team"
kind = "claude"                       # claude | copilot
bin  = "claude"
env  = { CLAUDE_CONFIG_DIR = "~/.claude-team" }
```

Optional node `[jira]` keys are `base_url`, `email`, `token_file`, and `default_jql`;
see [the example config](../config/node.example.toml). The token file must have mode
`0600` and stays on the node.

`hub.toml`:

```toml
listen = "0.0.0.0:7777"
password_bcrypt = '...'               # single quotes: the hash contains $
data_dir = "/var/lib/switchboard"

[[nodes]]
id = "laptop-a"
token = "..."
```

Optional `[transcribe]` (voice notes on Tickets): `url` (a whisper.cpp `whisper-server`
`/inference` or an OpenAI-compatible transcription endpoint), `model`, `timeout`
(default `120s`) and `cmd` (a command that prints the transcript; `{file}` is the audio
path). `url` is tried first, then `cmd`. `deploy/hub/transcribe-whisper-cpu.sh` is a
CPU `cmd` (ffmpeg to 16 kHz WAV, then `whisper-cli` with `ggml-base.en.bin`). For the
GPU setup, whisper.cpp built with `-DGGML_VULKAN=1` in its own LXC with `/dev/dri`
passed through, see the README's "Tickets and transcription".

## Powers: local web search and shared skills

Overview of how search, Scout and skills fit together: [SEARCH-AND-SKILLS.md](SEARCH-AND-SKILLS.md).

Powers follow the project. Turn on "Powers" in Settings, project, and every chat in that project
gets the extras below on whatever node it runs, even a node whose profiles have no `powers` flag.
Other projects on that node stay without them. The hub sends the flag with each `session.start`.
Setting `powers = true` on an `[[agents]]` entry in `node.toml` still works and turns the extras on
for that profile in every project.

Powers give a chat two extras:

- `web_search`: goes through the hub's own SearXNG at 127.0.0.1:8888 (`[search] url` in `hub.toml`
  overrides it). No hosted search tool is used.
  `web_fetch` reads a public page from the node itself and refuses LAN, loopback and metadata addresses.
  Both are allowed without asking.
- The repo's skills and agents: `skills/<name>/` and `agents/<name>.md` in the repo are the single
  source of truth (edit them as files). `make dist` zips them into one reproducible
  `downloads/skills.zip` (`go run ./cmd/skillzip`; `make check-skills` proves two builds match), and
  the hub lists it as `skills` in `/dl/manifest.json` with its sha256. Each node checks it every
  10 minutes, keeps the sha256-verified zip under `data_dir/skills/`, and writes its files into the
  config dir of every Claude profile with powers (`~/.claude` by default): `skills/<name>/` and
  `agents/<name>.md`, plus a `.switchboard-managed.json` listing every file and its hash. On each
  sync tick and right before each Claude run the files are re-hashed against the verified bundle;
  a changed, missing or extra file is restored and logged as a warning, and managed files that left
  the bundle are removed. Skills and agents the node did not install are left alone (logged once
  per sync, listed as "Unmanaged" in Settings), except an unmanaged namesake of a managed one,
  which is moved to `data_dir/skills-backup/<timestamp>/` first. `skills/synced/` is never touched.
  Nodes with a powered profile start this at boot. Other nodes start it lazily at the first
  powered chat, and if nothing is cached yet that chat waits up to 20 s for one sync. Unpowered
  profiles (work profiles) are untouched. Old plugin zips under `data_dir/plugins/` are deleted.
- Toolbox tools: `tools/<name>/` (`TOOL.md`, `tool.json`, the script files) is embedded in the hub
  and imported at startup, only when a tool's content hash differs from the last imported one
  (table `tool_repo_imports`), so edits agents save with `save_tool` survive until the repo copy
  changes. `tool.json` holds `summary`, `scope`, `platforms`, `run` and, to create a project tool
  the hub doesn't have yet, `project` (id or name); an existing tool keeps its project. Tools
  removed from the repo stay in the Toolbox.

The hub's `hub-deploy` helper must allow `downloads/skills.zip` in the upload (see
`deploy/hub/hub-deploy.sh`); reinstall it on the hub once with `proxmox-enable-node-deploy.sh`.

Upstream skills (superpowers, frontend-design, impeccable, caveman) are vendored, not fetched at
run time. Their pinned commits, exclusions and review notes live in `skills/_upstream/`
(`pins.json`, `REVIEW.md`, licences). To update one, review the upstream diff, bump its pin, run
`python3 -I skills/_upstream/refresh.py [name]` and commit the resulting diff.

### Scout: the shared browser

`web_fetch`, `market_search` (MercadoLibre the region, Amazon.com, Facebook Marketplace logged
out) and `market_item` run in one headful Chromium on the hub, with one persistent profile, so every chat looks like the same person
browsing. Pages load one at a time with 7-15 s between them and uneven scrolling. Carts, checkout,
payment and account pages are refused, and so is anything on the LAN. A verification page stops
the call and pauses that site for 10 minutes. Keep Facebook logged out in this profile: every
chat shares it. `market_search` remembers each search's results (hub DB, 90 days), so repeating a
search reports new listings, price changes and listings no longer showing.

- Install it with `deploy/hub/scout/install.sh` (root, in the hub LXC). The display is Xvfb :99,
  DevTools listens on 127.0.0.1:9222 only, and x11vnc listens on the unix socket
  /run/scout/vnc.sock (group switchboard).
- To log in to a marketplace or solve a captcha, open `/scout/` on the hub while logged in to
  Switchboard. It is noVNC on the shared browser's screen; the screen never listens on the network.
- If the browser is down, `web_fetch` falls back to a plain fetch from the node.
- `[browser]` in hub.toml overrides `cdp`, `novnc` and `vnc_socket`.

Install SearXNG with `deploy/hub/searxng/install.sh`, run as root in the hub LXC.

## Troubleshooting

| Where | Command |
|---|---|
| Hub logs | `journalctl -u switchboard-hub -f` |
| Hub status | `systemctl status switchboard-hub` |
| Node logs (Linux) | `journalctl --user -u switchboard-node -f` |
| Node status (Linux) | `systemctl --user status switchboard-node` |
| Node logs (macOS) | `tail -f ~/Library/Logs/switchboard-node.log` |
| Node status (macOS) | `launchctl print gui/$(id -u)/com.switchboard.node` |
| Restart (macOS) | `launchctl kickstart -k gui/$(id -u)/com.switchboard.node` |

- Node stays offline: check `hub_url` and the hub IP/port, and that `node_id` and `token`
  match a hub `[[nodes]]` entry.
- `claude` not found: the units set PATH to `~/.local/bin`, `/usr/local/bin`, `/usr/bin`
  (and `/opt/homebrew/bin` on macOS). For other locations, edit the unit or plist and
  reload.
- Edited `node.toml`: restart the service. On macOS, use `kickstart -k` as above.

## Hub-hosted node installation and updates

`make dist` also creates `dist/downloads/`. Ship that directory beside the hub
binary; `install-lxc.sh` copies it to `/var/lib/switchboard/downloads`.
On a fresh laptop:

```sh
curl -fsSL http://HUB:7777/install.sh | sh -s -- --id work2 --token TOKEN
```

The script downloads the matching macOS/Linux amd64/arm64 binary and verifies
SHA-256 before installing. Service definitions are included inline. `--bin PATH`
still supports offline installation. These LAN-only endpoints require no login.
Hub `downloads_dir` defaults to `<data_dir>/downloads`; `/dl/manifest.json` caches
names, platforms, sizes and digests, with the hub build version. Publish matching
hub and node builds together. Restart the hub or send `SIGHUP` after replacing
binaries to refresh the manifest. Existing nodes check on their next connection.

Nodes default to `auto_update = true`; set it to `false` to opt out. Updates wait
until every session is idle or sleeping and all terminals are closed. The node
verifies and atomically replaces its executable, stops idle runners, waits for
exit/history acknowledgements, and execs itself with the same arguments. Chats
resume using their persisted CLI session IDs; active turns are never stopped.

`install-lxc.sh`, `proxmox-create.sh` and `proxmox-update.sh` copy
`switchboard-node-*` from a `downloads/` directory next to the script (create/update
push it into the CT's `/var/lib/switchboard/downloads`, owned by `switchboard`) and
send the hub `SIGHUP` so the manifest reloads.

## Deploy from a node

A node (the Personal one, CT 114) can ship the hub over SSH using its deploy key for the hub CT.
Separately, the hub holds a restricted, start-only key for the Proxmox wake gate;
that key grants no administrative shell access.
On the host, once, run `proxmox-enable-node-deploy.sh --vmid 108 --node-ip 192.168.10.114 --pubkey-file
node.pub`. It installs `openssh-server` in the hub CT, adds an unprivileged `deploy` user that
accepts only that node's key (no passwords, no root login), and opens TCP 22 in the CT's firewall
for that one IP. The host's own sshd settings are not touched.

`deploy` has passwordless sudo inside the hub CT (root there, not on the Proxmox host), so the
node can also install updates and packages and run commands. Two helpers are installed for the
common jobs:

- `sudo hub-deploy`: installs `~/incoming/switchboard-hub-linux-amd64` and `downloads/switchboard-node-*`,
  after backing the hub database up to `/var/lib/switchboard/pre-deploy-auto`, then restarts the hub.
- `sudo hub-mint`: prints a 15 minute hub session cookie, for diagnostics through the hub API.

`deploy-from-node.sh` runs `make dist`, uploads the result and calls `hub-deploy`; with `mint` it
prints a cookie. It expects an ssh alias `hub` for `deploy@<hub CT>`. Whoever holds the key is root
in the hub CT (any hub binary, the database, every node token), so treat it like root access.

## Idle shutdown for LXC nodes

Optional in `node.toml` (absent block disables it):

```toml
[idle_shutdown]
after = "6h"
daily_after = "22:00"
daily_grace = "10m"
timezone = "America/Panama"
dry_run = true
```

Either rule can trigger: (1) idle continuously for `after`; (2) once the local
clock passes `daily_after`, idle continuously for `daily_grace` (default 10m).
The daily window ends at local midnight and starts again at the next cutoff.
The grace can include idle time before the cutoff. Neither rule stops running
work. On every daemon start (including boot, restart and self-update), the idle
clock starts fresh and the daily rule waits at least `daily_grace` plus 30m.
Thus waking after the cutoff still leaves time to start work. `after` and
`daily_after` may each be omitted, but at least one is required. Durations must
be positive; time is strict 24-hour HH:MM; timezone must be an installed IANA
zone (default UTC). Invalid settings fail config loading.

Idle reuses the updater's no-terminal / idle-or-sleeping-session check, with
additional guards for live agent subprocesses, queued/executing commands and
RPCs (including routine runs through sessions), and outstanding hub calls.
Session/terminal input, output, starts and exits reset the clock. Browser
viewers do not count; stats/disk polling blocks shutdown only while its RPC is
running and does not reset the clock. Idle agent processes must first exit via
their normal idle reaper (`idle_timeout`); their exit starts a fresh idle period.
A minute timer checks the stored clock; it does not infer activity from viewers.

Real shutdown rejects new work, waits up to 30s for output/history acknowledgements
and outgoing replies, sends a WebSocket going-away close to the hub, logs the reason,
and executes `sudo -n systemctl poweroff`. It defers if disconnected or unable to
drain. This is separate from the existing manual `power_off_file` mechanism;
inside an LXC, systemd poweroff stops the CT. The service must be enabled at boot
and its user needs passwordless sudo for that exact command. Verify permission
with `sudo -n -l /usr/bin/systemctl poweroff`; **do not execute poweroff to test**.

Start with `dry_run = true`: it only logs `would shut down` and the reason,
without disconnecting, stopping runners, or running the shutdown command. Review
at least 24 hours of `journalctl -u mordecai-node --since '24 hours ago'` before
the owner changes it to false and restarts the service. Personal uses 6h / 22:00;
Acme (`team`) uses 3h / 20:00, both in America/Panama. Waking the CT is handled
externally; the enabled node service reconnects normally after boot.

## Wake nodes when a message arrives

Configure the wake command on each eligible hub `[[nodes]]` entry:

```toml
[[nodes]]
id = "team"
token = "..."
wake_cmd = [
  "/usr/bin/ssh",
  "-i", "/var/lib/switchboard/wake_ed25519",
  "-o", "IdentitiesOnly=yes",
  "-o", "BatchMode=yes",
  "-o", "ConnectTimeout=10",
  "-o", "StrictHostKeyChecking=accept-new",
  "-o", "UserKnownHostsFile=/var/lib/switchboard/wake_known_hosts",
  "sbwake@192.168.10.2", "{node}"
]
wake_timeout = "2m"
```

`wake_cmd` is an executable plus literal arguments, without a shell; `{node}` is
replaced by the configured node ID. Use the actual installed `sb_wake` invocation
(or an existing restricted SSH gate's argv) accessible to the hub service user.
No wake command means the existing `node offline` behaviour. `wake_timeout` must
be positive and defaults to two minutes, including command execution and boot.
The installed host gate accepts only `team` (CT 111) and `personal` (CT 114),
and returns success for an already-running CT. Add this argv to both eligible
`[[nodes]]` entries; leave all other nodes without `wake_cmd`. No global `[wake]`
block or per-node `wake = true` flag is needed.

Host setup is a separate owner-operated step (`deploy/hub/proxmox-enable-node-wake.sh`
in the host-side setup checkout). Its `sbwake` account uses a forced command,
`restrict`, and source restriction `from="192.168.10.108"`. The root gate maps only
those two node IDs to `pct start`; it denies other strings and arbitrary shell
commands. The hub private key stays at `/var/lib/switchboard/wake_ed25519`, owned
by `switchboard` with mode 0600; never copy it into the repository or logs.
The hub service user must also be able to write `wake_known_hosts` in that directory.
Hub-side configuration calls that existing gate; it does not install, change or
administer anything on the Proxmox host. Restart the hub after editing its config,
when no chat is mid-turn.

New chat starts, messages to existing chats, attachment delivery and opening a
terminal wake an offline node, wait for its authenticated connection, then send
the work. Concurrent messages share one wake attempt for that node. A canceled
browser request stops its own wait without canceling other requests' wake.
Stats polling, history browsing and background RPCs do not wake sleeping nodes.
Failures/timeouts return an error to the sender and are logged on the hub as
`node wake command failed` or `waiting for node ... to reconnect`. Test with an
offline node and one message; verify `waking node`, `node reconnected after wake`,
and delivery in the chat. A running node receives work without invoking the gate.

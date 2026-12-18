# Switchboard — plan

One local web UI to drive the AI CLIs on three work laptops (3 jobs, 3 accounts:
2× Claude Code, 1× GitHub Copilot CLI). LAN only, single user, never exposed to
the internet.

## Decisions (from the user, 2026-10-21)

- **Network:** home LAN only. Each laptop's daemon dials OUT to the hub over a
  websocket (no inbound ports on the laptops).
- **Hub host:** a Proxmox LXC on pve (192.168.10.2). Develop/test on this laptop first.
- **Laptop OSes:** macOS (darwin/arm64) and Linux (linux/amd64). No Windows.
- **Chat UI:** structured chat (codegen agent-trace style: messages, tool calls,
  diffs) driven by the CLIs' JSON streaming, **plus** real terminals (xterm.js).
- **Look:** steal the UI of `~/projects/codegen/cloud/codegen-frontend`
  (React Router + Tailwind). Navigation = browser-like: left vertical tabs.
- **Language:** Go for both binaries (fast, single static binary, trivial
  cross-compile). Frontend = Vite + React + TS + Tailwind, built and embedded
  into the hub binary with `go:embed`. No Node at runtime.

## Components

```
browser ──HTTP+WS──> hub (Go, LXC on pve)  <──WS (outbound)── node (Go daemon) on laptop A
                       │ SQLite (modernc, no cgo)  <──WS── node on laptop B
                       │ embedded web/dist         <──WS── node on laptop C
```

### `cmd/hub`
- Serves the SPA, `/api/*` JSON, `/api/ws` (browser), `/node` (daemons).
- Single-user auth: password from config (bcrypt hash) → HttpOnly cookie.
  Nodes auth with a per-node token (constant-time compare).
- SQLite at `data/switchboard.db`: projects, nodes, sessions, session_events,
  terminals (metadata only), notes (memory), settings.
- Fans out node events to subscribed browsers; persists session events so a
  chat survives browser reloads and node restarts.

### Node distribution

Hub `downloads_dir` defaults to `<data_dir>/downloads`. Unauthenticated read-only
LAN endpoints `/dl/manifest.json` and `/dl/<manifest-name>` expose the four
`switchboard-node-{linux,darwin}-{amd64,arm64}` builds. The manifest has
`{version,files:[{name,os,arch,sha256,size}]}`, cached at startup and on SIGHUP;
version is the hub build version. Deploy hub and node binaries from the same build.
`/install.sh` embeds the node installer with a request-host-derived hub URL and
inline service definitions. The installer downloads and verifies SHA-256 unless
a local binary is available. `make dist` populates `dist/downloads/`.

After authenticated `hello`, the hub sends `node_update {version,url,sha256}`
when a matching platform build has a different version. Node `auto_update`
defaults to true. Updates defer during running turns and while terminals are
open, retrying when idle. The node verifies a temporary download beside its
symlink-resolved executable, chmods 0755, atomically renames, stops idle runners
as sleeping, waits for unacknowledged history/exits to drain, and uses
`syscall.Exec` with the original arguments/environment. Input resumes via the
stored CLI session ID after reconnect; active sessions are never killed.

### `cmd/node` (the daemon on each laptop)
- Config `~/.config/switchboard/node.toml`: `hub_url`, `node_id`, `token`,
  `allowed_roots` (dirs it will cd into / read), `agents` list.
- Reconnects with backoff; on reconnect sends `hello` + replays unacked events
  from an in-memory ring buffer (per session/terminal seq numbers).
- Agents are *profiles*, not just binaries — this laptop alone has `claude`,
  `claude-team` (CLAUDE_CONFIG_DIR=~/.claude-team), `claude-aff`:
  ```toml
  [[agents]]
  name = "claude-team"
  kind = "claude"            # claude | copilot
  bin  = "claude"
  env  = { CLAUDE_CONFIG_DIR = "~/.claude-team" }
  ```
- Session runners:
  - **claude**: `claude -p --input-format stream-json --output-format stream-json
    --verbose [--resume <id>] [--model m] [--permission-mode m]
    [--append-system-prompt <project memory>]`, long-lived process; user turns
    written to stdin as stream-json `user` messages; every stdout JSON line
    forwarded verbatim as an event. Interrupt = SIGINT; stop = kill.
  - **copilot**: GitHub Copilot CLI (`copilot -p ...`). Use its JSON output
    mode if the installed version has one, else wrap plain stdout lines as
    `{"type":"text","text":...}` events and run one process per turn with
    `--resume`/`--continue`. Isolated behind the same Runner interface.
- PTY terminals via `github.com/creack/pty` (darwin + linux).
- Small RPCs: `agents.list`, `mcp.list` (`claude mcp list` for that profile),
  `fs.list` / `fs.read` / `fs.write` restricted to `allowed_roots` + the
  agent's config dir (for CLAUDE.md / memory files).

### Wire protocol (`internal/proto`)

JSON text frames, envelope `{"type": "...", "id"?: "req-id", ...}`.
Requests carrying `id` get `{"type":"reply","id":..,"ok":bool,"result"|"error"}`.

hub → node: `session.start {session_id, agent, cwd, prompt, resume_id?, model?,
permission_mode?, system_append?}`, `session.input {session_id, text}`,
`session.interrupt {session_id}`, `session.stop {session_id}`,
`term.open {term_id, cwd, cols, rows, cmd?}`, `term.input {term_id, data_b64}`,
`term.resize {term_id, cols, rows}`, `term.close {term_id}`,
`session.permission {session_id, request_id, behavior:"allow"|"deny", message?, always?:bool}`,
`ack {stream, seq}`,
`rpc {id, method, params}`.

node → hub: `hello {node_id, hostname, os, arch, version, agents:[{name,kind,
version}], sessions:[{session_id,status:"running"|"idle",seq?}],
terminals:[{term_id,seq?}], features?:["jira"]}`, `session.event {session_id, seq, event}` (raw CLI JSON),
`session.exit {session_id, code, error?, reason?}`, `term.output {term_id, seq, data_b64}`,
`term.exit {term_id, code}`, `reply {...}`.

Browser ↔ hub `/api/ws`: browser sends `sub {stream}` / `unsub` where stream is
`session:<id>` / `term:<id>` / `nodes` / `sessions`, plus the same session/term commands as
above (hub routes them to the owning node). Hub sends `session.event`,
`session.exit`, `term.output`, `term.exit`, `node.status`.
The `sessions` stream delivers metadata for both sessions and terminals:
`{type:"session.updated",session:<row>}` and
`{type:"terminal.updated",terminal:<row>}`. Each row has exactly the JSON shape
of its entry in `GET /api/state` (`sessions[]` or `terminals[]`, including nulls).
Subscribe before fetching the initial REST snapshot; this stream has no initial
replay. Creation and persisted row changes (including status, title, archived,
updated_at, last_cost_usd, pending_permissions, and cli_session_id) schedule a
push. Per-row bursts coalesce with at least 250ms between pushes, and a trailing
push reads the latest committed row. Thinking/stream events that leave the row
unchanged do not schedule metadata pushes. `unsub {stream:"sessions"}` stops both
update types; per-session and terminal output subscriptions remain independent.
On `sub session:<id>` the hub sends the latest 500 stored events in ascending
sequence order, then live events. Hub config `history_limit` changes this limit
(omitted or zero means 500; negative values are rejected). If older stored events
exist, replay starts with
`{type:"session.history_truncated",session_id,first_seq}`; `first_seq` is the
sequence of the first replayed event. Fetch earlier events through REST paging.
Sequence gaps are valid: `system` events with `subtype:"thinking_tokens"` are
acknowledged and forwarded live but never persisted (including the final update).
New thinking-token updates are absent from history and search; previously stored
updates remain until pruned. Other events retain their original seq.

`hello` lists only live processes. The hub marks running/idle sessions and open
terminals exited when their node disconnects (and on hub startup), then restores
listed statuses on reconnect without restarting or killing the processes. Each
listed `seq` is the stream high-water mark at the snapshot: replay at or below it
is persisted but does not override the snapshot's live status. Terminals expose
`status:"open"|"exited"` in `GET state`; `term.exit` persists `exited`. `term.open`
with an existing exited `term_id` reuses its stored node, project, cwd and title;
only `term_id` is required to reopen (optional cols/rows/cmd still apply).

Permission handling is enabled only for Claude sessions with empty or `default`
`permission_mode`. The node adds `--mcp-config` with a `switchboard` stdio server
running its own executable as `mcp-permission --socket <private-session-socket>`,
and `--permission-prompt-tool mcp__switchboard__approve`. The MCP `approve` tool
accepts `{tool_name,input,tool_use_id}` and waits for the browser's answer. Its
text result is JSON `{behavior:"allow",updatedInput:<original input>}` or
`{behavior:"deny",message:"..."}`. See the [Claude CLI reference](https://code.claude.com/docs/en/cli-reference)
for CLI/MCP configuration; installed CLI help also documents inline `--mcp-config`.

The node emits these JSON objects inside ordinary sequenced, persisted
`session.event` frames:

- `{type:"permission_request",request_id,tool_name,input,tool_use_id}`
- `{type:"permission_response",request_id,behavior:"allow"|"deny",message,always:bool}`

The browser sends `session.permission` on `/api/ws`; the hub forwards it to the
owning node. An optional envelope `id` gets a normal `reply`. `allow` uses the
original tool input; `deny` uses the supplied message or `Denied by user`.
`always:true` on an allow remembers the identical tool name and input for that
running session only; it does not authorize different commands or survive a
process restart. Both requests and responses replay on subscription, so a UI
reconstructs pending prompts by removing requests with a matching response.
Duplicate/unknown request IDs and invalid behaviors return an error reply.
Ending a session denies its remaining requests with message `session ended`.

Node config `idle_timeout` is a positive Go duration string (default `"30m"`).
Only Claude processes between turns are reaped. The node sends
`session.exit {session_id,seq,code:0,reason:"idle"}` without an error; the persisted
session status is `sleeping`. `session.input` resumes a sleeping session with its
saved CLI session ID and a fresh permission socket.

RPC `agents.memory_roots` (no params) returns `[{agent,config_dir}]` with expanded
absolute profile config paths (`CLAUDE_CONFIG_DIR`, otherwise `~/.claude`). All
configured profile config directories are allowed for `fs.*`, alongside
`allowed_roots`; request paths expand `~` before symlink-aware containment checks.
`agents.list` and startup `hello.agents` report profile-environment `--version`
output (5s timeout; `unknown` if probing fails).

### REST (`/api/…`)
`POST login`, `POST logout`, `GET state` (projects, nodes+online, sessions,
terminals), `POST/PATCH/DELETE projects`, `POST sessions` (create+start),
`PATCH sessions/:id` (rename/archive), `GET sessions/:id/events`,
`GET search?q=`,
`GET/PUT projects/:id/notes`, `POST nodes/:id/rpc` (fs/mcp).

`GET /api/state` includes sessions' `created_at`, `updated_at` (last persisted
event receipt time, initially creation time), `last_cost_usd` (the latest result
event's `total_cost_usd`, or null if absent), and `pending_permissions` (request
events without a response matching `request_id` within that session). Latest
result is determined by sequence number, including replayed events. Terminals
include `created_at`. Timestamps are UTC RFC3339 strings. SQLite columns and
transactional insert triggers maintain these fields; state reads do not scan
event history. Migration backfills retained events; legacy creation times use
the earliest event or migration time if unavailable (also for legacy terminals).
Pruning preserves summaries and permission matching information.

`GET /api/sessions/:id/events?before=<seq>&limit=<n>` returns the closest older
events; `?after=<seq>&limit=<n>` returns the next newer events. Cursors are
exclusive positive sequence numbers and cannot be combined. All pages are JSON
arrays of `session.event` frames in ascending sequence order. With no cursor the
latest events are returned. The limit defaults to `history_limit`; an explicit
limit must be 1–5000. Empty pages return `[]`; unknown sessions return 404.
The existing `(session_id,seq)` primary-key index supports paging.

`GET /api/search?q=` is authenticated and returns up to 100 matches as
`[{session_id,project_id,title,snippet,seq}]`. SQLite FTS5 indexes titles, user
message text, assistant text blocks, and Copilot plain-text output, including
existing stored history. Queries are literal phrases (case-insensitive FTS token
matching), not FTS expressions; blank queries return `[]`. Queries over 1000 bytes
return 400. Title matches have `seq:0`; message matches carry the original seq.
Multiple matching messages in one session produce multiple results. Tool inputs,
thinking blocks and stderr are excluded. Renames, deletes, and event pruning
update the index transactionally through SQLite triggers.

`hub prune --config config/hub.toml --older-than 90d` deletes events older than
90 days only from archived sessions, preserving session metadata and newer events.
Positive whole-day ages (`90d`) and Go durations (`2160h`) are accepted; the default
is `90d`. Event age is measured from hub receipt, not archival time. Existing events
without timestamps start their retention clock when the migration runs. Pruning
also removes matching search documents; it does not change process status.

### Projects
A project = one job: `{id, name, color, node_id, default_agent, default_cwd,
default_permission_mode, default_model,
links:[{label,url}] (Jira board, Slack workspace…), notes_md}`. Sessions and
terminals belong to a project. `default_permission_mode` and `default_model`
are non-null strings (default `""`), included in project POST/PATCH and `GET state`.
New sessions inherit these defaults when their respective request values are empty.

UI login sessions persist in SQLite as SHA-256 token hashes with a 30-day sliding
expiry. Authenticated HTTP requests refresh both the expiry and cookie; logout
revokes the token across hub restarts.

### Memory
- Hub-side per-project notes (markdown, editable in UI) → injected into new
  claude sessions via `--append-system-prompt` (toggle per session).
- "Agent memory" tab: browse/edit the laptop's own CLAUDE.md and
  `<config>/projects/*/memory/*.md` through `fs.*` RPCs.

### Node Jira and filesystem RPCs

Optional node configuration (credentials stay on the laptop):

```toml
[jira]
base_url = "https://acme.atlassian.net"
email = "me@acme.com"
token_file = "~/.config/switchboard/jira-token"
default_jql = "assignee = currentUser() AND statusCategory != Done ORDER BY updated DESC"
```

As an alternative to `email` + `token_file`, set
`netrc_file = "~/.config/jira/netrc"` in `[jira]` and omit `token_file`.
`email` may be omitted; the netrc login is used. The node chooses
`machine <base_url hostname> login <email> password <token>`
(case-insensitive hostname, excluding the port), falling back to a `default`
entry only when no matching machine exists. Netrc supports whitespace/newlines
and `#` comments. A matching but incomplete machine is rejected; credentials are
never included in errors or logs. The two credential file settings are mutually
exclusive. Credential files must be regular files with mode exactly `0600`;
startup and each RPC refuse otherwise. Credentials are reread for every RPC.
Configured nodes advertise `hello.features:["jira"]` alongside
`hello.agents`. Requests have a 15-second timeout and refuse redirects.

RPCs via `POST /api/nodes/:id/rpc {method,params}`:

- `jira.search {jql?,max?,fields_preset?:"board"}` returns `{issues:[{key,summary,status,status_category,
  priority,type,updated,url,assignee,created,labels,parent_key,sprint}]}`. `max` defaults to 50, capped at 100;
  JQL defaults to node config, then the query above. Uses REST v3 `search/jql`,
  falling back to `search` only on 404/410. Returns one bounded page.
- `jira.issue {key}` returns those issue fields plus plain-text `description`,
  markdown `description_md` and `comments:[{id,author,created,updated,body,body_md}]`,
  newest ten first. Plain-text fields remain compatible; markdown preserves ADF
  headings, nested lists, marks, code, quotes/panels, GFM tables, cards, mentions,
  emoji, media metadata, status and dates. Also returns `reporter,created,due`,
  `labels[],components[],fix_versions[]`, `parent {key,summary,type,status,status_category}`,
  `subtasks[{key,summary,type,status,status_category,priority,assignee}]`,
  `links[{type,direction,label,key,summary,type_name,status,status_category}]`,
  and `attachments[{filename,size,created,author,mime}]` (metadata only).
  `sprint` selects the active/latest sprint and `story_points` is numeric or null;
  custom field IDs are discovered once per node process via `/rest/api/3/field`
  using Sprint / Story point estimate / Story Points names. Avatar images and
  attachment download URLs are never forwarded to the browser.
- `jira.history {key,start_at?,max?}` returns `{total,entries:[{id,author,created,
  items:[{field,field_type,from,to,to_md?}]}]}` newest first. `start_at` is the
  offset from the newest end (default 0); `max` defaults to 100, capped at 500.
  The node reads Jira's oldest-first changelog in bounded windows, honoring
  upstream page caps. Display strings fall back to IDs. Description/ADF changes
  use `(text changed)` with an optional new-text Markdown preview of 2,000 characters.
- `jira.worklog {key}` returns `{entries:[{author,started,time_spent,comment}]}`
  with plain-text comments; reads at most 500 work logs or returns an error.
- `jira.comment {key,body}` accepts markdown-ish paragraphs, bullet lists,
  inline code, fenced code with language, bold and links, converts them to ADF,
  and returns `{id,author,created,updated,body,body_md}`.
- `jira.transitions {key}` returns `{transitions:[{id,name,to:{name}}]}`.
- `jira.transition {key,id}` applies the transition; success has no result body.

`fs.list`, `fs.read`, and `fs.write` deny secret basenames (case insensitive):
`.credentials.json`, `.claude.json*`, `*.pem`, `*.key`, `id_*`, `.env*`, `*token*`,
`*secret*`, `*.cnf`, and paths through `.ssh`, `.gnupg`, `.aws`, or `.config/gh`.
The configured Jira token or netrc file is always denied, including aliases.
Both requested and symlink-resolved paths are checked; listings hide denied entries and aliases to them. This is in
addition to allowed-root containment and applies to profile config directories too.

## UI (codegen look)

- Left rail: projects (colored dot, node online/offline). Under each project a
  vertical tab list of its chats + terminals (like vertical browser tabs),
  `+` new chat / new terminal, close, rename, drag-reorder later.
- Top: thin tab strip of the currently open tabs across projects (browser feel),
  Ctrl+K command palette (switch tab, new chat in project X), Ctrl+Tab cycling.
- Chat view: codegen agent-trace styling — user bubbles, assistant markdown,
  collapsible tool-call cards (Bash/Edit/Read/… with diff view for Edit/Write),
  status footer (model, cost, tokens from `result` events), input box with
  interrupt button, agent/model/permission selector on new chat.
- Terminal view: xterm.js + fit addon.
- Project page: links (Jira/Slack open in new browser tabs — they block iframes),
  notes editor, node info (agents, MCP servers).

## Phases

1. **Core** (this build): hub + node + protocol, claude sessions end-to-end,
   terminals, persistence/replay, auth, SPA with left tabs + chat + terminal.
2. Memory (notes injection, agent-memory browser), MCP list, copilot runner,
   command palette.
3. Packaging: cross-compiled node builds (linux/amd64, darwin/arm64), systemd
   --user unit + launchd plist, hub LXC deploy on pve.
4. Later: UI panels for node Jira RPCs and Slack (credentials stay on the
   laptop), notifications when a session finishes / waits for input.

## Delegation

Work is done by `codex exec` and `claude-team -p` one task at a time each, from
the briefs in `briefs/`. Claude plans, reviews and verifies live.

## Brief 18 backend — implemented

`term.open` accepts optional `agent` (profile name), `resume_session_id` (hub
session ID), and `cmd` as an argv array. Nodes advertise each profile's `bin` in
`hello.agents` and `agents.list`. An agent-only terminal starts a login shell
with that profile's environment. Commands execute directly, and argv[0] must
exactly match a configured profile's binary (and the selected profile, if given).
String shell commands are no longer accepted.

For a TUI handoff, the hub uses the session's stored node, project, cwd, agent,
and CLI session ID, ignoring browser overrides. It sends
`cmd:[<agent bin>,"--resume",<cli_session_id>]`, titles the terminal
`TUI · <session title>`, and rejects sessions without a CLI ID or already in TUI.
The session becomes `tui` before `session.stop`; the node waits for the streaming
process to exit before acknowledging the stop, then the hub opens the terminal.
Chat input/start is rejected during TUI ownership. Terminal exit changes the
session to `sleeping`, and the next chat input resumes the stored CLI ID.
Terminal profiles and session ownership persist in SQLite and restore on
reconnect. The stop acknowledgement carries a sequence high-water mark so late
stream events cannot overwrite TUI/sleeping status. Failed handoffs release
ownership and mark the terminal exited.

`POST /api/sessions`, `session.start`, and `session.input` accept optional
`images:[{media_type,data_b64}]`: at most five, each nonempty and at most 5 MiB
decoded, with PNG/JPEG/GIF/WebP media types and valid base64. The hub validates
before forwarding; Claude receives base64 image content blocks before the text
block on both initial and resumed turns. Copilot rejects image attachments.
HTTP/WS and CLI scanner limits accommodate all five maximum-size images.

Before persisting or broadcasting echoed user events, the hub replaces image
sources with `{type:"stored",id:<sha256>}`. Bytes are written atomically to
`data_dir/images/<sha256>` and media types persist in SQLite. Authenticated
`GET /api/images/<sha256>` serves the bytes with their media type; malformed or
unknown hashes return 404. History contains stored references and no image base64.

Validation: fake binary tests cover stream-json stdin and terminal argv/profile
environment; backend tests cover validation, POST/input/resume forwarding,
sanitized history/fanout, authenticated image access, TUI stop/open ordering,
late events, and reconnect ownership. `go vet ./...` and focused tests pass.
Full `go test ./...` is blocked in this workspace sandbox by denied TCP/Unix
socket creation in existing integration tests; rerun in a socket-enabled environment.

## v2 — knowledge, workstreams, cross-tab context, OIDC (user request 2026-10-22)

User: "too rudimentary". Wants (1) chats classified by project → workstream
(e.g. Acme: Sample Tracker, Shipment Tracker, Construction Portal…) → Jira
ticket when known; (2) ALL past CLI chats imported and analysed, results saved
locally per chat; start with Acme (claude-team profile, this laptop);
(3) tabs share information ("you have seen this", "X is working on Y");
(4) right-click actions incl. delete / delete all; (5) a terminal always ready
in a VS Code-style split / bottom panel; (6) prettier; (7) Authentik login (OIDC).

### Hierarchy
`project → workstream → ticket (optional) → chats/terminals`. Chats with no
workstream are "Unsorted". A chat may reference several tickets; its *primary*
ticket is `ticket_keys[0]`.

Tables (new migration):
- `workstreams {id, project_id, name, slug UNIQUE(project_id,slug), color,
  description, match_paths JSON [] (path prefixes/globs relative or absolute),
  keywords JSON [], digest_md, digest_updated_at, sort}`
- sessions add: `workstream_id ''`, `ticket_keys JSON []`, `source 'live'|'imported'`,
  `import_path ''`, `import_lines 0` (lines consumed, for incremental re-import),
  `classification_locked 0` (1 after a manual move — analysis never overrides),
  `summary ''` (one line, from analysis), `last_note_seen 0`.
- `session_analysis {session_id PK, status pending|running|done|error, model,
  analyzed_seq, result JSON, error, updated_at}`.
  `result = {title, summary_md, one_line, workstream, tickets[], outcome:
  "done"|"in_progress"|"blocked"|"abandoned"|"question", decisions[], files[],
  learnings[], open_questions[], tags[]}`.
- `tickets {project_id, key, summary, status, workstream_id, digest_md,
  digest_updated_at, updated_at, PK(project_id,key)}` (filled from analyses and
  Jira `jira.issue` lookups when the node has Jira).
- `board_notes {id INTEGER PK, project_id, workstream_id, ticket_key,
  author_session_id (''=user), target_session_id ('' = everyone in scope),
  body_md, created_at}`.
- `deleted_cli_sessions {project_id, cli_session_id}` tombstones so re-import
  does not resurrect deleted chats.
- projects add `import_roots JSON []` (default `[default_cwd]`), `auto_analyze 1`,
  `analysis_model 'sonnet'`.

### Import (node RPCs, hub jobs)
- `history.list {agent}` → `{transcripts:[{cli_session_id, path, cwd, git_branch,
  first_ts, last_ts, lines, bytes, title, first_prompt}]}` scanning
  `<profile config>/projects/*/*.jsonl` (top level only). `title` = last
  `ai-title` entry if any. Excludes transcripts whose cwd is inside the node's
  analysis scratch dir.
- `history.read {agent, path, from_line, max_bytes≈4MiB}` → `{events, next_line,
  eof}`. Converts transcript lines to stream-json-shaped events: keeps
  `type:user|assistant` lines that carry `message` (drops isMeta, sidechain,
  attachments, snapshots, api-request*, mode, etc.), plus a synthetic
  `{type:"system",subtype:"imported",cwd,git_branch,timestamp}` first event.
  Each event keeps `timestamp`. tool_result text > 16 KiB is truncated with a
  marker. Path must be inside a profile config dir (same containment rules).
- `POST /api/projects/:id/import {agent?}` starts a job: list → keep transcripts
  whose cwd is under one of `import_roots` (after `~` expansion) → create or
  incrementally extend sessions (`source:"imported"`, `status:"sleeping"`,
  `cli_session_id` = transcript id so chat input resumes it with `--resume` in
  its original cwd, title from `ai-title`/first prompt). Sessions the hub itself
  started (same cli_session_id) are skipped. Tombstoned ids skipped.
  Initial workstream from cwd: the first path segment under the import root
  (`sample-tracker-svc` → "Sample Tracker"; strip `-svc|-service|-ui|-api|-e2e`,
  `.worktrees/x` → use match_paths/keywords, else Unsorted). Jira keys matching
  `[A-Z][A-Z0-9]+-\d+` in user text become ticket candidates.
  Then queues analysis for every imported/changed session.
- Jobs: `GET /api/jobs`, and on the `sessions` ws stream
  `{type:"job.updated",job:{id,kind:"import"|"analyze"|"digest",project_id,
  status:"running"|"done"|"error",done,total,message,error}}`.

### Analysis
- Node RPC `analyze {agent, model, system, input, json_schema}` runs
  `claude -p --no-session-persistence --tools "" --strict-mcp-config
  --output-format json --json-schema <schema> --model <m> --system-prompt <system>`
  in `<node data dir>/analysis` with the profile env, input on stdin, 5 min
  timeout, returns `{result:<parsed structured_output or JSON from text>, cost_usd}`.
  (Uses the LAPTOP's account — Acme analysis bills claude-team.)
- Hub builds a condensed transcript (user text, assistant text, tool name +
  key arg such as file_path/command first line, errors; ~60k chars max, keep
  head+tail) and the project's workstream list + known tickets, so the model
  picks an existing workstream or proposes a new name.
- Queue: max 2 concurrent analyses per node. Auto-analysis (project
  `auto_analyze`): a live session that went idle/sleeping/exited with ≥10 new
  events since `analyzed_seq`, after 2 min quiet.
- Apply: set title (only if the user never renamed it — track `title_locked`),
  summary, workstream (create if new, unless classification_locked), tickets.
- Digests: after analyses touching a workstream/ticket settle (debounce 1 min,
  or `POST /api/projects/:id/digest`), regenerate `digest_md` for that
  workstream and its tickets from their sessions' analysis results (what it is,
  current state, decisions, gotchas/learnings, open questions, recent chats).
- Saved locally as files too, mirroring the DB:
  `<data_dir>/knowledge/<project-slug>/<workstream-slug>/README.md` (digest),
  `.../tickets/<KEY>.md`, `.../chats/<YYYY-MM-DD>-<title-slug>-<id8>.md`
  (analysis + metadata), and `<project-slug>/unsorted/chats/...`.

### Cross-tab context ("tabs transmit information")
- New chats take optional `workstream_id`, `ticket_keys` (UI preselects from the
  rail position; else hub infers from cwd and Jira keys in the prompt).
- `--append-system-prompt` = project notes + workstream digest (≤6 KB) + primary
  ticket digest (≤3 KB) + "Other chats in this workstream" (≤8 lines: title,
  status live/idle, one_line) + short instructions about the switchboard tools.
- The switchboard MCP server is now added to EVERY Claude session (permission
  prompt tool only for default mode). New tools, served by the node and answered
  by the hub via node→hub request `hub.call {id, session_id, method, params}` →
  `reply`. The hub only answers for sessions owned by that node and scopes every
  call to the session's project:
  - `related_chats {scope:"ticket"|"workstream"|"project"}` → live+recent chats
    with id, title, status, tickets, one_line, updated_at.
  - `read_chat {chat_id, mode:"summary"|"recent", n≤20}`.
  - `search_chats {q}` (FTS, project-scoped).
  - `share_note {text, ticket?, to_chat_id?}` → board note.
  - `workstream_digest {}` / `ticket_digest {key}`.
- Board notes from OTHER sessions in the same workstream/ticket (or targeted at
  this session) newer than `last_note_seen` are prepended to the next
  `session.input` as `<switchboard-context>…</switchboard-context>` and recorded
  as event `{type:"switchboard_context",notes:[{id,author_title,body_md}]}` so the
  UI shows "2 notes from other tabs included". Board notes are pushed live on the
  sessions stream as `{type:"board.note",note}`.
- UI "Send to tab…" (on a message or selection) creates a targeted note.

### Delete & bulk
- `DELETE /api/sessions/:id` (stops it if running, deletes events/images refs,
  tombstones imported cli ids), `DELETE /api/terminals/:id` (closes first).
- `POST /api/sessions/bulk {ids, action:"delete"|"archive"|"unarchive"|"move"|
  "analyze", workstream_id?, ticket_keys?}` → `{ok:n, failed:[{id,error}]}`.
- `PATCH /api/sessions/:id` also accepts `workstream_id`, `ticket_keys` (sets
  classification_locked) and title (sets title_locked).
- Deletions push `{type:"session.deleted",id}` / `{type:"terminal.deleted",id}`.

### Knowledge REST
`GET/POST /api/projects/:id/workstreams`, `PATCH/DELETE /api/workstreams/:id`
(delete moves its chats to Unsorted), `GET /api/projects/:id/knowledge` →
`{workstreams:[…+digest_md, session_count, live_count], tickets:[…+session_ids],
unsorted_count}`, `GET /api/sessions/:id/analysis`, `POST /api/sessions/:id/analyze`,
`GET/POST /api/projects/:id/board?workstream_id=&ticket=`, `DELETE /api/board/:id`.
`GET /api/state` sessions gain `workstream_id, ticket_keys, source, summary,
analysis_status`; state gains `workstreams[]`.

### Auth (Authentik via OIDC)
```toml
[auth]
password_login = true            # keep as break-glass; false hides it
[auth.oidc]
issuer = "https://auth.example.com/application/o/switchboard/"
client_id = "switchboard"
client_secret_file = "/etc/switchboard/oidc-secret"   # 0600
redirect_url = "https://switchboard.example.com/api/auth/oidc/callback"
scopes = ["openid","profile","email","groups"]
allowed_groups = ["switchboard-users"]   # any match; empty = any authenticated user
allowed_emails = []
label = "Sign in with Authentik"
```
Authorization code + PKCE + state + nonce (coreos/go-oidc v3, x/oauth2).
`GET /api/auth/config` (public) → `{password:bool, oidc:{label}|null}`;
`GET /api/auth/oidc/login?next=` → 302; callback verifies, checks
groups/emails, creates the same persistent UI session (now storing subject,
name, email), redirects to `next` (same-origin paths only). `GET /api/me`.
Logout also returns `end_session_url` when the provider has one. Optional
`[auth.forward] header="X-authentik-username", trusted_proxies=["192.168.10.100/32"]`
for an Authentik proxy outpost in front of the hub. Node tokens unchanged.

### UI v2
See briefs/21. Rail tree project → workstream → ticket → chats; right-click
menus everywhere; multi-select; VS Code-like editor split (2 panes) + bottom
terminal panel (Ctrl+`) always available per project; right "Context" panel in
chats; workstream page with digest/tickets/chats/board; import & analysis
progress; OIDC button; visual refresh.

### Brief 25 memory and roles backend — implemented

Migration `011_memory_roles.sql` adds `memories`, title/body FTS5 indexing,
`roles`, session `role_id` (default `""`) and `memory_off` (default false), and
persisted generation counters. Memory rows expose `id, project_id,
workstream_id, session_id, scope, kind, title, body_md, source,
source_session_ids, source_path, pinned, enabled, confidence, created_at,
updated_at, hash, user_edited, updated_upstream`. Scopes are project,
workstream and chat; kinds are preference, rule, fact, gotcha, procedure,
reference, person and environment. Sources are generated, cli, tool and user.
Roles expose `id, project_id, name, description, instructions_md,
workstream_ids, is_project_default, source, enabled, created_at, updated_at`;
role sources are generated and user. JSON arrays and booleans are native JSON.
Session rows in state and metadata streams include `role_id` and `memory_off`.

Authenticated REST contracts:

- `GET /api/projects/:id/memory?scope=&workstream_id=&session_id=&q=` returns
  memory rows as an array; filters combine, `q` is a literal FTS phrase (up to
  1,000 bytes). `POST` creates a user memory; defaults are scope project, kind
  fact, enabled true, pinned false, confidence 1. Editable fields are scope,
  workstream_id, session_id, kind, title, body_md, source_session_ids, pinned,
  enabled and confidence. `PATCH/DELETE /api/memory/:id` updates/deletes a row.
  Scope/ownership are validated: project uses no child IDs, workstream requires
  its workstream_id only, chat requires its session_id only. Titles are 1–240
  bytes, bodies 1–1,048,576 bytes, confidence 0–1.
- `GET/POST /api/projects/:id/roles` lists/creates roles;
  `PATCH/DELETE /api/roles/:id` edits/deletes them. Editable fields are name,
  description, instructions_md, workstream_ids, is_project_default and enabled.
  Defaults are enabled true, no defaults selected, source user. Names are
  1–120 bytes, descriptions at most 4,000, instructions 1–16,384. Assigning an
  enabled default replaces that scope's previous default. Generated roles
  preserve user roles and their default assignments. Deleting a role clears
  explicit session selections. Session POST/PATCH accepts role_id and memory_off.
- `POST /api/projects/:id/memory/import-cli {agent?}` and
  `POST /api/projects/:id/memory/generate` return a job (202). Jobs use the
  existing jobs endpoint/stream, with kinds `memory_import` and `memory`.
  Each kind coalesces concurrent requests per project.
- `GET /api/sessions/:id/injected` returns
  `{role_id,memory_ids,bytes,text,system_append}`. Text/bytes describe the new
  memory-and-role block; system_append is the complete bounded prompt that the
  next start/resume would use at preview time. There are no preview side effects.
- Mutations publish `{type:"memory.updated",project_id}` or
  `{type:"roles.updated",project_id}` on the `sessions` stream; consumers refetch
  the relevant list. Creates/patches return the row, deletes `{ok:true}`.

Node RPC `memory.list {agent, roots?}` returns an array of
`{path,cwd,content,mtime}`. Omitted roots use node allowed_roots. It reads the
profile's `projects/*/memory/*.md` (excluding MEMORY.md indexes), and CLAUDE.md
at roots and immediate repository children. Known repository/transcript cwd
values disambiguate Claude's lossy directory encoding; resolvable decoded
prefixes provide a fallback. Requested and resolved paths must pass existing
containment and secret-path checks. Files cap at 1 MiB and listings at 16 MiB.
Imports parse name/description/type frontmatter (user→preference,
feedback→rule, project→fact, reference→reference), match repository paths to
workstreams, and upsert by project/source_path. User edits survive reimport;
private upstream hashes distinguish actual upstream changes, exposed through
updated_upstream. Full history import also imports these CLI memories.

Every successful chat analysis deterministically creates deduplicated chat
memories from learnings (fact) and gotchas. Generation also backfills these for
older retained analyses. Generation makes one structured node analyze call for
project scope and one per workstream, sharing the existing two-calls-per-node
limit and shutdown handling. Inputs include analyses, CLI/existing memories,
roles and workstreams. The embedded memory prompt/schema require durable,
grounded memories and concise operating roles, source links, confidence and
reuse of existing IDs. Generated updates respect user edits, disabled rows and
ownership. Secret patterns redact credential assignments, known token formats,
private keys and credential-bearing URLs/DSNs before storage (including role
text) and before sending generation evidence. No credential values enter mirrors.

A 15-second scheduler coalesces automatic generation after import analyses
settle or five new analyses accumulate. Counters survive restarts; pending or
running analyses/imports defer generation. New completions during generation
remain queued, and failed automatic runs back off for at least a minute.

Every process start/resume (including imported/sleeping chats) rebuilds context:
enabled explicit role, else enabled workstream default, else project default;
then project, workstream and chat memories. Memory sorting is pinned first,
rule/preference, gotcha, procedure, environment, reference, person, fact, then
recency. The new block caps at 10,000 bytes (role at 4,000), within the overall
16,000-byte append prompt with existing notes/digests/related chats and reserved
tool guidance. memory_off disables the new role/memory block. Legacy project
notes retain their existing injection controls. The node emits a sequenced,
persisted `{type:"switchboard_injected",role_id,memory_ids,bytes}` for each
successful start/resume, using the same snapshot as its append prompt.

MCP `remember {text,scope:"chat"|"workstream"|"project",kind?}` is automatically
allowed with the existing context tools. It stores source tool with the caller
as provenance; kind defaults to fact. Node ownership and project/scope validation
apply to every call. It is available regardless of Claude permission mode.

The manifest-managed Markdown mirror adds project/workstream MEMORY.md grouped
by kind, project ROLES.md and roles/<slug>.md (ID suffix only for collisions).
Renames/deletes remove stale generated files; workstream merges retain memories,
source links, pins and default roles. Deleting a chat deletes its chat memories.
No frontend changes are part of this brief.

### Brief 19 backend implementation details

- Migration `007_knowledge.sql` adds the knowledge hierarchy, analysis state,
  board, tombstones and locks. `hub_started` records when an imported chat is
  resumed by the hub; subsequent imports skip that chat to avoid duplicating
  the hub's own streamed events. Provenance remains `source:"imported"`.
- Import jobs are serialized per project. `history.list` accepts optional
  `roots` and returns expanded absolute `roots` alongside `transcripts`, so
  `~` is interpreted on the laptop. File cursors count physical JSONL lines,
  including filtered metadata; each page and its cursor commit together.
  A transcript that shrinks causes a job error rather than guessing a cursor.
  Imported creation dates use the first transcript timestamp. Image/document
  attachment blocks are omitted; tool-result text is bounded to 16 KiB.
- Jobs are in-memory snapshots, returned as an array by `GET /api/jobs` and
  pushed on `sessions`. Analysis state/results and import cursors persist in
  SQLite. Interrupted running analyses become pending at startup. Analysis and
  digest subprocesses share the two-per-node limit; node subprocess timeout is
  five minutes and hub analyze RPC timeout is six minutes. A 15-second scheduler
  checks the two-minute quiet period and ten-new-event threshold. Imports always
  queue changed chats; appends during analysis schedule a follow-up analysis.
- Node `data_dir` is optional, defaulting to `~/.local/share/switchboard`;
  analysis runs in its `analysis/` directory. Analysis and digest prompts and
  the analysis JSON schema are embedded files under `internal/hub`.
- Prompt composition is rebuilt on process start/resume, capped at 16,000 bytes:
  project notes/custom append up to 3,000, workstream digest 6,000, primary ticket
  digest 3,000, at most eight short related-chat lines, and tool guidance.
  MCP is configured for all Claude permission modes; `approve` is selected as
  the permission prompt tool only for empty/default mode. Knowledge calls are
  answered asynchronously and are scoped to the caller's project.
- Board notes accept 1–16,384 bytes and are injected in batches of about 24 KB.
  Project-wide, workstream, ticket and targeted notes are supported; authors do
  not receive their own notes. Inputs are serialized per chat, failed delivery
  restores the note cursor, and the node sequences `switchboard_context` before
  the echoed user event. The event's `notes` entries contain
  `{id,author_title,body_md}`. `read_chat` defaults to summary; recent reads cap
  at 20 events. Related-chat and scoped search results cap at 100.
- Knowledge/workstream/board list endpoints return arrays (knowledge returns
  the documented aggregate object). Bulk requests cap at 1,000 IDs and report
  individual failures. Manual title/classification locks are checked after the
  analysis RPC completes. Workstream names are limited to 120 bytes and Unsorted
  is reserved. Deletes stop/close online processes first; session deletion also
  removes image bytes only when no remaining stored event references the hash.
- Markdown mirrors use atomic replacement and a per-project-ID manifest of
  generated paths. Renames, moves and deletes remove stale files without
  removing other files in the knowledge directory. Ticket filenames retain
  uppercase Jira keys. Colliding project slugs gain an ID suffix. Project deletion
  removes its generated mirror as well.

### Brief 22 backend refinements — implemented

- Jira enrichment derives ticket workstreams from `" | "` summary prefixes,
  matching existing names/slugs without case or spacing differences and creating
  new names of up to four words. Unlocked Unsorted chats inherit their primary
  ticket's workstream, otherwise the unique leading ticket vote. Ties remain
  Unsorted. `POST /api/projects/:id/reclassify` reapplies stored analysis and Jira
  evidence without a model call; manual classification and title locks survive.
- `history.list` additionally returns `repos`, the visible immediate directories
  under the expanded import roots, using allowed-root and secret-path checks.
  Import persists repository-derived workstream candidates even for repositories
  without chats. Analysis receives the full existing workstream and candidate
  lists. Selecting a candidate creates its workstream with matching repository
  paths; NewStore, Aptos, Endless Aisle and Labor Optimization service families
  share product candidates.
- Analysis JSON adds nullable `primary_ticket`; tickets are deduplicated and
  ordered by relevance with the primary first, capped at eight. Existing stored
  results remain usable by reclassification.
- Migration `009_knowledge_refine.sql` adds project `digest_model` (default
  `sonnet`, also accepts `haiku`), persisted workstream/ticket digest input hashes,
  and repository candidates. `analysis_model` still defaults to `sonnet`.
- Digests use two workers and the shared two-calls-per-node analysis semaphore.
  Only workstreams and tickets primary for a chat or referenced by at least two
  chats use the model; incidental tickets use deterministic Jira summary/status
  and dated chat summaries. Unchanged input/model/prompt hashes skip regeneration.
  Markdown mirrors always provide deterministic nonempty content until a digest
  exists. Empty model responses fail without replacing a digest or caching the
  failed response.
- `GET /api/jobs` returns at most 50 jobs, newest first. Concurrent session
  analyses coalesce into one project analyze job with cumulative `done/total`;
  completion includes failures and exposes an error after all queued chats finish.
- Validation covers repository discovery without chat history and containment,
  full candidate prompts and application, Jira enrichment and primary inheritance,
  reclassification/locks, ticket ordering/caps, independent model defaults,
  digest concurrency/eligibility/cache/fallbacks, and job ordering/progress.
  `go vet ./...` and `go test ./...` pass in this workspace (using a writable
  temporary Go build cache).

### Brief 23 v2 polish — implemented

- Imported sessions use transcript `first_ts`/`last_ts`; each incremental page
  commits its recency with its events and cursor. Migration
  `010_v2_polish.sql` backfills retained transcript timestamps, normalizing UTC
  and ignoring invalid dates. Resumed imports keep their live activity recency;
  analysis timestamps remain independent.
- Workstreams have editable aliases and share normalized name/slug/alias matching
  across repository inference, Jira prefixes and analysis. Stop words are removed;
  subset matches require at least two shared tokens. New workstreams receive a
  deterministic available color from the dark UI's ten-color palette.
- `POST /api/workstreams/:id/merge {into_id}` validates project ownership, moves
  chats/tickets/board notes transactionally, preserves paths/keywords/aliases,
  adds the old name and slug as aliases, invalidates the target digest cache,
  pushes changed session metadata and rewrites the Markdown mirror.
- Startup performs a one-time dedupe of automatic, unedited workstreams, removes
  automatic empty workstreams that never had chats, and fills missing colors.
  New manual creation/edits and prior chat membership are tracked explicitly.
  Legacy rows lack provenance: migration requires repository, analysis or Jira
  evidence before treating them as automatic, and preserves signs of manual edits.
- Claude sessions explicitly allow the six exact switchboard context tool names;
  `approve` remains outside the allowlist. A failed/pending switchboard MCP server
  in `system/init.mcp_servers` produces a persisted stderr-style warning attached
  to init and rendered in the trace, preserving node-owned sequence numbers and
  the original init metadata on live delivery and replay.
- Global Context/terminal/split shortcuts consume capture-phase key events before
  composer/xterm handlers. Process controls require running/idle status. Status
  bar nodes use project names or node IDs with machine details in tooltips.
  Live/Recent hide empty workstream buckets; All keeps them. Rail and workstream
  headers use filled colored initials. Imported recency has an original-date
  tooltip. Workstream menus expose merge and alias editing.
- Browser fixtures now include two historical repositories and structured fake
  analysis. Tests cover imported content/badges/times/Context summaries, disabled
  process controls, chat and bulk deletion, composer/terminal shortcuts, working
  panel shells, split editors, and notes from one chat in another's next input.
  Notes-injection assertions permit the always-present switchboard instructions.
- Validation: `go vet ./...`, `go test ./...` (writable temporary Go cache), web
  TypeScript/Vite build and Vitest (50 tests), and the full Playwright suite
  (20 tests) pass. No commit created.

### Brief 24 Jira UI — implemented

- Node Jira RPCs preserve compatible plain text while adding ADF-derived markdown,
  rich issue relationships and attachment metadata, sprint/points discovery, and
  markdown-ish comment input. Credentials and remote image URLs stay on the node.
- Shared Jira icons, lozenges, initials avatars and issue keys appear throughout
  ticket surfaces. Fetched type metadata is reused in compact knowledge rows.
- Jira has searchable, sortable/grouped list and kanban views, quick JQL filters,
  saved queries, keyboard navigation, chat counts and workstream chips. Board
  moves match transition targets, wait for pending discovery, update optimistically
  and restore the previous card on failure. Unavailable moves show feedback.
- A resizable issue drawer and full ticket page share description, relationships,
  subtasks, attachment metadata, comments, linked chats, digest and details UI.
  Comments support Ctrl+Enter; chat creation preserves ticket/workstream context.
- Validation: `go vet ./...`, `go test ./...`, TypeScript/Vite build, 55 Vitest
  tests and all 23 Playwright tests pass. Jira browser tests cover rich details,
  markdown comments, full-page navigation, successful and rejected board drags.
  Five mock screenshots are saved in the brief's `shots-jira` directory.

### Brief 26 memory and roles UI — implemented

- Project Memory tabs (also available inside workstreams) provide scope, kind,
  source and FTS filters, Markdown editing/preview, pinning, enable/disable,
  deletion, scope moves, CLI import and generation progress. Roles support
  editable instructions, project defaults and workstream default chips.
- New chats select roles with workstream/project fallback and an Include memory
  toggle. Chat headers can change these settings for the next start/resume.
  Context shows the injected role, selected memories by scope and exact prompt
  budgets, global-disable confirmation, and promotion of chat memories.
  Persisted injection events render expandable role/memory chips.
- Node analysis errors expose Claude's JSON result or trailing stderr. Migration
  `012_usage_pauses.sql` adds persisted node/profile cooldowns and paused analysis
  state with `retry_at`. Memory generation, chat analysis and digests share reset
  parsing, paused job updates and automatic resumption without calls during the
  cooldown; other profiles retain access to node concurrency slots.
- CLI memory resolution handles slash/dot encoding against repository directories
  and transcript cwd evidence. Reimport repairs legacy project-scoped rows while
  preserving user edits. Mock mode includes scoped Acme memories, four roles,
  injection snapshots and paused generation.
- Validation: Go vet and full Go tests, TypeScript/Vite build, 59 Vitest tests and
  all 25 Playwright tests pass. Browser coverage creates/edits/disables memory,
  assigns a role through New chat, checks Context and verifies both role and
  memory text in the fake CLI's actual `--append-system-prompt` arguments.
  Five screenshots are saved in the brief's `shots-memory` directory. No commit.

### Brief 27 memory budgets and polish — implemented

- Memory injection reserves 20% for the role (at most 2 KB), 35% for project,
  25% for workstream and 20% for chat; unused bytes flow to later scopes.
  Individual entries cap at 900 bytes with UTF-8-safe line/sentence excerpts
  and a full-text retrieval reference. Scope ranking uses pins, kind, mentions
  of the chat's tickets/workstream/repository, then recency.
- Auto-allowed MCP `read_memory {id}` and `search_memory {q,scope?}` use the
  caller's project and enforce node ownership. Search uses literal FTS phrases.
  Injection previews add `scopes:[{scope,name,included,omitted,omitted_ids}]`;
  Context shows included/total counts and greyed budget omissions.
- Migration `013_memory_budget.sql` adds `cli_name`. CLI imports use description,
  name, then first heading/line for titles, and `CLAUDE.md · <repo>` for repository
  instructions. Reimports refresh unedited rows. Chat memory titles use at most
  eight words; repeated title prefixes are suppressed in memory displays.
- Memory pages show the latest job per kind, with finished jobs disappearing
  after one minute. Jobs expose creation and completion timestamps.
- Stored node repository inventories seed sibling repository paths when creating
  workstreams, after inventory refreshes and on startup. Backfill only adds paths;
  memory-only imports refresh the inventory before matching CLI memories.
- The generation prompt explicitly promotes broadly applicable preferences from
  repository CLI memories to project scope while retaining their originals.

### Brief 30 project logos — implemented
- Migration `018_project_logo.sql` adds `projects.logo` (sha256 or `''`); it is
  included in `GET /api/state` and project responses but ignored by project
  POST/PATCH, so renames and settings saves never clear it.
- `POST /api/projects/:id/logo` takes raw PNG/JPEG/GIF/WebP bytes (≤2 MiB; the
  sniffed content must be an allowed raster type, SVG is refused), stores them in
  the shared image store and returns the project; `DELETE` clears the pointer.
  Logos are served by `/api/images/<sha>` and image GC keeps hashes still used
  as a logo.

### Brief 36 performance and security — implemented

- Production excludes mock fixtures; explicit fixture builds retain mock mode.
  React runtime splitting, lazy embedded Memory, per-chat cache subscriptions and
  offscreen transcript containment preserve the existing editors and navigation.
- Static gzip/ETag caching and websocket compression reduce transport costs.
  Replay allocation drops 33%; static request allocation drops 40% in local
  benchmarks. Idle RSS did not improve; detailed measurements and tradeoffs are
  recorded in `briefs/36-perf-security.md`.
- Private storage permission repair, response policies, Fetch Metadata checks,
  login throttling/rotation and authenticated logout supplement existing auth,
  trusted proxy and filesystem protections. Nodes isolate bounded heavy/UI RPC
  queues, bound captured output and filesystem transfers, and reap timed-out
  subprocess groups. Hub cache/job/pending/input-lock storage has eviction/limits.
- Go tests/vet, race checks, production build, 95 web tests (one skipped) and all
  36 e2e tests pass. Dependency scans found no reachable Go vulnerabilities;
  npm reports ten web advisories without available fixes and none for e2e.

### Brief 39 tickets — implemented

- Migration 045: `work_tickets`, `work_ticket_inputs` (audio, image, text; blob id, media
  type, duration, transcript and its status) and `work_ticket_counters` (per-project key
  prefix and next number). The older `tickets` table (Jira knowledge) is untouched.
- REST under `/api/projects/:id/tickets`: list, create (multipart: `audio`, `audio_duration`,
  `images`, `context`), get (with inputs), patch (fields, `column`, `position`), delete,
  `inputs` add/patch/delete, `reprocess`, `start-chat`. Changes broadcast
  `work_ticket.updated` / `work_ticket.deleted`; `GET /api/state` carries `work_tickets`.
- Processing is a hub job (`kind: ticket`): transcribe (`[transcribe]` `url` then `cmd`),
  then one `analyze` RPC with `prompts/ticket.md` and `ticket_schema.json`, through
  `analyzeCall` so usage pauses and the background reserve apply. The `analyze` RPC takes
  optional `images`; the node writes them under its analysis directory and lets the agent
  Read them (`--tools Read`), removing them after. Without images the call is unchanged.
  Unprocessed tickets are picked up again by the 15 s tick (hub restart, node offline).
- Start chat opens a chat whose first message is the ticket Markdown with the screenshots
  attached, links it to the ticket and moves the ticket to In progress.

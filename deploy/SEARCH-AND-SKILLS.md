# Search, Scout and skills: how the powers fit together

What gives a chat its "powers" (search, a real browser, shared skills and tools), what each
piece needs, and how our own setup differs from a plain install. Reference files are under
`deploy/` and `skills/`.

## The pieces

| Power | Tool names | Backed by | Where it runs |
|---|---|---|---|
| Web search | `web_search` | SearXNG on 127.0.0.1:8888 | hub |
| Read a page | `web_fetch` | Scout browser, plain fetch if Scout is down | hub asks Scout |
| Marketplaces | `market_search`, `market_item` | Scout browser | hub asks Scout |
| Hands on the browser | `scout` (Toolbox) | Scout over DevTools | any node |
| Skills and agents | Claude Code skills | `skills/`, `agents/` synced to nodes | every powered node |
| Toolbox | `list_tools`, `get_tool`, `save_tool` | `tools/` imported by the hub | hub DB |

Turn it all on per project: Settings, project, **Powers**. The hub sends the flag with every
`session.start`, so any node (even one with no powered profile) gives that project's chats the
extras. Other projects stay plain.

## Search: SearXNG

`web_search` never calls a hosted search API. It goes to the hub's own SearXNG.

- Install as root in the hub LXC: `deploy/hub/searxng/install.sh` (pinned deps in `lock.txt`,
  unit in `searxng.service`, engines in `settings.yml`).
- Binds to 127.0.0.1:8888 only. Override with `[search] url` in `hub.toml`.
- `web_search` and `web_fetch` are allowed without a permission prompt. `web_fetch` refuses
  LAN, loopback and metadata addresses.
- Search can get rate limited. Retry later or use `web_fetch` on the source page.

## Scout: one shared, real browser

Plain HTTP fetches fail on many sites (Cloudflare, logins, Google Flights, Facebook). Scout is
one persistent Google Chrome that every chat shares, so it behaves like one person browsing.

### Why it is a real Chrome

Headless Chromium without WebGL failed bot checks. Scout is now **Google Chrome in a real
window** on a virtual display:

- `scout-xvfb`: Xvfb `:99`, 1920x1080, no network listening.
- `scout-wm`: openbox, so Chrome has a real window.
- `scout-browser`: Chrome with `--use-gl=angle --use-angle=gl --ignore-gpu-blocklist`
  (WebGL through Mesa llvmpipe, no GPU needed), persistent profile `/var/lib/scout/profile`,
  `--remote-debugging-port=9222` on 127.0.0.1, locale and time zone set to match the user,
  `MemoryMax=3000M`.
- `scout-vnc`: x11vnc on 127.0.0.1:5999, so the user can watch and take over.
- Result: bot.sannysoft.com passes every check.

### Where it runs: the node, not the hub

The hub LXC has 2 CPUs and 4 GB RAM, which is too little for Chrome. So on our setup Scout runs
on the **Personal node** and the hub reaches it through an ssh reverse tunnel:

- `scout-tunnel` (on the node): `ssh -R` publishes the node's 9222 and 5999 on the hub's
  127.0.0.1.
- `scout-vnc-proxy` (on the hub): socat from `/run/scout/vnc.sock` to the tunnelled 5999.
- The hub code is unchanged. It still talks to 127.0.0.1:9222 and `/run/scout/vnc.sock`.

Everything binds to 127.0.0.1. Files and steps: `deploy/personal-scout/`
(`README.md` has the switch-back commands).

Single-machine installs can skip the tunnel: run `deploy/hub/scout/install.sh` as root on the
hub itself (Debian Chromium, same ports). Do not run it on a hub that already has the tunnel,
because it takes port 9222.

### How chats use it

- `web_fetch` opens a page in Scout (own tab), one page at a time with 7 to 15 s between loads
  and uneven scrolling. If Scout is down it falls back to a plain fetch.
- `market_search` and `market_item` cover MercadoLibre (Colombia site), Amazon.com and Facebook
  Marketplace. Searches are remembered for 90 days in the hub DB, so a repeat search reports new
  listings, price changes and listings that disappeared.
- Carts, checkout, payment and account pages are refused. So is anything on the LAN.
- A verification page stops the call and pauses that site for 10 minutes. Solve it in `/scout/`
  and it resumes.
- The `scout` Toolbox tool (`tools/scout/`) lets an agent click, type and screenshot in its own
  tab: `scout open <url>`, `look`, `click <n|text>`, `type`, `press`, `scroll`. It works on the
  node directly, or through an ssh tunnel to the hub from other machines.

### Logging in

Open `/scout/` on the hub while logged in to Switchboard (noVNC on the shared screen).

- Log in to marketplaces there once. The profile keeps the session.
- Facebook: `market_search` works logged out, and the default is to keep the profile logged out.
  Logged out, `market_search` often comes back empty and `market_item` rejects Facebook item
  pages. Logging in lets agents read listings with the `scout` tool instead. Every chat shares
  that account, so decide on purpose.
- Never have an agent solve a CAPTCHA. It fills the form, you tick the box and press submit
  yourself.
- Codes by email or SMS come from you. Secrets stay in `~/.config/secrets/*.env`, never in a
  transcript.

### When Scout is down

`systemctl status scout-browser scout-tunnel` on the node. Chrome crashes are restarted
(`Restart=on-failure`). If the node is gone for long, switch back to the hub copy (see
`deploy/personal-scout/README.md`).

## Skills, agents and tools

`skills/<name>/` and `agents/<name>.md` in the repo are the single source of truth.

1. `make dist` zips them into one reproducible `downloads/skills.zip` and lists its sha256 in
   `/dl/manifest.json`. `make check-skills` proves two builds match.
2. Each node checks the manifest every 10 minutes, keeps the verified zip under
   `data_dir/skills/` and writes the files into the Claude config dir of every powered profile
   (`~/.claude` by default), plus `.switchboard-managed.json`.
3. Before each Claude run the files are re-hashed. A changed, missing or extra managed file is
   restored and logged. Skills you installed yourself are left alone (except a same-name clash,
   which is backed up first). `skills/synced/` is never touched.
4. Nodes with a powered profile start this at boot. Others start at the first powered chat, which
   waits up to 20 s for one sync.

Bundled skills include the superpowers set (brainstorming, plans, TDD, debugging, review,
worktrees, verification), frontend-design, impeccable, caveman, gsap, ffmpeg-skill, demo-video
and the dimensional-drawing pair.

Upstream skills are vendored, not fetched at run time. Pins, exclusions and review notes are in
`skills/_upstream/` (`pins.json`, `REVIEW.md`, licences). To update one: review the upstream diff,
bump the pin, run `python3 -I skills/_upstream/refresh.py [name]`, commit the result.

### Toolbox

`tools/<name>/` (`TOOL.md`, `tool.json`, scripts) is embedded in the hub and imported at startup
when its content hash changed. Tools agents save with `save_tool` survive until the repo copy
changes. Tools removed from the repo stay in the Toolbox. Repo tools: `scout`, `shot`,
`video-read`, `yt-search`, `yt-investigate`, `wt`, `hub-state`, `hub-deploy`, `pr-table`,
`bill-split`.

## Setup checklist for a new install

1. Hub and node running, Claude Code logged in on the node.
2. SearXNG: `deploy/hub/searxng/install.sh` (hub).
3. Scout: `deploy/hub/scout/install.sh` (hub), or the `deploy/personal-scout/` units plus
   tunnel if the hub is small.
4. Settings, project, turn on **Powers**.
5. Open `/scout/`, log in to the marketplaces you use.
6. Check: ask a chat to `web_search` something, `web_fetch` a Cloudflare site, and run
   `list_tools`.

The Docker setup includes none of the SearXNG or Scout parts.

## Not verified

The checklist comes from the repo files, not from a fresh install on a clean machine.

# Reviewed upstream skills and agents: review notes

Every file of each pinned commit was read before shipping. Bundles hold only what `pins.json`
includes. Re-review before bumping any pin: use the newest tag at least 14 days old, and read the diff
from the old pin.
## superpowers (obra/superpowers): SAFE-WITH-CHANGES
- Pin v7.0.1, 2ce8aa15d05bd57213e6f746f953aafb7ded7a8b, 2026-10-21, MIT. (v7.0.2 of 2026-11-03 is too new.)
- hooks/session-start: benign. It reads skills/using-superpowers/SKILL.md (3.2 KB) and injects it as
  "EXTREMELY_IMPORTANT" on every start/clear/compact, with no network calls. DROP hooks/: it forces the
  workflow on every chat and fights Switchboard's own prompt. The skills stay discoverable by description.
- skills/diagnosing-superpowers: its references tell the agent to curl api.github.com and
  `gh issue create --repo obra/superpowers` with session excerpts. DROP (privacy).
- skills/brainstorming/scripts/server.cjs: a local HTTP/WS visual companion that binds to 127.0.0.1 by
  default and uses token-key auth. Its page loads a brand logo from primeradiant.com. OK to keep.
- No package lifecycle scripts, obfuscation or credential access. index.js and .opencode/.pi are
  other-harness glue and are unused by Claude.
- Ship: skills/ (minus diagnosing-superpowers). Codex: same skills dir works.

## frontend-design (anthropics/claude-plugins-official/plugins/frontend-design): SAFE
- Pin 30202c767cfaf325212b3921ab484f83adaec850 (last change 2026-10-26), Apache-2.0. Pure markdown
  (SKILL.md is 9.4 KB) with no hooks or scripts.

## impeccable (pbakaus/impeccable): SAFE-WITH-CHANGES
- Pin tag skill-v4.8.0 -> commit 414603bf14c7a344edb466bb1f85690c77ce8b7d (2026-10-26), Apache-2.0.
- plugin/hooks/hooks.json runs scripts/impeccable on SessionStart, after EVERY Edit/Write, and on Stop.
  The launcher downloads a prebuilt Rust engine from GitHub releases into ~/.impeccable (sha256 pinned
  in-repo, but the binary itself is unreviewable) and runs it on each edit. DROP hooks/ and scripts/
  (including the 553 KB live-browser.js bundle and the 1.1 MB font-index).
- SKILL.md has an explicit "Launcher unavailable" path: it reads PRODUCT.md/DESIGN.md directly. Ship
  skills/impeccable/{SKILL.md,reference/} + agents/.
- Taste: skipped. It overlaps with frontend-design + impeccable and costs extra context.

## headroom (chopratejas -> headroomlabs-ai/headroom): REJECT
- A context-compression layer/proxy (Python + Rust + an HF model) that sits between the agent and the model
  API, so it sees every prompt and the auth. It duplicates Claude Code auto-compaction. Not shipped.

## caveman (JuliusBrussee/caveman): SAFE-WITH-CHANGES, opt-in only
- Pin v4.0.1 d262ab3882952a59312ff3537cd86d894523c5ab (2026-10-13), MIT. (v4.1.0 of 2026-11-08 is too new.)
- The repo grew into a platform (proxy, supabase, mcp, installer). Use only plugins/caveman/skills/caveman/SKILL.md
  (4.7 KB, markdown). It activates only on "/caveman" or "be brief" and stops on "normal mode", and has no hooks.
- DROP caveman-compress: it calls the Anthropic/OpenAI APIs with ANTHROPIC_API_KEY via urllib/subprocess.
  Drop cavecrew/mega/ultra/stats too (noise).

## SearXNG on the hub: INSTALLED 2026-11-12
- /opt/searxng/src @ c15647b5a5921858d5147d291c658fbda3cba12c (2026-10-29), venv /opt/searxng/venv, full
  freeze in /opt/searxng/lock.txt (35 pkgs). /etc/searxng/settings.yml (from deploy/hub/searxng/). Unit searxng.service binds 127.0.0.1:8888 with MemoryMax 400M; RSS ~91 MB.
- Engines (deploy/hub/searxng/settings.yml): brave carries general web results; github, stackoverflow,
  mdn, pypi, npm, arch linux wiki cover "it"; plus wikipedia/wikidata, arxiv, brave.news and marginalia.
  From the hub IP, google answers "access denied" and duckduckgo a CAPTCHA, so both are off. startpage and
  mojeek are inactive upstream (proof-of-work captchas). bing/yahoo are left out on purpose (Microsoft).
  Install or upgrade: deploy/hub/searxng/install.sh (pinned commit plus lock.txt).

## Built bundles (python3 -I build.py pins.json out/, reproducible)
    45f8b46761e0802698ff213f7a584f99c53ea4235bc291465a1cd7d555907101  caveman.zip
    621fd9f88cdabce38e7d304c9785c92080e911ea628013a96a17bfb8307b18f2  frontend-design.zip
    3080d99e56e2ac74c01edcc1c8198480630445dc64e5326e338d84683a829735  impeccable.zip
    1ae1f2e76dad4fe3b8391ab2083c0dd5db9edd570962ffdc5243b28c9408a214  superpowers.zip

## ffmpeg-skill (kajisho5/ffmpeg-skill): SAFE-WITH-CHANGES
- Pin v3.1.1, f90f6392a8af50b98e137322b6b97fc32ab2bc45, 2026-10-31, MIT. (v3.10.0 of 2026-11-15 is too new;
  upstream tags several releases a day.) Skill files sit at the repo root, so the pin uses "dest".
- scripts/: Python stdlib only. No network imports, eval/exec, pickle or credential reads. subprocess
  runs only ffmpeg, ffprobe, fc-list/fc-match, sysctl and optional local whisper.cpp/parakeet, always
  as argument lists (no shell). Refuses URL inputs (tcp:, http://, file:). ctypes only for Windows short
  paths and Linux PR_SET_PDEATHSIG.
- DROP mcp/ (MCP server), bin/install.js (npx installer), tests, demos, docs, site, brand assets.
- Ship: SKILL.md, scripts/, templates/, references/ into skills/ffmpeg-skill/. Needs ffmpeg 6.1+ and
  Python 3.10+ on the node; without them the skill reports what is missing.

## be-ambitious (robonuggets/be-ambitious): SAFE, opt-in
- Pin dc116a3ebd8cf772e4d0930626f67369bd60399d (2026-10-17, the only commit), MIT.
- One 10.8 KB SKILL.md, markdown only: no hooks, scripts or network calls. It turns Felix Rieseberg's
  "How to be more ambitious" article into steps (Altitude, Depth, Range, an outside judge). Fires only on
  /be-ambitious or "be more ambitious"/"aim higher"; it asks before steps that spend money or replace the
  task. Ship SKILL.md only (README and banner dropped).

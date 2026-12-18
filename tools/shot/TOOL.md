# shot

Screenshots a page with headless Chromium, one PNG per width, and reports horizontal overflow (a page wider than the viewport, the usual phone-layout bug). Use it for UI drafts before asking the user for approval.

## Setup

Write the files from `get_tool` into `~/.cache/toolbox/shot/`. Needs Node and Playwright. It looks for Playwright in `$PLAYWRIGHT_DIR`, then `~/projects/personal/Mordecai/e2e/node_modules/playwright`, then a global install. Set `CHROMIUM=/path/to/chrome` to use a specific browser build.

## Run

```sh
node ~/.cache/toolbox/shot/shot.cjs <url> [--widths 390,1280] [--out DIR] [--full] [--wait MS] [--mobile] \
  [--cookie name=value] [--click SELECTOR]... [--eval JS] [--name LABEL]
```

- `--widths`: comma-separated, default `390,1280`. Phones: 360, 390, 412; tablet: 820.
- `--out`: default `~/.cache/shots`. Files are `<host>[-<name>]-<width>.png`.
- `--full`: whole page height (doesn't help when the app scrolls an inner container; use `--eval` to scroll instead).
- `--wait`: ms after load before the shot (default 1500).
- `--mobile`: phone widths get `isMobile` + `hasTouch` (touch CSS). Test 360 without it too.
- `--cookie name=value` (or env `SHOT_COOKIE`, which keeps it out of the process list): set a login cookie for the URL's origin.
- `--click SELECTOR`: Playwright selector to click before the shot; repeat for a sequence (e.g. `'[aria-label="Chat actions"]:visible'` then `'text="Compress…"'`).
- `--eval JS`: run JS in the page after clicks, e.g. scroll an element into view.
- `--name LABEL`: adds a label to file names so several states don't overwrite each other.

## Mordecai dev preview with real data

```sh
cd <worktree>/web && SWITCHBOARD_HUB=http://192.168.10.108:7777 npx vite --host 0.0.0.0 --port $(bash ~/.cache/toolbox/wt/wt.sh port)   # background
export SHOT_COOKIE=$(ssh hub sudo hub-mint | tr -d '\n')
node ~/.cache/toolbox/shot/shot.cjs http://192.168.10.114:<port>/s/<chat id> --widths 360,390,412,820,1280 --wait 4000 --name menu --click '[aria-label="Chat actions"]:visible'
```

Then show the PNGs to the user (share_media).


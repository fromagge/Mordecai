# scout

Click and type in Scout, the shared agent browser the user sees live at https://switchboard.example.com/scout/. Since 2026-12-14 it is **Google Chrome in a real window on the Personal node** (Xvfb + openbox, WebGL via Mesa, passes bot.sannysoft.com). The hub reaches it via an ssh reverse tunnel (hub 127.0.0.1:9222 and the /run/scout/vnc.sock proxy), so web_fetch and /scout/ are unchanged. Setup and switch-back steps: `deploy/personal-scout/README.md`. Use it for logins, sign-ups, forms and sites that block plain fetches (Google Flights). Logged-in sessions persist.

How it connects: on the Personal node it uses 127.0.0.1:9222 directly; elsewhere it opens an ssh tunnel `localhost:19222 -> hub:127.0.0.1:9222`. It works in its **own tab** (target id saved in `~/.local/share/scout-drive/state.json`) so web_fetch's tab is untouched. It never closes the browser.

```
scout open https://example.com     # navigate, then prints like look
scout look                         # URL, title, screenshot path, [n] elements, page text
scout click 12                     # element 12 from the last look
scout click "Reject Optional"      # or by visible text
scout type 3 me@example.com --enter
scout press Escape
scout scroll down
```

Each action prints the page again (numbers are refreshed on every look). Screenshot goes to `/tmp/scout-shot.png` (`SCOUT_SHOT` to change); read it with the Read tool. Delete it if it shows a secret.

Rules:
- Personal use only: Scout holds the user's own logins. Everything binds to 127.0.0.1.
- Never solve CAPTCHAs (hCaptcha, reCAPTCHA): fill the form, then ask the user to tick it in /scout/ **and press the submit button themselves** (ticks expire in ~2 min).
- Email/SMS codes and phone numbers come from the user.
- Don't print secrets: read keys off the page with grep into a file, not into the transcript. Secrets live in `~/.config/secrets/*.env` (chmod 600).
- Cookie banners block clicks: click "Reject Optional"/"Reject all" first.
- If Scout is unreachable: on Personal check `systemctl status scout-browser scout-tunnel`.

Install (Personal node has it): `mkdir -p ~/.local/share/scout-drive && cd $_ && npm init -y && PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm i playwright-core@1`, copy scout.mjs there, and add a `~/.local/bin/scout` wrapper: `exec node ~/.local/share/scout-drive/scout.mjs "$@"`. Needs `ssh hub` to work off-Personal.

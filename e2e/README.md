# Switchboard e2e

Headless Playwright suite against a real hub + two nodes (temp dir, random port) whose agent is `fake-claude`, a stand-in for the `claude` CLI that also exercises the MCP permission prompt.
Needs `/usr/bin/chromium` (override with `CHROMIUM=`), Go, and `npm install` once; run `npm test` (it runs `make build` first). `E2E_KEEP=1` keeps the temp dir (logs, db).

The default run includes desktop plus touch-enabled Chromium projects at 390×844
(`phone`) and 768×1024 (`tablet`). Use `npm test -- --project=phone` to run
the phone pass alone. Integration RPCs in `experience.spec.ts` and
`mobile-pass.spec.ts` are intercepted in the browser; VPN tests never change the
host's network. Chat and shell tests still use the real hub/node/fake CLI stack.

The touch pass checks page width, 40px button/select targets, project sections,
integration navigation, drawers, sheets, chat/Slack composition and shell return.
Headless Chromium cannot display an OS keyboard: the Slack composer test reduces
the viewport height while focused to exercise the remaining space.

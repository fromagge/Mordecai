---
name: demo-video
description: Turn a screen recording (or a live web app) into a polished product-demo clip - device frame (phone or browser window) on a gradient background, timed zooms toward the action, gentle 3D tilt, optional title. Use for "demo video", "product demo", "promo clip", "show off this feature as a video", "mockup video", "screen recording into a demo".
---

# demo-video

Pipeline: record (or reuse a recording) -> auto spec from click events -> tweak -> compose -> share.
Rendering is an HTML stage in headless Chromium, stepped frame by frame, encoded by ffmpeg (about 1 s per output second on 8 cores). All scripts need only node, Playwright (borrowed from the Mordecai e2e checkout, by absolute path) and ffmpeg.

```
S=~/.claude/skills/demo-video/scripts
node $S/record.cjs <url> <outdir> <steps.json> [--desktop] [--dsf 3] [--video]   # writes raw.mp4, events.json, spec.json
node $S/compose.cjs <outdir>/raw.mp4 <outdir>/spec.json out.mp4 [--workers 4] [--keep]
```

## 1. Record
`steps.json` is a list: `{"goto":url}` (first step must be a goto), `{"click":"css or visible text"}`, `{"type":["selector","text"]}`, `{"wait":ms}`, `{"scroll":px}` (negative = up). Any step may add `"after":ms` (pause, default 150). See `examples/mordecai-steps.json`.
Default viewport is phone 390x844 @2x; `--desktop` is 1440x900 @1.5x (`--size WxH`, `--dsf N` override). A tap ripple and cursor dot are injected into the page so taps are visible. Clicks are logged to `events.json` (seconds from video start, normalized x/y) and the printed/saved `spec.json` already has one zoom per click (clicks within ~1 s merge).

Recording modes: `--frames` (default) polls CDP `Page.captureScreenshot` with `clip.scale = DSF` at ~30 fps, so output is device-pixel sharp (780x1688 for phone), timestamps exact. `--video` uses Playwright `recordVideo`; it is NOT used by default because it renders at CSS-pixel size (390x844 content, gray padding inside a 2x canvas, VP9 blur). `Page.startScreencast` was also rejected: frames come at CSS size and only on change.

Existing recording instead: skip this step, write a spec by hand (zoom coordinates x/y are 0..1 of the recorded video, times in recording seconds). Any ffmpeg-readable input works.

## 2. Spec (all optional)
```json
{ "size": "portrait", "fps": 30, "frame": "phone", "url": "app.example.com",
  "background": "dusk", "tilt": 8, "intro": true, "title": "Mordecai",
  "trim": [0, 12], "speed": 1,
  "zooms": [{ "at": 4.5, "dur": 2.4, "x": 0.44, "y": 0.39, "scale": 1.45 }] }
```
- `size`: "portrait" 1080x1920 (default) | "landscape" 1920x1080 | [w,h]
- `frame`: "phone" (default) | "browser" (dots + `url` pill) | "none"
- `background`: dusk | mint | graphite | sand, or any CSS color/gradient; `noise: false` removes grain; `titleColor` overrides caption color
- `tilt`: idle 3D tilt in degrees with slow drift (0 = off); it flattens while zoomed
- `zooms`: times are source-recording seconds (before trim/speed). 0.5 s ease in/out (easeInOutCubic), hold between. Overlapping zooms blend. Keep scale 1.3-1.6; higher gets soft because the source is ~1x of the canvas.
- `title`: caption above the device, fades in, fades out while zoomed. `intro`: device rises/scales in over ~0.9 s.
- Zoom timing: `at` = click time minus ~0.7 s so the camera arrives as the tap lands (auto spec does this).

## 3. Compose and check
Run compose, then pull stills (`ffmpeg -ss 5 -i out.mp4 -frames:v 1 still.jpg`) at start, mid-zoom and end and look at them before sharing. Temp frames go to `~/.cache/demo-video-*` (override with `DEMO_VIDEO_TMP`) and are deleted unless `--keep`. Share with the share_media tool or send the path.

## Mordecai recipe
Mock mode needs no hub: serve the web app and open `?mock=1`.
```
# if nothing serves it already:
git -C ~/projects/personal/Mordecai fetch origin
git -C ~/projects/personal/Mordecai worktree add -b demo-tmp ~/.local/share/demo-video-wt/m origin/master
cd ~/.local/share/demo-video-wt/m/web && npm ci && npx vite --port 5391 --host 127.0.0.1 &
node $S/record.cjs "http://127.0.0.1:5391/?mock=1" ~/.local/share/demo-video/rec examples/mordecai-steps.json
```
Never use the shared checkout for this (no stash/checkout there). Do not build on the hub. When done: kill vite, `git worktree remove` the worktree and `git branch -D demo-tmp`.
Useful targets in mock mode: click text "Retention job: archive samples past policy" (opens a chat), then "2 steps" and "go test ./internal/retention/" (expand tool cards). On desktop the second/third text matches may hit sidebar entries; use CSS selectors if it matters.

## Limits
Playwright Chromium cannot decode H.264, so compose extracts source frames with ffmpeg (about 40 MB scratch per 12 s). Text under zoom is upscaled from the recording; record with `--dsf 3` for crisper zooms. The phone notch is a small pill over the top of the app and can touch app header text. No audio.

#!/usr/bin/env node
// compose.cjs <input.webm|mp4> <spec.json> <out.mp4> [--workers N] [--keep]
// Renders the recording into a device frame with camera moves. Frame-by-frame, deterministic.
const path = require('path'), fs = require('fs'), cp = require('child_process'), os = require('os');
const { chromium } = require('/home/user/projects/personal/Mordecai/e2e/node_modules/playwright');
const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf('--' + n); return i >= 0 ? args[i + 1] : d; };
const pos = args.filter((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1] === '--workers'));
if (pos.length < 3) { console.error('usage: compose.cjs <input> <spec.json> <out.mp4> [--workers N] [--keep]'); process.exit(1); }
const input = path.resolve(pos[0]), spec = JSON.parse(fs.readFileSync(pos[1], 'utf8')), out = path.resolve(pos[2]);
const FPS = spec.fps || 30, speed = spec.speed || 1;
let [W, H] = Array.isArray(spec.size) ? spec.size : spec.size === 'landscape' ? [1920, 1080] : [1080, 1920];
const sh = (c, a) => cp.execFileSync(c, a, { encoding: 'utf8' });
const probe = sh('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height:format=duration', '-of', 'json', input]);
const pj = JSON.parse(probe); const vw = pj.streams[0].width, vh = pj.streams[0].height, vdur = parseFloat(pj.format.duration);
const [t0, t1] = spec.trim || [0, vdur];
const outDur = (Math.min(t1, vdur) - t0) / speed, N = Math.floor(outDur * FPS);
const work = fs.mkdtempSync(path.join(process.env.DEMO_VIDEO_TMP || path.join(os.homedir(), '.cache'), 'demo-video-'));
fs.mkdirSync(path.join(work, 'src')); fs.mkdirSync(path.join(work, 'out'));
const T0 = Date.now();
// Source frames are extracted with ffmpeg (Playwright's Chromium cannot decode H.264, and this makes seeking exact).
sh('ffmpeg', ['-v', 'error', '-y', '-ss', String(t0), '-t', String(Math.min(t1, vdur) - t0), '-i', input,
  '-vf', `setpts=(PTS-STARTPTS)/${speed},fps=${FPS}`, '-frames:v', String(N), '-q:v', '2', path.join(work, 'src', '%06d.jpg')]);
const stageUrl = 'file://' + path.join(__dirname, 'stage.html');
(async () => {
  const browser = await chromium.launch({ args: ['--disable-lcd-text', '--force-color-profile=srgb'] });
  const workers = Math.max(1, Number(opt('workers', 4)));
  let next = 0;
  const run = async () => {
    const page = await (await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 1 })).newPage();
    await page.goto(stageUrl);
    await page.evaluate(([s, w, h, vw, vh]) => window.init(s, w, h, vw, vh), [spec, W, H, vw, vh]);
    for (;;) {
      const i = next++; if (i >= N) break;
      const to = i / FPS;
      await page.evaluate(([u, ts, to]) => window.frame(u, ts, to), ['file://' + path.join(work, 'src', String(i + 1).padStart(6, '0') + '.jpg'), t0 + to * speed, to]);
      await page.screenshot({ type: 'jpeg', quality: 95, path: path.join(work, 'out', String(i + 1).padStart(6, '0') + '.jpg') });
    }
  };
  await Promise.all(Array.from({ length: workers }, run));
  await browser.close();
  fs.mkdirSync(path.dirname(out), { recursive: true });
  sh('ffmpeg', ['-v', 'error', '-y', '-framerate', String(FPS), '-i', path.join(work, 'out', '%06d.jpg'), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '18', '-preset', 'medium', '-movflags', '+faststart', out]);
  const el = (Date.now() - T0) / 1000;
  if (!args.includes('--keep')) fs.rmSync(work, { recursive: true, force: true });
  console.log(`wrote ${out} (${N} frames, ${outDur.toFixed(1)}s) in ${el.toFixed(1)}s = ${(el / outDur).toFixed(1)} s per output s`);
})().catch((e) => { console.error(e); process.exit(1); });

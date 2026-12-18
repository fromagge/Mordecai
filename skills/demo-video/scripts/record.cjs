#!/usr/bin/env node
// record.cjs <url> <outdir> <steps.json> [--desktop] [--video|--frames] [--size WxH] [--fps N]
// Records a web page driven by steps; writes <outdir>/raw.(webm|mp4), events.json, spec.json.
const path = require('path'), fs = require('fs'), cp = require('child_process');
const { chromium } = require('/home/user/projects/personal/Mordecai/e2e/node_modules/playwright');

const args = process.argv.slice(2);
const flag = (n) => args.includes('--' + n);
const opt = (n, d) => { const i = args.indexOf('--' + n); return i >= 0 ? args[i + 1] : d; };
const pos = args.filter((a, i) => !a.startsWith('--') && !(i > 0 && ['--size', '--fps', '--dsf'].includes(args[i - 1])));
const [url, outdir0, stepsFile] = pos; const outdir = outdir0 && path.resolve(outdir0);
if (!url || !outdir || !stepsFile) { console.error('usage: record.cjs <url> <outdir> <steps.json> [--desktop] [--video|--frames] [--size WxH] [--fps N]'); process.exit(1); }
const desktop = flag('desktop');
const mode = flag('video') ? 'video' : 'frames'; // frames = sharp default (see SKILL.md)
const [VW, VH] = (opt('size', desktop ? '1440x900' : '390x844')).split('x').map(Number);
const DSF = Number(opt('dsf', desktop ? 1.5 : 2));
const FPS = Number(opt('fps', 30));
const steps = JSON.parse(fs.readFileSync(stepsFile, 'utf8'));
fs.mkdirSync(outdir, { recursive: true });

// Visible tap ripple + cursor dot, injected into every page.
const OVERLAY = `(() => {
  const mk = () => {
    if (document.getElementById('__dv_dot')) return;
    const s = document.createElement('style');
    s.textContent = '@keyframes __dv_rip{from{transform:translate(-50%,-50%) scale(.3);opacity:.9}to{transform:translate(-50%,-50%) scale(2.2);opacity:0}}' +
      '#__dv_dot{position:fixed;z-index:2147483647;width:22px;height:22px;border-radius:50%;background:rgba(255,255,255,.85);border:2px solid rgba(0,0,0,.35);box-shadow:0 2px 8px rgba(0,0,0,.35);pointer-events:none;transform:translate(-50%,-50%);left:-50px;top:-50px;transition:left .35s cubic-bezier(.4,0,.2,1),top .35s cubic-bezier(.4,0,.2,1)}' +
      '.__dv_rip{position:fixed;z-index:2147483646;width:64px;height:64px;border-radius:50%;border:3px solid rgba(255,255,255,.9);background:rgba(120,160,255,.35);pointer-events:none;animation:__dv_rip .6s ease-out forwards}';
    document.documentElement.appendChild(s);
    const d = document.createElement('div'); d.id = '__dv_dot'; document.documentElement.appendChild(d);
  };
  const move = (x, y) => { mk(); const d = document.getElementById('__dv_dot'); d.style.left = x + 'px'; d.style.top = y + 'px'; };
  window.__dvMove = move;
  addEventListener('pointermove', e => move(e.clientX, e.clientY), true);
  addEventListener('pointerdown', e => {
    move(e.clientX, e.clientY);
    const r = document.createElement('div'); r.className = '__dv_rip'; r.style.left = e.clientX + 'px'; r.style.top = e.clientY + 'px';
    document.documentElement.appendChild(r); setTimeout(() => r.remove(), 700);
  }, true);
  document.addEventListener('DOMContentLoaded', mk);
})();`;

(async () => {
  const browser = await chromium.launch();
  const ctxOpts = { viewport: { width: VW, height: VH }, deviceScaleFactor: DSF, isMobile: !desktop, hasTouch: !desktop };
  let t0;
  if (mode === 'video') ctxOpts.recordVideo = { dir: outdir, size: { width: Math.round(VW * DSF), height: Math.round(VH * DSF) } };
  const ctx = await browser.newContext(ctxOpts);
  await ctx.addInitScript(OVERLAY);
  const t00 = Date.now() / 1000;
  const page = await ctx.newPage();

  // frames mode: CDP screencast
  const frames = []; let cdp, framesDir;
  if (mode === 'frames') {
    framesDir = path.join(outdir, 'frames'); fs.rmSync(framesDir, { recursive: true, force: true }); fs.mkdirSync(framesDir);
    cdp = await ctx.newCDPSession(page);
    // Page.startScreencast and plain captureScreenshot only give CSS-pixel frames (blurry on DSF 2), so poll
    // Page.captureScreenshot with clip.scale=DSF instead (device pixels).
    globalThis.__stop = false;
    globalThis.__start = () => { globalThis.__loop = (async () => {
      while (!globalThis.__stop) {
        const ts = Date.now() / 1000;
        try {
          const r = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 92, optimizeForSpeed: true, clip: { x: 0, y: 0, width: VW, height: VH, scale: DSF } });
          const file = path.join(framesDir, String(frames.length).padStart(6, '0') + '.jpg');
          frames.push({ ts, file }); fs.writeFileSync(file, Buffer.from(r.data, 'base64'));
        } catch (e) { await new Promise((r) => setTimeout(r, 20)); }
      }
    })(); };
  }
  const now = () => Date.now() / 1000;
  const events = [];
  const clickAt = async (x, y, extra) => {
    await page.evaluate(([x, y]) => window.__dvMove && window.__dvMove(x, y), [x, y]);
    await page.waitForTimeout(400); // dot glides to target
    events.push({ type: 'click', wall: now(), x: x / VW, y: y / VH, ...extra });
    if (desktop) await page.mouse.click(x, y); else await page.touchscreen.tap(x, y);
  };
  const locate = async (sel) => {
    let loc = page.locator(sel).filter({ visible: true }).first();
    if (!(await loc.count().catch(() => 0))) loc = page.getByText(sel, { exact: false }).filter({ visible: true }).first();
    await loc.waitFor({ state: 'visible', timeout: 8000 });
    await loc.scrollIntoViewIfNeeded().catch(() => {});
    return loc;
  };
  for (const s of steps) {
    if (s.goto) { await page.goto(s.goto === true ? url : s.goto, { waitUntil: 'load' }); if (globalThis.__start && !globalThis.__loop) globalThis.__start(); }
    else if (s.click) {
      const loc = await locate(s.click); const b = await loc.boundingBox();
      await clickAt(b.x + b.width / 2, b.y + b.height / 2, { target: String(s.click) });
    } else if (s.type) {
      const loc = await locate(s.type[0]); const b = await loc.boundingBox();
      await clickAt(b.x + b.width / 2, b.y + b.height / 2, { target: String(s.type[0]) });
      await page.keyboard.type(s.type[1], { delay: 60 });
    } else if (s.wait) await page.waitForTimeout(s.wait);
    else if (s.scroll !== undefined) {
      const n = 12, per = s.scroll / n;
      await page.mouse.move(VW / 2, VH / 2);
      for (let i = 0; i < n; i++) { await page.mouse.wheel(0, per); await page.waitForTimeout(40); }
    }
    await page.waitForTimeout(s.after ?? 150);
  }
  await page.waitForTimeout(600);

  let raw, tStart;
  if (mode === 'frames') {
    globalThis.__stop = true; await globalThis.__loop;
    if (!frames.length) throw new Error('no frames captured (steps need a goto first)');
    tStart = frames[0].ts;
    // concat list with real per-frame durations -> constant fps
    let list = '';
    frames.forEach((f, i) => {
      const dur = i + 1 < frames.length ? frames[i + 1].ts - f.ts : 0.5;
      list += `file '${f.file}'\nduration ${Math.max(dur, 0.001).toFixed(4)}\n`;
    });
    list += `file '${frames[frames.length - 1].file}'\n`;
    fs.writeFileSync(path.join(outdir, 'frames.txt'), list);
    raw = path.join(outdir, 'raw.mp4');
    cp.execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', path.join(outdir, 'frames.txt'), '-vf', `fps=${FPS}`, '-c:v', 'libx264', '-crf', '14', '-pix_fmt', 'yuv420p', raw]);
    fs.rmSync(framesDir, { recursive: true, force: true });
  } else {
    tStart = t00;
    const v = page.video(); await ctx.close(); const p = await v.path();
    raw = path.join(outdir, 'raw.webm'); fs.renameSync(p, raw);
  }
  await browser.close();
  events.forEach((e) => { e.t = +(e.wall - tStart).toFixed(3); delete e.wall; });
  fs.writeFileSync(path.join(outdir, 'events.json'), JSON.stringify({ mode, viewport: [VW, VH], dsf: DSF, events }, null, 2));

  // auto spec: one zoom per click (merge clicks closer than 1.2s)
  const zooms = [];
  for (const e of events) {
    const at = Math.max(0, e.t - 0.7);
    const last = zooms[zooms.length - 1];
    if (last && e.t - 0.7 < last.at + last.dur - 1.0) { last.dur = +(e.t + 1.0 - last.at).toFixed(2); last.x = +((last.x + e.x) / 2).toFixed(3); last.y = +((last.y + e.y) / 2).toFixed(3); }
    else zooms.push({ at: +at.toFixed(2), dur: 2.4, x: +e.x.toFixed(3), y: +e.y.toFixed(3), scale: desktop ? 1.4 : 1.45 });
  }
  const spec = desktop
    ? { size: 'landscape', frame: 'browser', url: new URL(url).host, background: 'graphite', tilt: 6, intro: true, zooms }
    : { size: 'portrait', frame: 'phone', background: 'dusk', tilt: 8, intro: true, zooms };
  fs.writeFileSync(path.join(outdir, 'spec.json'), JSON.stringify(spec, null, 2));
  console.error('recorded', raw, 'mode=' + mode, 'events=' + events.length);
  console.log(JSON.stringify(spec, null, 2));
})().catch((e) => { console.error(e); process.exit(1); });

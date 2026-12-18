#!/usr/bin/env node
// scout: drive the shared Scout browser (the one shown at /scout/) over CDP.
// Uses its own tab, so web_fetch's tab is left alone. Each call is stateless.
//
//   scout open <url>            go to a URL, then print the page (like look)
//   scout look                  screenshot + numbered clickable/typeable elements + page text
//   scout click <n|"text">      click element n (from look) or the first element with that text
//   scout type <n> <text> [--enter]   fill element n
//   scout press <key>           e.g. Enter, Tab, Escape
//   scout scroll [down|up]
//   scout wait <seconds>
//   scout tabs                  list Scout tabs
import { chromium } from 'playwright-core';
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

let PORT = 19222; // tunnel to hub:9222; Scout itself lives on the Personal node (127.0.0.1:9222)
const STATE = path.join(os.homedir(), '.local/share/scout-drive/state.json');
const SHOT = process.env.SCOUT_SHOT || '/tmp/scout-shot.png';

function portOpen(p) {
  return new Promise(r => {
    const s = net.connect(p, '127.0.0.1');
    s.on('connect', () => { s.destroy(); r(true); });
    s.on('error', () => r(false));
  });
}

async function ensureTunnel() {
  if (os.hostname() === 'Personal' && await portOpen(9222)) { PORT = 9222; return; }
  if (await portOpen(PORT)) return;
  execSync(`ssh -fN -o ExitOnForwardFailure=yes -o ServerAliveInterval=30 -L ${PORT}:127.0.0.1:9222 hub`);
  for (let i = 0; i < 20 && !(await portOpen(PORT)); i++) await new Promise(r => setTimeout(r, 250));
}

async function targetId(page) {
  const s = await page.context().newCDPSession(page);
  const { targetInfo } = await s.send('Target.getTargetInfo');
  await s.detach();
  return targetInfo.targetId;
}

async function myPage(browser) {
  const ctx = browser.contexts()[0];
  let st = {};
  try { st = JSON.parse(fs.readFileSync(STATE, 'utf8')); } catch {}
  if (st.target) {
    for (const p of ctx.pages()) {
      try { if ((await targetId(p)) === st.target) return p; } catch {}
    }
  }
  const p = await ctx.newPage();
  fs.writeFileSync(STATE, JSON.stringify({ target: await targetId(p) }));
  return p;
}

const MARK = `(() => {
  document.querySelectorAll('[data-sd]').forEach(e => e.removeAttribute('data-sd'));
  const sel = 'a[href],button,input:not([type=hidden]),textarea,select,[role=button],[role=link],[role=checkbox],[role=tab],[role=menuitem],[contenteditable=true],label,summary';
  const out = []; let n = 0;
  const vis = e => { const r = e.getBoundingClientRect(); const cs = getComputedStyle(e);
    return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none'; };
  const all = [];
  const walk = root => { root.querySelectorAll(sel).forEach(e => all.push(e));
    root.querySelectorAll('*').forEach(e => e.shadowRoot && walk(e.shadowRoot)); };
  walk(document);
  for (const e of all) {
    if (!vis(e)) continue;
    n++; e.setAttribute('data-sd', n);
    const tag = e.tagName.toLowerCase();
    const t = (e.getAttribute('aria-label') || e.innerText || e.value || e.placeholder || e.name || e.title || '').trim().replace(/\\s+/g, ' ').slice(0, 70);
    let kind = tag;
    if (tag === 'input') kind = 'input:' + (e.type || 'text');
    const extra = [];
    if (e.placeholder) extra.push('placeholder=' + JSON.stringify(e.placeholder));
    if (tag === 'input' && e.type !== 'password' && e.value) extra.push('value=' + JSON.stringify(e.value.slice(0, 40)));
    if (e.checked) extra.push('checked');
    if (e.disabled) extra.push('disabled');
    out.push('[' + n + '] ' + kind + ' ' + JSON.stringify(t) + (extra.length ? ' ' + extra.join(' ') : ''));
  }
  return out.join('\\n');
})()`;

async function look(page, textMax = 3000) {
  await page.waitForLoadState('domcontentloaded', { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(800);
  const els = await page.evaluate(MARK).catch(e => '(could not list elements: ' + e.message + ')');
  const text = (await page.evaluate(() => document.body ? document.body.innerText : '').catch(() => ''))
    .replace(/\n{3,}/g, '\n\n').slice(0, textMax);
  await page.screenshot({ path: SHOT }).catch(() => {});
  console.log(`URL: ${page.url()}\nTitle: ${await page.title().catch(() => '')}\nScreenshot: ${SHOT}\n\n## Elements\n${els}\n\n## Text\n${text}`);
}

async function el(page, ref) {
  if (/^\d+$/.test(ref)) {
    const l = page.locator(`[data-sd="${ref}"]`);
    if (await l.count()) return l.first();
    await page.evaluate(MARK);
    return page.locator(`[data-sd="${ref}"]`).first();
  }
  return page.getByText(ref, { exact: false }).first();
}

const human = () => 120 + Math.floor(Math.random() * 380);

async function main() {
  const [cmd, ...args] = process.argv.slice(2);
  if (!cmd) { console.log(fs.readFileSync(new URL(import.meta.url)).toString().split('\n').slice(1, 13).join('\n')); return; }
  await ensureTunnel();
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`);
  const page = await myPage(browser);
  await page.bringToFront().catch(() => {});
  switch (cmd) {
    case 'open': await page.goto(args[0], { waitUntil: 'domcontentloaded', timeout: 45000 }); await look(page); break;
    case 'look': await look(page, Number(args[0]) || 3000); break;
    case 'click': {
      const e = await el(page, args.join(' '));
      await e.scrollIntoViewIfNeeded().catch(() => {});
      await page.waitForTimeout(human());
      await e.click({ timeout: 10000 });
      await page.waitForTimeout(1500);
      await look(page); break;
    }
    case 'type': {
      const enter = args.includes('--enter');
      const rest = args.filter(a => a !== '--enter');
      const e = await el(page, rest[0]);
      await e.click({ timeout: 10000 });
      await e.fill('');
      await e.pressSequentially(rest.slice(1).join(' '), { delay: 40 + Math.floor(Math.random() * 60) });
      if (enter) { await page.keyboard.press('Enter'); await page.waitForTimeout(2000); }
      await look(page); break;
    }
    case 'press': await page.keyboard.press(args[0]); await page.waitForTimeout(1200); await look(page); break;
    case 'scroll': await page.mouse.wheel(0, args[0] === 'up' ? -700 : 700); await page.waitForTimeout(700); await look(page); break;
    case 'wait': await page.waitForTimeout((Number(args[0]) || 3) * 1000); await look(page); break;
    case 'tabs': for (const p of browser.contexts()[0].pages()) console.log(p.url()); break;
    default: console.error('unknown command: ' + cmd); process.exitCode = 2;
  }
  process.exit(process.exitCode || 0); // don't close: Scout keeps running
}

main().catch(e => { console.error('scout: ' + e.message); process.exit(1); });

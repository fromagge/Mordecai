#!/usr/bin/env node
// shot: headless Chromium screenshots of a URL at several widths, with a horizontal-overflow check.
// Usage: node shot.cjs <url> [--widths 390,1280] [--out DIR] [--full] [--wait MS] [--mobile]
//        [--cookie name=value] [--click SELECTOR]... [--eval JS] [--name LABEL]
const fs = require("fs");
const path = require("path");
const os = require("os");
const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : def;
};
const url = args.find((a) => /^https?:\/\//.test(a));
if (!url) {
  console.error("usage: shot <url> [--widths 390,1280] [--out DIR] [--full] [--wait MS] [--mobile]");
  process.exit(2);
}
const widths = opt("--widths", "390,1280").split(",").map(Number);
const out = path.resolve(opt("--out", path.join(os.homedir(), ".cache", "shots")));
const wait = Number(opt("--wait", "1500"));
const full = args.includes("--full");
const mobile = args.includes("--mobile");
const cookie = opt("--cookie", process.env.SHOT_COOKIE || "");
const clicks = args.flatMap((a, i) => (a === "--click" ? [args[i + 1]] : []));
const label = opt("--name", "");
const evalJs = opt("--eval", "");

// Find Playwright: $PLAYWRIGHT_DIR, then known repo e2e installs, then a global require.
function loadPlaywright() {
  const tries = [
    process.env.PLAYWRIGHT_DIR,
    path.join(os.homedir(), "projects/personal/Mordecai/e2e/node_modules/playwright"),
    "playwright",
  ].filter(Boolean);
  for (const t of tries) {
    try {
      return require(t);
    } catch {}
  }
  console.error("Playwright not found; set PLAYWRIGHT_DIR to a node_modules/playwright folder");
  process.exit(1);
}
const { chromium } = loadPlaywright();
fs.mkdirSync(out, { recursive: true });
(async () => {
  const browser = await chromium.launch(
    process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {},
  );
  const host = new URL(url).host.replace(/[^a-z0-9.-]/gi, "_");
  for (const w of widths) {
    const phone = w < 768;
    const ctx = await browser.newContext({
      viewport: { width: w, height: phone ? 844 : 860 },
      deviceScaleFactor: 2,
      ...(mobile && phone ? { isMobile: true, hasTouch: true } : {}),
    });
    if (cookie) {
      const eq = cookie.indexOf("=");
      await ctx.addCookies([
        { name: cookie.slice(0, eq), value: cookie.slice(eq + 1), url: new URL(url).origin },
      ]);
    }
    const page = await ctx.newPage();
    page.on("pageerror", (e) => console.log(`page error @${w}: ${e.message}`));
    await page.goto(url, { waitUntil: "networkidle" }).catch(() => page.goto(url));
    await page.waitForTimeout(wait);
    for (const sel of clicks) {
      try {
        await page.locator(sel).first().click({ timeout: 5000 });
        await page.waitForTimeout(600);
      } catch (e) {
        console.log(`click failed @${w}: ${sel}: ${e.message.split("\n")[0]}`);
      }
    }
    if (evalJs) {
      await page.evaluate(evalJs).catch((e) => console.log(`eval failed @${w}: ${e.message}`));
      await page.waitForTimeout(400);
    }
    const file = path.join(out, `${host}${label ? "-" + label : ""}-${w}.png`);
    await page.screenshot({ path: file, fullPage: full });
    const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    console.log(`${file}${over > 0 ? `  OVERFLOW ${over}px` : ""}`);
    await ctx.close();
  }
  await browser.close();
})();

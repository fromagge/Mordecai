import { expect, test, type Page } from "@playwright/test";
import { loadStack } from "../lib/stack";
const stack = loadStack();

// Every view, with the mock workspace's data, at phone and both tablet orientations: nothing may
// scroll the page sideways, sit past the right edge, or throw.
const sizes = {
  phone: { width: 390, height: 844 },
  "tablet portrait": { width: 820, height: 1180 },
  "tablet landscape": { width: 1180, height: 820 },
};
const pr = encodeURIComponent("https://github.com/acme/sample-tracker-svc/pull/482");
const views = [
  "/",
  "/l/p-win",
  "/j/p-win",
  "/g/p-win",
  `/r/p-win:${encodeURIComponent(pr)}`,
  "/k/p-win%3AMP-724",
  "/p/p-win",
  "/p/p-win/memory",
  "/settings",
];

async function offEdge(page: Page) {
  return page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    const scrolls = (el: Element | null): boolean => {
      for (; el; el = el.parentElement) {
        const s = getComputedStyle(el);
        if ((s.overflowX === "auto" || s.overflowX === "scroll") && el.scrollWidth > el.clientWidth)
          return true;
      }
      return false;
    };
    return [...document.querySelectorAll("button, a, input, select, h1, h2, h3")]
      .filter((el) => {
        const r = el.getBoundingClientRect();
        return (
          r.width > 0 &&
          r.height > 0 &&
          r.right > width + 1 &&
          getComputedStyle(el).visibility !== "hidden" &&
          !scrolls(el.parentElement)
        );
      })
      .map((el) => {
        const label = (el.getAttribute("aria-label") || el.textContent || "").trim().slice(0, 40);
        return `${el.tagName.toLowerCase()} "${label}"`;
      });
  });
}

for (const [name, viewport] of Object.entries(sizes)) {
  test(`every view fits a ${name}`, async ({ browser }) => {
    const ctx = await browser.newContext({
      viewport,
      isMobile: name !== "tablet landscape",
      hasTouch: true,
    });
    const page = await ctx.newPage();
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.goto(`${stack.url}/?mock=1`);
    const password = page.locator('input[type="password"]');
    if (await password.isVisible()) {
      await password.fill("mock");
      await page.getByRole("button", { name: "Sign in", exact: true }).click();
    }
    for (const path of views) {
      await page.goto(`${stack.url}${path}${path.includes("?") ? "&" : "?"}mock=1`);
      await page.waitForLoadState("networkidle");
      await page.waitForTimeout(400);
      await expect
        .poll(
          () =>
            page.evaluate(
              () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
            ),
          { message: `${path} scrolls sideways` },
        )
        .toBeLessThanOrEqual(0);
      expect(await offEdge(page), `${path}: past the right edge`).toEqual([]);
      if (process.env.LAYOUT_SHOTS) {
        const shot = `${name.replace(" ", "-")}${path.replace(/[^a-z0-9]+/gi, "_")}.png`;
        await page.screenshot({ path: `${process.env.LAYOUT_SHOTS}/${shot}` });
      }
    }
    expect(errors).toEqual([]);
    await ctx.close();
  });
}

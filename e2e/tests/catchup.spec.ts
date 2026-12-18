import { expect, test } from "@playwright/test";
import { loadStack } from "../lib/stack";
const stack = loadStack();

// Back after an hour away, Slack's DMs and mentions from meanwhile are summed up in a card.
for (const viewport of [
  { width: 1280, height: 800 },
  { width: 390, height: 844 },
]) {
  test(`coming back shows what Slack brought while away (${viewport.width}px)`, async ({
    browser,
  }) => {
    const ctx = await browser.newContext({ viewport });
    const page = await ctx.newPage();
    await page.addInitScript(() => {
      if (!sessionStorage.getItem("seeded")) {
        localStorage.setItem("sw.seen", String(Date.now() - 3600e3));
        sessionStorage.setItem("seeded", "1");
      }
    });
    await page.goto(`${stack.url}/?mock=1`);
    const password = page.locator('input[type="password"]');
    if (await password.isVisible()) {
      await password.fill("mock");
      await page.getByRole("button", { name: "Sign in", exact: true }).click();
    }
    const card = page.getByRole("dialog", { name: "While you were away" });
    await expect(card).toBeVisible();
    await expect(card).toContainText("1 mention");
    await expect(card).toContainText("sanity-check the retention job");
    if (process.env.LAYOUT_SHOTS)
      await page.screenshot({ path: `${process.env.LAYOUT_SHOTS}/catchup-${viewport.width}.png` });
    const box = await card.boundingBox();
    expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width);
    await card.getByRole("button", { name: "Dismiss" }).click();
    await expect(card).toBeHidden();
    await page.reload();
    await expect(page.getByRole("dialog", { name: "While you were away" })).toBeHidden();
    await ctx.close();
  });
}

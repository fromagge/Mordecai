import { expect, test } from "@playwright/test";
import { loadStack } from "../lib/stack";
const stack = loadStack();

// A script error in the browser reaches the hub's error log with its stack, counted once per error,
// and the Error log page lists it, opens its occurrences and clears it, on desktop and phone.
for (const viewport of [
  { width: 1280, height: 800 },
  { width: 390, height: 844 },
]) {
  test(`error log: browser errors show in Settings with their stack (${viewport.width}px)`, async ({
    browser,
  }) => {
    const page = await (await browser.newContext({ viewport })).newPage();
    await page.goto(stack.url);
    await page.locator("input[type=password]").fill(stack.password);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByRole("button", { name: "Sign in" })).toBeHidden();
    await page.goto(stack.url + "/settings/errors");
    const sent = page.waitForResponse(
      (r) => r.url().endsWith("/api/errors") && r.request().method() === "POST",
    );
    await page.evaluate(() => {
      for (const n of [1, 2])
        setTimeout(() => {
          throw new Error(`e2e boom ${n}`);
        });
    });
    expect((await sent).status()).toBe(200);

    const log = page.getByRole("region", { name: "Error log" });
    await log.getByRole("button", { name: "Refresh" }).click();
    const row = log.getByRole("button", { name: /e2e boom/ });
    await expect(row).toContainText("×2");
    await expect(row).toContainText("Browser");
    await row.click();
    await expect(log.locator("pre").first()).toContainText("e2e boom");
    if (process.env.LAYOUT_SHOTS)
      await page.screenshot({
        path: `${process.env.LAYOUT_SHOTS}/errorlog-${viewport.width}.png`,
        fullPage: true,
      });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      viewport.width,
    );

    await log.getByRole("button", { name: "Clear" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Clear" }).click();
    await expect(log.getByText("No errors in this range.")).toBeVisible();
    await page.context().close();
  });
}

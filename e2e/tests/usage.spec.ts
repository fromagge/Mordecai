import { expect, test } from "@playwright/test";
import { loadStack } from "../lib/stack";
const stack = loadStack();

test("usage: views and controls used here show up in Settings → Usage, and can be cleared", async ({
  page,
}) => {
  await page.goto(stack.url);
  await page.locator("input[type=password]").fill(stack.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByPlaceholder("Filter chats…")).toBeVisible();
  await page.getByRole("radio", { name: "Tree", exact: true }).click();
  await page.waitForTimeout(1200);
  await page.goto(stack.url + "/settings"); // what the overview left behind is sent from here

  const usage = page.getByRole("region", { name: "Usage" });
  await expect(usage.getByRole("heading", { name: "Usage" })).toBeVisible();
  const views = usage.locator("table").first();
  await expect(views.getByRole("cell", { name: "overview", exact: true })).toBeVisible();
  await expect(usage.getByText(/overview · .*Tree/).first()).toBeVisible();
  await expect(usage.getByText("Not opened in this range")).toBeVisible();

  await usage.getByRole("button", { name: "Clear" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Clear" }).click();
  await expect(usage.getByText(/Nothing recorded in this range yet/)).toBeVisible();
});

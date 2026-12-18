import { test, expect } from "@playwright/test";
import { experience, stack, fits } from "../lib/experience";

test("GitHub opens on my PRs and leads to the PR page", async ({ page }) => {
  const f = await experience(page);
  try {
    await page.goto(stack.url + "/g/" + f.project.id);
    await expect(page.getByRole("tab", { name: /Team/ })).toHaveCount(0);
    await expect(page.getByRole("tab", { name: /Mine/ })).toHaveAttribute("aria-selected", "true");
    await fits(page);
    await page.getByRole("link", { name: "Mobile release", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Mobile release #42" })).toBeVisible();
    await expect(page.getByText("Release description", { exact: true })).toBeVisible();
    await fits(page);
  } finally {
    await f.cleanup();
  }
});

test("Jira board, backlog and backlog search preserve issue navigation", async ({ page }) => {
  const f = await experience(page);
  try {
    await page.goto(stack.url + "/j/" + f.project.id);
    await expect(page.getByRole("button", { name: "Sprint", exact: true })).toContainText(
      "Release sprint",
    );
    await expect(page.getByRole("button", { name: /Ship the mobile release/ })).toBeVisible();
    await fits(page);
    await page.getByRole("radio", { name: "Backlog", exact: true }).click();
    await expect(page.getByRole("button", { name: /Plan the next release/ })).toBeVisible();
    await fits(page);
    await expect(page.getByRole("radio", { name: "Search", exact: true })).toHaveCount(0);
    await page.getByRole("textbox", { name: "Search backlog", exact: true }).fill("ship release");
    await expect(page.getByRole("button", { name: /Plan the next release/ })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Ship the mobile release/ })).toBeVisible();
    await fits(page);
    await page.getByRole("button", { name: /Ship the mobile release/ }).click();
    await expect(
      page.getByRole("heading", { name: "Ship the mobile release" }).filter({ visible: true }),
    ).toBeVisible();
    await fits(page);
  } finally {
    await f.cleanup();
  }
});

test("Settings reports waiting node updates and the mocked VPN switch toggles", async ({
  page,
}) => {
  const f = await experience(page);
  try {
    await page.goto(stack.url + "/settings");
    await expect(page.getByText("Update waiting · a terminal or chat is busy")).toHaveCount(2);
    await fits(page);
    await page.goto(stack.url + "/p/" + f.project.id);
    const vpn = page.getByRole("switch", { name: /Test VPN/ });
    await expect(vpn).toHaveAttribute("aria-checked", "false");
    await vpn.click();
    await expect(vpn).toHaveAttribute("aria-checked", "true");
    await vpn.click();
    await expect(vpn).toHaveAttribute("aria-checked", "false");
    expect(f.calls).toContain("vpn.up");
    expect(f.calls).toContain("vpn.down");
    await fits(page);
  } finally {
    await f.cleanup();
  }
});

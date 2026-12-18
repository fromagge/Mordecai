import { test, expect } from "@playwright/test";
import { experience, stack, fits, target } from "../lib/experience";

test("every screen fits touch viewports and project sections remain reachable", async ({
  page,
}) => {
  const f = await experience(page);
  try {
    for (const [path, ready] of [
      ["/", "Metrics dashboard"],
      ["/p/" + f.project.id, "Project sections"],
      ["/p/" + f.project.id + "/workstreams", "Project sections"],
      ["/p/" + f.project.id + "/memory", "Project sections"],
      ["/p/" + f.project.id + "/settings", "Project sections"],
    ]) {
      await page.goto(stack.url + path);
      await expect(
        page.getByRole(path === "/" ? "region" : "navigation", { name: ready }),
      ).toBeVisible();
      await fits(page);
    }
    const sections = page.getByRole("navigation", { name: "Project sections" });
    expect(await sections.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    for (const name of ["Overview", "Workstreams", "Memory", "Settings"]) {
      const tab = sections.getByRole("button", { name, exact: true });
      await target(tab);
      await tab.tap();
      await expect(tab).toHaveAttribute("aria-current", "page");
      await fits(page);
    }
    await sections.getByRole("button", { name: "Memory", exact: true }).tap();
    await expect(page.getByRole("heading", { name: "Memory & roles" })).toBeVisible();
    await page.getByRole("button", { name: "Notes", exact: true }).tap();
    const notes = page.getByLabel("Project notes", { exact: true });
    await notes.fill("Touch notes");
    await notes.press("End");
    await expect(notes).toHaveValue("Touch notes");
  } finally {
    await f.cleanup();
  }
});

test(
  "Slack touch channel and thread stack and composers " +
    "remain usable with reduced keyboard space",
  async ({ page }) => {
    const f = await experience(page);
    try {
      await page.goto(stack.url + "/l/" + f.project.id);
      const sidebar = page.getByRole("complementary", { name: "Slack conversations" });
      await expect(sidebar).toBeVisible();
      await expect(sidebar.getByText("⌘ / Ctrl K", { exact: true })).toBeHidden();
      const channel = sidebar.getByRole("button", { name: "release", exact: true });
      await target(channel);
      await channel.tap();
      await expect(page.getByText("Release discussion", { exact: true })).toBeVisible();
      await fits(page);
      await page.getByRole("button", { name: /1 repl/ }).tap();
      const thread = page.getByRole("complementary", { name: "Thread", exact: true });
      await expect(thread.getByText("Thread answer")).toBeVisible();
      await fits(page);
      const narrow = page.viewportSize()!.width <= 768;
      if (narrow) {
        await expect(page.getByLabel("Channel messages")).toBeHidden();
        await thread.getByRole("button", { name: "Back to conversations" }).tap();
      } else await thread.getByRole("button", { name: "Close thread" }).tap();
      const composer = page.getByLabel("Message #release", { exact: true });
      await composer.fill("Touch keyboard draft");
      const viewport = page.viewportSize()!;
      await page.setViewportSize({
        width: viewport.width,
        height: Math.floor(viewport.height * 0.6),
      });
      await composer.tap();
      await composer.press("End");
      await composer.press("!");
      await expect(composer).toHaveValue("Touch keyboard draft!");
      await expect(composer).toBeInViewport();
      await target(page.getByRole("button", { name: "Send", exact: true }));
      await fits(page);
    } finally {
      await f.cleanup();
    }
  },
);

test("chat side shell, sidebar and tab sheet open, switch and close by touch", async ({ page }) => {
  const f = await experience(page);
  try {
    const response = await page.request.post(stack.url + "/api/sessions", {
      data: { project_id: f.project.id, prompt: "mobile composer", permission_mode: "acceptEdits" },
    });
    expect(response.ok()).toBeTruthy();
    const session = await response.json();
    await page.goto(stack.url + "/s/" + session.id);
    await expect(page.getByText("Fake reply 1: mobile composer", { exact: true })).toBeVisible();
    await fits(page);
    const message = page.getByLabel("Message", { exact: true });
    await message.fill("touch followup");
    await message.press("Enter");
    await expect(message).toHaveValue("touch followup\n");
    await page.getByRole("button", { name: "Send", exact: true }).tap();
    await expect(page.getByText("Fake reply 2: touch followup", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Chat actions", exact: true }).tap();
    await page.getByRole("menuitem", { name: /^Open terminal/ }).tap();
    await expect(page.locator(".xterm")).toBeVisible();
    await fits(page);
    const back = page.getByRole("button", { name: "Back to chat", exact: true });
    if (await back.isVisible()) await back.tap();
    await page.getByRole("button", { name: "Open tabs", exact: true }).tap();
    const sheet = page.getByRole("dialog", { name: "Open tabs" });
    await expect(sheet).toBeVisible();
    await target(sheet.getByRole("button", { name: "Close", exact: true }));
    await sheet.getByRole("button", { name: "Close", exact: true }).tap();
    await expect(sheet).toHaveCount(0);
    await page.getByRole("button", { name: "Open tabs", exact: true }).tap();
    await sheet.getByRole("tab", { name: "mobile composer", exact: true }).tap();
    await expect(page).toHaveURL(new RegExp("/s/" + session.id));
    await expect(sheet).toHaveCount(0);
    await page.getByRole("button", { name: "Open sidebar", exact: true }).tap();
    await expect(page.getByRole("complementary", { name: "Sidebar", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Close sidebar", exact: true }).tap();
    await expect(page.getByRole("button", { name: "Close sidebar", exact: true })).toBeHidden();
    await fits(page);
  } finally {
    await f.cleanup();
  }
});

test(
  "login, workstream, full ticket and draft screens " + "fit and expose touch sized controls",
  async ({ page }) => {
    await page.goto(stack.url + "/?mock=1&login=1");
    const password = page.locator("input[type=password]");
    await expect(password).toBeVisible();
    await target(page.getByRole("button", { name: "Sign in", exact: true }));
    await password.fill("mock");
    await password.press("Enter");
    await expect(page.getByRole("region", { name: "Metrics dashboard" })).toBeVisible();
    await fits(page);
    for (const path of ["/w/ws-st", "/k/p-win:MP-724", "/n/p-win"]) {
      await page.goto(stack.url + path + "?mock=1");
      const editor = page.getByRole("region", { name: "Editor group 1", exact: true });
      await expect(editor).toBeVisible();
      if (path.startsWith("/w/"))
        await expect(
          editor.getByRole("heading", { name: "Sample Tracker", exact: true }),
        ).toBeVisible();
      if (path.startsWith("/k/"))
        await expect(
          editor.getByRole("heading", {
            name: "Sample retention policy: auto-archive after 90 days",
            exact: true,
          }),
        ).toBeVisible();
      if (path.startsWith("/n/"))
        await expect(page.getByLabel("Message", { exact: true })).toBeVisible();
      await fits(page);
    }
  },
);

test("Overview mark as read and metrics work by touch", async ({ page }) => {
  const f = await experience(page);
  try {
    const response = await page.request.post(stack.url + "/api/sessions", {
      data: { project_id: f.project.id, prompt: "mobile read permission" },
    });
    expect(response.ok()).toBeTruthy();
    const session = await response.json();
    await expect
      .poll(
        async () =>
          (await (await page.request.get(stack.url + "/api/state")).json()).sessions.find(
            (s: any) => s.id === session.id,
          )?.pending_permissions,
      )
      .toBe(1);
    await page.goto(stack.url);
    const needs = page.getByRole("region", { name: "Needs you", exact: true });
    const row = needs.locator("li").filter({ has: page.locator(`a[href="/s/${session.id}"]`) });
    await row.getByRole("button", { name: "Mark as read", exact: true }).tap();
    const dialog = page.getByRole("dialog", { name: "Mark 1 items as read?" });
    await expect(dialog).toBeVisible();
    await target(dialog.getByRole("button", { name: "Mark as read", exact: true }));
    await dialog.getByRole("button", { name: "Mark as read", exact: true }).tap();
    await expect(row).toHaveCount(0);
    const metrics = page.getByRole("region", { name: "Metrics dashboard" });
    await metrics.getByRole("button", { name: "7 days", exact: true }).tap();
    await expect(metrics.getByRole("button", { name: "7 days", exact: true })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await metrics.getByLabel("Metrics project").selectOption(f.project.id);
    await expect(metrics.getByRole("img", { name: "Agent turns per day" })).toBeVisible();
    await fits(page);
  } finally {
    await f.cleanup();
  }
});

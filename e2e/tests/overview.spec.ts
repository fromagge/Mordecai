import { expect, test, type Page } from "@playwright/test";
import { loadStack } from "../lib/stack";
const stack = loadStack();

async function login(page: Page) {
  await page.goto(stack.url);
  await page.locator("input[type=password]").fill(stack.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByPlaceholder("Filter chats…")).toBeVisible();
}

async function send(page: Page, message: object) {
  await page.evaluate(
    (message) =>
      new Promise<void>((resolve, reject) => {
        const ws = new WebSocket(
          `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/api/ws`,
        );
        ws.onopen = () => ws.send(JSON.stringify({ ...message, id: "overview-command" }));
        ws.onerror = () => reject(new Error("websocket failed"));
        ws.onmessage = (e) => {
          const m = JSON.parse(e.data);
          if (m.id === "overview-command") {
            ws.close();
            m.ok ? resolve() : reject(new Error(m.error));
          }
        };
      }),
    message,
  );
}

test("Overview confirms reads, persists across browsers, and restores new attention", async ({
  page,
  browser,
}, testInfo) => {
  await login(page);
  const existing = await (await page.request.get(`${stack.url}/api/state`)).json();
  const cleared = await page.request.post(`${stack.url}/api/notification-reads`, {
    data: {
      items: existing.sessions
        .filter((s: any) => s.attention_seq > 0)
        .map((s: any) => ({ id: s.id, seq: s.attention_seq })),
    },
  });
  expect(cleared.ok()).toBeTruthy();
  const p = await (
    await page.request.post(`${stack.url}/api/projects`, {
      data: {
        name: "Overview fixture",
        node_id: "alpha",
        default_agent: "claude",
        default_cwd: stack.work,
        auto_analyze: false,
      },
    })
  ).json();
  const create = async (prompt: string) => {
    const r = await page.request.post(`${stack.url}/api/sessions`, {
      data: { project_id: p.id, prompt },
    });
    expect(r.status()).toBe(201);
    const s = await r.json();
    await expect
      .poll(
        async () =>
          (await (await page.request.get(`${stack.url}/api/state`)).json()).sessions.find(
            (x: any) => x.id === s.id,
          )?.pending_permissions,
      )
      .toBe(1);
    return s;
  };
  const a = await create("Overview permission one");
  const b = await create("Overview permission two");
  await page.reload();
  const needs = page.getByRole("region", { name: "Needs you", exact: true });
  const row = (id: string) =>
    needs.locator("li").filter({ has: page.locator(`a[href="/s/${id}"]`) });
  await expect(row(a.id)).toBeVisible();
  await row(a.id).getByRole("button", { name: "Mark as read", exact: true }).click();
  await expect(page.getByRole("dialog")).toContainText("Mark 1 items as read?");
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(row(a.id)).toBeVisible();
  await row(a.id).getByRole("button", { name: "Mark as read", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Mark as read", exact: true }).click();
  await expect(row(a.id)).toHaveCount(0);
  const context = await browser.newContext();
  const other = await context.newPage();
  await login(other);
  await expect(
    other.getByRole("region", { name: "Needs you", exact: true }).locator(`a[href="/s/${a.id}"]`),
  ).toHaveCount(0);
  await page.reload();
  await expect(row(a.id)).toHaveCount(0);
  const stored = (await (await page.request.get(`${stack.url}/api/state`)).json()).sessions.find(
    (s: any) => s.id === a.id,
  );
  expect(stored.pending_permissions).toBe(1);
  const events = await (await page.request.get(`${stack.url}/api/sessions/${a.id}/events`)).json();
  const request = events.find((e: any) => e.event.type === "permission_request").event;
  await send(page, {
    type: "session.permission",
    session_id: a.id,
    request_id: request.request_id,
    behavior: "deny",
  });
  await expect(row(a.id)).toBeVisible();
  const attentionCount = await needs
    .getByRole("button", { name: "Mark as read", exact: true })
    .count();
  expect(attentionCount).toBeGreaterThanOrEqual(2);
  await needs.getByRole("button", { name: "Mark all as read" }).click();
  await expect(page.getByRole("dialog")).toContainText(`Mark ${attentionCount} items as read?`);
  await page.getByRole("dialog").getByRole("button", { name: "Mark as read", exact: true }).click();
  await expect(needs.getByText("Nothing waiting — all quiet.")).toBeVisible();
  await expect(
    other
      .getByRole("region", { name: "Needs you", exact: true })
      .getByText("Nothing waiting — all quiet."),
  ).toBeVisible();
  await expect(page).toHaveTitle(/^[^(]/);
  await expect(other).toHaveTitle(/^[^(]/);
  await context.close();
  await send(page, { type: "session.input", session_id: a.id, text: "Overview new permission" });
  await expect(row(a.id)).toBeVisible();
  await expect(row(b.id)).toHaveCount(0);
  await row(a.id).getByRole("button", { name: "Mark as read", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Mark as read", exact: true }).click();
  await expect(row(a.id)).toHaveCount(0);
  const dashboard = page.getByRole("region", { name: "Metrics dashboard" });
  await expect(dashboard.getByText("Chats started today")).toBeVisible();
  await expect(page.getByRole("region", { name: "Recent analyses" })).toHaveCount(0);
  await dashboard.getByRole("button", { name: "7 days", exact: true }).click();
  await expect(dashboard.getByRole("button", { name: "7 days", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await dashboard.getByLabel("Metrics project").selectOption(p.id);
  await expect(dashboard.getByRole("img", { name: "Agent turns per day" })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  const closeSidebar = page.getByRole("button", { name: "Close sidebar", exact: true });
  await expect(closeSidebar).toBeHidden();
  expect(await dashboard.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath("overview-mobile.png"), fullPage: true });
  await page.request.delete(`${stack.url}/api/projects/${p.id}`);
});

import { expect, test, type Page } from "@playwright/test";
import fs from "node:fs";
import { loadStack } from "../lib/stack";
const stack = loadStack();
const shots =
  "/tmp/scratchpad/shots-jira";
async function jira(page: Page) {
  await page.setViewportSize({ width: 1600, height: 1050 });
  await page.goto(`${stack.url}/j/p-win?mock=1&noboard`);
  const password = page.locator('input[type="password"]');
  if (await password.isVisible()) {
    await password.fill("mock");
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
  }
  // Without a board the page asks for one; this suite covers the plain ticket list.
  await page.getByRole("button", { name: "No board? List my tickets instead" }).click();
  await expect(page.getByRole("heading", { name: "Acme · Jira" })).toBeVisible();
  await expect(page.locator('tr[data-issue="MP-724"]')).toBeVisible();
}

test("a project without a board picks one and gets Board and Backlog", async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.goto(`${stack.url}/j/p-win?mock=1&noboard`);
  const picker = page.getByTestId("jira-board-picker");
  await expect(picker.getByText("Boards for the projects you work in")).toBeVisible();
  await picker.getByRole("button", { name: /Pink Cadillacs/ }).click();
  await expect(page.getByRole("radio", { name: "Backlog", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Change board" }).click();
  await expect(page.getByTestId("jira-board-picker").getByText("current")).toBeVisible();
});
test("Jira navigator, shared drawer, markdown comment, full ticket and screenshots", async ({
  page,
}) => {
  await jira(page);
  fs.mkdirSync(shots, { recursive: true });
  await page.screenshot({ path: `${shots}/list.png` });
  await page.getByRole("radio", { name: "All", exact: true }).click();
  await page.screenshot({ path: `${shots}/rail-with-icons.png` });
  await page.locator('tr[data-issue="MP-724"]').click();
  const drawer = page.getByRole("dialog", { name: "Issue MP-724" });
  await expect(drawer.getByRole("heading", { name: "Description", exact: true })).toBeVisible();
  await expect(drawer.locator("table").first()).toContainText("Network timeout");
  await expect(drawer.getByText("Story Points", { exact: true })).toBeVisible();
  await page.screenshot({ path: `${shots}/drawer.png` });
  await drawer.getByLabel("New comment").fill("**Browser-tested** comment with `code`");
  await drawer.getByLabel("New comment").press("Control+Enter");
  await expect(drawer.locator("strong").filter({ hasText: "Browser-tested" })).toBeVisible();
  await drawer.getByRole("tab", { name: /Mordecai chats/ }).click();
  await expect(drawer.getByRole("link", { name: /Retention/ }).first()).toBeVisible();
  await drawer.getByRole("tab", { name: "Knowledge", exact: true }).click();
  await expect(drawer.getByText("Nightly job archives samples", { exact: false })).toBeVisible();
  await drawer.getByRole("link", { name: "Open full page" }).click();
  await expect(page.getByRole("dialog", { name: "Issue MP-724" })).toHaveCount(0);
  await expect(
    page.getByRole("heading", {
      name: "Sample retention policy: auto-archive after 90 days",
      exact: true,
    }),
  ).toBeVisible();
  await expect(page.locator(".jira-detail table").first()).toBeVisible();
  await page.screenshot({ path: `${shots}/full-ticket.png` });
});
test("Jira board drag applies a transition and persists after refresh", async ({ page }) => {
  await jira(page);
  await page.getByRole("button", { name: "Board", exact: true }).click();
  const source = page.locator('[data-status="In Progress"] [data-issue="MP-724"]');
  const target = page.locator('[data-status="Done"]');
  await expect(source).toBeVisible();
  await source.dragTo(target, {
    sourcePosition: { x: 12, y: 12 },
    targetPosition: { x: 30, y: 45 },
  });
  await expect(target.locator('[data-issue="MP-724"]')).toBeVisible();
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(target.locator('[data-issue="MP-724"]')).toBeVisible();
  fs.mkdirSync(shots, { recursive: true });
  await page.screenshot({ path: `${shots}/board.png` });
});

test("Jira board rejects a destination without a matching transition", async ({ page }) => {
  await jira(page);
  await page.getByRole("button", { name: "Board", exact: true }).click();
  const source = page.locator('[data-status="In Progress"] [data-issue="MP-724"]');
  await source.dragTo(page.locator('[data-status="Code Review"]'), {
    sourcePosition: { x: 12, y: 12 },
    targetPosition: { x: 30, y: 45 },
  });
  await expect(
    page.getByText("No transition to Code Review is available", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(source).toBeVisible();
});

test("Jira History groups changes, orders All activity and shares the full-page view", async ({
  page,
}) => {
  await jira(page);
  await page.locator('tr[data-issue="MP-724"]').click();
  const drawer = page.getByRole("dialog", { name: "Issue MP-724" });
  await drawer.getByRole("tab", { name: "History", exact: true }).click();
  const changes = drawer.locator("[data-history-id]");
  await expect(changes).toHaveCount(5);
  await expect(changes.first()).toContainText("Dana Rivers changed the status, assignee");
  await expect(changes.first().locator("header")).toHaveCount(1);
  await expect(changes.first()).toContainText("In Progress");
  await expect(drawer.getByText("+ready", { exact: true })).toBeVisible();
  await drawer.locator("summary").filter({ hasText: "description: (text changed)" }).click();
  await expect(drawer.getByText("Updated acceptance criteria", { exact: true })).toBeVisible();
  await drawer.getByRole("button", { name: "Newest first" }).click();
  await expect(changes.first()).toHaveAttribute("data-history-id", "h-4");
  await drawer.getByRole("tab", { name: "All", exact: true }).click();
  const times = await drawer
    .locator("[data-activity-time]")
    .evaluateAll((els) => els.map((el) => Date.parse(el.getAttribute("data-activity-time") || "")));
  expect(times).toEqual([...times].sort((a, b) => a - b));
  await drawer.getByRole("tab", { name: "Work log", exact: true }).click();
  await expect(drawer.getByText("Validated retention policy and audit records.")).toBeVisible();
  await drawer.getByRole("link", { name: "Open full page" }).click();
  await page.getByRole("tab", { name: "History", exact: true }).click();
  await expect(page.locator("[data-history-id]")).toHaveCount(5);
});

test("History loads lazily through hub and node from a paginated fake Jira server", async ({
  page,
}) => {
  const { createServer } = await import("node:http");
  const { restartProc } = await import("../lib/stack");
  const path = await import("node:path");
  let calls = 0,
    fail = false;
  const entries = Array.from({ length: 103 }, (_, i) => ({
    id: String(i + 1),
    author: { displayName: "History Tester" },
    created: new Date(Date.UTC(2026, 8, 1, 0, i)).toISOString(),
    items: [
      {
        field: "status",
        fieldtype: "jira",
        from: "1",
        fromString: "To Do",
        to: "3",
        toString: `Status ${i + 1}`,
      },
      {
        field: "assignee",
        fieldtype: "jira",
        fromString: "Dana Rivers",
        toString: "Alex Morgan",
      },
    ],
  }));
  const server = createServer((req, res) => {
    const url = new URL(req.url!, "http://localhost");
    res.setHeader("Content-Type", "application/json");
    if (url.pathname.endsWith("/changelog")) {
      calls++;
      if (fail) {
        res.writeHead(503);
        res.end("private upstream error");
        return;
      }
      const start = Number(url.searchParams.get("startAt") || 0),
        max = Math.min(40, Number(url.searchParams.get("maxResults") || 100));
      res.end(
        JSON.stringify({
          total: entries.length,
          values: entries.slice(start, start + max),
        }),
      );
    } else if (url.pathname.endsWith("/comment"))
      res.end(
        JSON.stringify({
          comments: [
            {
              id: "c1",
              author: { displayName: "Dana Rivers" },
              created: "2026-09-01T00:30:30Z",
              body: "A real Jira comment",
            },
          ],
        }),
      );
    else if (url.pathname.endsWith("/transitions")) res.end('{"transitions":[]}');
    else if (url.pathname.endsWith("/field")) res.end("[]");
    else
      res.end(
        JSON.stringify({
          key: "TEST-1",
          fields: {
            summary: "History integration issue",
            status: {
              name: "In Progress",
              statusCategory: { key: "indeterminate" },
            },
            issuetype: { name: "Task" },
          },
        }),
      );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as { port: number };
  const configPath = path.join(stack.dir, "beta.toml"),
    original = fs.readFileSync(configPath, "utf8");
  const tokenPath = path.join(stack.dir, "jira-test-token");
  fs.writeFileSync(tokenPath, "fake-jira-token", { mode: 0o600 });
  let projectId = "";
  try {
    fs.writeFileSync(
      configPath,
      `${original}\n[jira]\nbase_url = "http://127.0.0.1:${address.port}"\n` +
        `email = "test@example.com"\ntoken_file = "${tokenPath}"\n`,
    );
    await restartProc(stack, "beta");
    await page.goto(stack.url);
    await page.locator('input[type="password"]').fill(stack.password);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(async () => {
      const state = await (await page.request.get(`${stack.url}/api/state`)).json();
      expect(state.nodes.find((n: any) => n.id === "beta")?.features).toContain("jira");
    }).toPass();
    const response = await page.request.post(`${stack.url}/api/projects`, {
      data: {
        name: "History integration",
        node_id: "beta",
        default_agent: "claude",
        default_cwd: stack.work,
      },
    });
    expect(response.ok()).toBeTruthy();
    projectId = (await response.json()).id;
    await page.goto(`${stack.url}/k/${encodeURIComponent(`${projectId}:TEST-1`)}`);
    await expect(page.getByRole("heading", { name: "History integration issue" })).toBeVisible();
    expect(calls).toBe(0);
    fail = true;
    await page.getByRole("tab", { name: "History", exact: true }).click();
    await expect(page.getByRole("alert")).toContainText("HTTP 503");
    fail = false;
    await page.getByRole("button", { name: "Retry", exact: true }).click();
    await expect(page.locator("[data-history-id]")).toHaveCount(100);
    await expect(page.locator("[data-history-id]").first()).toHaveAttribute(
      "data-history-id",
      "103",
    );
    await page.getByRole("button", { name: "Load more", exact: true }).click();
    await expect(page.locator("[data-history-id]")).toHaveCount(103);
    await expect(page.getByRole("button", { name: "Load more", exact: true })).toHaveCount(0);
    await expect(page.locator("[data-history-id]").last()).toHaveAttribute("data-history-id", "1");
    await page.getByRole("tab", { name: "All", exact: true }).click();
    await expect(page.getByText("A real Jira comment", { exact: true })).toBeVisible();
    const times = await page
      .locator("[data-activity-time]")
      .evaluateAll((els) =>
        els.map((el) => Date.parse(el.getAttribute("data-activity-time") || "")),
      );
    expect(times).toEqual([...times].sort((a, b) => b - a));
    await page.getByRole("button", { name: "Newest first" }).click();
    await expect(page.locator("[data-history-id]").first()).toHaveAttribute("data-history-id", "1");
  } finally {
    if (projectId) await page.request.delete(`${stack.url}/api/projects/${projectId}`);
    fs.writeFileSync(configPath, original);
    await restartProc(stack, "beta");
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

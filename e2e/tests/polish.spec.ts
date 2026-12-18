import { expect, test, type Page } from "@playwright/test";
import { loadStack } from "../lib/stack";
const stack = loadStack();

async function login(page: Page) {
  await page.goto(stack.url);
  await page.locator("input[type=password]").fill(stack.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByPlaceholder("Filter chats…")).toBeVisible();
}
async function project(page: Page, name: string) {
  const r = await page.request.post(stack.url + "/api/projects", {
    data: {
      name,
      node_id: "alpha",
      default_agent: "claude",
      default_cwd: stack.work,
      auto_analyze: false,
    },
  });
  expect(r.status()).toBe(201);
  return r.json();
}
async function chat(page: Page, projectId: string, prompt: string, workstream_id = "") {
  const r = await page.request.post(stack.url + "/api/sessions", {
    data: { project_id: projectId, prompt, workstream_id, permission_mode: "acceptEdits" },
  });
  expect(r.status()).toBe(201);
  return r.json();
}
async function all(page: Page) {
  await page.getByRole("radio", { name: "All", exact: true }).click();
}

test("history import, analysis, real timestamps and disabled process controls", async ({
  page,
}) => {
  await login(page);
  const p = await project(page, "History fixture");
  expect(
    (await page.request.post(`${stack.url}/api/projects/${p.id}/import`, { data: {} })).status(),
  ).toBe(202);
  await expect
    .poll(
      async () =>
        (await (await page.request.get(`${stack.url}/api/state`)).json()).sessions.filter(
          (s: any) => s.project_id === p.id,
        ).length,
    )
    .toBe(2);
  await expect
    .poll(
      async () =>
        (await (await page.request.get(`${stack.url}/api/state`)).json()).sessions.filter(
          (s: any) => s.project_id === p.id && s.analysis_status === "done",
        ).length,
      { timeout: 1500 },
    )
    .toBe(0);
  const ids = (await (await page.request.get(`${stack.url}/api/state`)).json()).sessions
    .filter((s: any) => s.project_id === p.id)
    .map((s: any) => s.id);
  expect(
    (
      await page.request.post(`${stack.url}/api/sessions/bulk`, {
        data: { ids, action: "analyze" },
      })
    ).ok(),
  ).toBeTruthy();
  await expect
    .poll(
      async () =>
        (await (await page.request.get(`${stack.url}/api/state`)).json()).sessions.filter(
          (s: any) => s.project_id === p.id && s.analysis_status === "done",
        ).length,
    )
    .toBe(2);
  await page.reload();
  await all(page);
  await page.getByRole("radio", { name: "Tree" }).click();
  const rail = page.locator(`[data-project="${p.id}"]`);
  await expect(rail.getByRole("link", { name: "Sample Tracker", exact: true })).toBeVisible();
  await expect(rail.getByRole("link", { name: "Shipment Tracker", exact: true })).toBeVisible();
  const state = await (await page.request.get(`${stack.url}/api/state`)).json();
  const s = state.sessions.find(
    (s: any) => s.project_id === p.id && s.cwd.endsWith("sample-tracker-svc"),
  );
  expect(s.created_at).toBe("2025-01-02T10:00:00Z");
  expect(s.updated_at).toBe("2025-01-03T12:30:00Z");
  await page.goto(`${stack.url}/s/${s.id}`);
  await expect(
    page.getByText("Transcript answer for sample-tracker-svc", { exact: true }),
  ).toBeVisible();
  await expect(page.getByLabel("imported from CLI history").first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Interrupt", exact: true })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Stop", exact: true })).toBeDisabled();
  const composer = page.getByPlaceholder("Session is sleeping — a message will resume it");
  await composer.focus();
  const context = page.getByRole("complementary", { name: "Chat context" });
  if (await context.isVisible()) await page.keyboard.press("Control+i");
  await page.keyboard.press("Control+i");
  await expect(
    page.getByText("Fixture analysis summary: imported history was analyzed.", { exact: true }),
  ).toBeVisible();
});

test("right-click delete removes a chat and its tab; bulk deletion confirms", async ({ page }) => {
  await login(page);
  const p = await project(page, "Delete fixture");
  const w = await (
    await page.request.post(`${stack.url}/api/projects/${p.id}/workstreams`, {
      data: { name: "Delete bucket" },
    })
  ).json();
  const a = await chat(page, p.id, "delete single fixture", w.id);
  const b = await chat(page, p.id, "delete bulk one", w.id);
  await chat(page, p.id, "delete bulk two", w.id);
  await page.goto(`${stack.url}/s/${a.id}`);
  await expect(page.locator(`[data-session="${a.id}"]`)).toBeVisible();
  await page.locator(`[data-session="${a.id}"]`).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Delete…", exact: true }).click();
  await page.getByRole("button", { name: "Delete chat", exact: true }).click();
  await expect(page.locator(`[data-session="${a.id}"]`)).toHaveCount(0);
  await expect(page.getByRole("tab", { name: /delete single fixture/ })).toHaveCount(0);
  // Workstream groups show in the sidebar's Tree view.
  await page.getByRole("radio", { name: "Tree", exact: true }).click();
  await page
    .locator(`[data-project="${p.id}"]`)
    .getByRole("link", { name: "Delete bucket", exact: true })
    .click({ button: "right" });
  await page.getByRole("menuitem", { name: /Delete all chats \(2\)/ }).click();
  await expect(page.getByRole("button", { name: "Delete 2 chats", exact: true })).toBeVisible();
  expect(
    (await (await page.request.get(`${stack.url}/api/state`)).json()).sessions.some(
      (s: any) => s.id === b.id,
    ),
  ).toBe(true);
  await page.getByRole("button", { name: "Delete 2 chats", exact: true }).click();
  await expect
    .poll(
      async () =>
        (await (await page.request.get(`${stack.url}/api/state`)).json()).sessions.filter(
          (s: any) => s.project_id === p.id,
        ).length,
    )
    .toBe(0);
});

test("shortcuts work from composer and terminal; open to the side splits editors", async ({
  page,
}) => {
  await login(page);
  const p = await project(page, "Keyboard fixture");
  const s = await chat(page, p.id, "keyboard fixture");
  await page.goto(`${stack.url}/s/${s.id}`);
  await page.getByPlaceholder(/^Message…/).focus();
  await page.keyboard.press("Control+`");
  const panel = page.getByRole("region", { name: "Terminal panel" });
  await expect(panel).toBeVisible();
  await panel.locator(".xterm").click();
  await page.keyboard.type("echo POLISH_$((20+3))\n");
  await expect(panel.locator(".xterm-rows")).toContainText("POLISH_23");
  const context = page.getByRole("complementary", { name: "Chat context" });
  if (await context.isVisible()) await page.keyboard.press("Control+i");
  await panel.locator(".xterm").click();
  await page.keyboard.press("Control+i");
  await expect(context).toBeVisible();
  await panel.locator(".xterm").click();
  await page.keyboard.press("Control+`");
  await expect(panel).toHaveCount(0);
  await page.getByPlaceholder(/^Message…/).focus();
  await page.keyboard.press("Control+\\");
  await expect(page.getByRole("tablist", { name: /Editor group/ })).toHaveCount(2);
  await page.getByRole("button", { name: "Close editor group", exact: true }).last().click();
  await page.locator(`[data-session="${s.id}"]`).click({ button: "right" });
  await page.getByRole("menuitem", { name: /^Open to the side/ }).click();
  await expect(page.getByRole("tablist", { name: /Editor group/ })).toHaveCount(2);
});

test("a note from chat A is injected into chat B's next turn", async ({ page }) => {
  await login(page);
  const p = await project(page, "Board fixture");
  const a = await chat(page, p.id, "board author");
  const b = await chat(page, p.id, "board recipient");
  expect(
    (
      await page.request.post(`${stack.url}/api/projects/${p.id}/board`, {
        data: {
          author_session_id: a.id,
          target_session_id: b.id,
          body_md: "POLISH-NOTE: reuse the existing parser",
        },
      })
    ).status(),
  ).toBe(201);
  await page.goto(`${stack.url}/s/${b.id}`);
  await expect(page.getByText("Fake reply 1: board recipient", { exact: true })).toBeVisible();
  const box = page.getByPlaceholder(/^Message…/);
  await box.fill("use that note");
  await box.press("Enter");
  await expect(page.getByText(/Fake reply 2:.*switchboard-context/s)).toBeVisible();
  await expect(page.getByText(/POLISH-NOTE: reuse the existing parser/).first()).toBeVisible();
});

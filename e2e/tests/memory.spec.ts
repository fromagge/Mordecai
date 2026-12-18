import { expect, test, type Page } from "@playwright/test";
import { loadStack } from "../lib/stack";
import fs from "node:fs";
import path from "node:path";
const stack = loadStack();
async function login(page: Page) {
  await page.goto(stack.url);
  await page.locator("input[type=password]").fill(stack.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByPlaceholder("Filter chats…")).toBeVisible();
}
test("memory editing, disabled state, role defaults and actual CLI injection", async ({ page }) => {
  await login(page);
  const project = await (
    await page.request.post(`${stack.url}/api/projects`, {
      data: {
        name: "Memory fixture",
        node_id: "alpha",
        default_agent: "claude",
        default_cwd: stack.work,
        auto_analyze: false,
      },
    })
  ).json();
  const ws = await (
    await page.request.post(`${stack.url}/api/projects/${project.id}/workstreams`, {
      data: { name: "Memory service", match_paths: [stack.work] },
    })
  ).json();
  await page.goto(`${stack.url}/p/${project.id}`);
  await page
    .getByRole("navigation", { name: "Project sections" })
    .getByRole("button", { name: "Memory", exact: true })
    .click();
  await expect(page).toHaveURL(`${stack.url}/p/${project.id}/memory`);
  await expect(page.getByRole("link", { name: "Memory", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Agent memory/ })).toHaveAttribute(
    "aria-expanded",
    "false",
  );
  await page.getByRole("button", { name: "Notes", exact: true }).click();
  await page
    .getByLabel("Project notes", { exact: true })
    .fill("Memory fixture shared conventions.");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: /^Memories ·/ }).click();
  await page.getByRole("button", { name: "Add memory", exact: true }).click();
  await page.getByLabel("Memory title", { exact: true }).fill("Never wait silently");
  await page
    .getByLabel("Memory body", { exact: true })
    .fill("Report blockers and progress before waiting.");
  await page.getByLabel("Memory kind", { exact: true }).selectOption("rule");
  await page.getByRole("button", { name: "Save memory", exact: true }).click();
  let card = page.getByTestId("memory-card").filter({ hasText: "Never wait silently" });
  await expect(card).toBeVisible();
  await card.getByRole("button", { name: "Edit Never wait silently", exact: true }).click();
  await page
    .getByLabel("Memory body", { exact: true })
    .fill("Report blockers and meaningful progress before waiting.");
  await page.getByRole("button", { name: "Preview", exact: true }).click();
  await expect(
    page.getByText("Report blockers and meaningful progress before waiting.", {
      exact: true,
    }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Save memory", exact: true }).click();
  card = page.getByTestId("memory-card").filter({ hasText: "Never wait silently" });
  await card.getByRole("switch", { name: "Enable Never wait silently" }).uncheck();
  await expect(card).toHaveCount(0);
  await page.getByLabel("Show disabled").check();
  await expect(card.getByRole("switch")).not.toBeChecked();
  await card.getByRole("switch").check();
  await page.getByRole("button", { name: /^roles ·/i }).click();
  await page.getByRole("button", { name: "New role", exact: true }).click();
  await page.getByLabel("Role name", { exact: true }).fill("Fixture investigator");
  await page
    .getByLabel("Role description", { exact: true })
    .fill("Investigate using evidence and concise updates.");
  await page
    .getByLabel("Role instructions", { exact: true })
    .fill("Establish a timeline and inspect existing patterns.");
  await page.getByRole("button", { name: "Memory service", exact: true }).click();
  await page.getByRole("button", { name: "Save role", exact: true }).click();
  await expect(
    page.getByTestId("role-card").filter({ hasText: "Fixture investigator" }),
  ).toContainText("Default · Memory service");
  expect(
    (
      await page.request.patch(`${stack.url}/api/projects/${project.id}`, {
        data: { default_permission_mode: "acceptEdits" },
      })
    ).ok(),
  ).toBeTruthy();
  await page.goto(`${stack.url}/w/${ws.id}`);
  await page.locator("header").getByRole("button", { name: "New chat", exact: true }).click();
  const box = page.getByLabel("Message", { exact: true });
  await expect(box).toBeVisible();
  await box.fill("Investigate the memory fixture");
  await box.press("Enter");
  await expect(page).toHaveURL(/\/s\//);
  const sessionId = page.url().split("/s/")[1];
  await expect
    .poll(async () => {
      const events = await (
        await page.request.get(`${stack.url}/api/sessions/${sessionId}/events`)
      ).json();
      return events.some(
        (e: any) =>
          e.event.type === "system" &&
          e.event.subtype === "init" &&
          e.event.argv?.some(
            (arg: string) =>
              arg.includes("Memory fixture shared conventions.") &&
              arg.includes("Establish a timeline") &&
              arg.includes("Report blockers and meaningful progress"),
          ),
      );
    })
    .toBe(true);
  await expect(page.getByText(/ · 1 memory$/).first()).toBeVisible();
  await expect(page.getByRole("button", { name: /Role: / })).toBeVisible();
  const context = page.getByRole("complementary", { name: "Chat context" });
  if (
    (await page
      .getByRole("button", { name: "Toggle context panel" })
      .getAttribute("aria-pressed")) === "false"
  )
    await page.getByRole("button", { name: "Toggle context panel" }).click();
  await expect(context.getByText("Memory", { exact: true })).toBeVisible();
  await context.getByText("Memory", { exact: true }).click();
  await expect(context.getByRole("button", { name: /Role: / })).toBeVisible();
  await expect(context.getByRole("button", { name: "Role: Fixture investigator" })).toBeVisible();
  await expect(
    context.getByRole("link", { name: "Never wait silently", exact: true }),
  ).toBeVisible();
  const memoryLink = context.getByRole("link", { name: "Never wait silently", exact: true });
  await expect(memoryLink).toHaveAttribute("href", new RegExp(`/p/${project.id}/memory#memory-`));
  await memoryLink.click();
  await expect(
    page.getByTestId("memory-card").filter({ hasText: "Never wait silently" }),
  ).toBeVisible();
  await page.goBack();
  await expect(context).toBeVisible();
  await context.getByText("Memory", { exact: true }).click();
  await context.getByRole("button", { name: "Exclude Never wait silently", exact: true }).click();
  await page.getByRole("button", { name: "Confirm", exact: true }).click();
  await expect(context.getByRole("link", { name: "Never wait silently", exact: true })).toHaveCount(
    0,
  );
});

test("memory mock screens", async ({ page }) => {
  const dir =
    "/tmp/claude-1000/-home-user/96e42891-5a7a-42e1-ae92-b6cd9f01b84a/" +
    "scratchpad/shots-memory";
  fs.mkdirSync(dir, { recursive: true });
  await page.setViewportSize({ width: 1500, height: 1050 });
  await page.goto(`${stack.url}/p/p-win/memory?mock=1`);
  await expect(page.getByRole("heading", { name: "Memory & roles", exact: true })).toBeVisible();
  await page.getByLabel("Filter scope").selectOption("all");
  await expect(page.getByTestId("memory-card")).toHaveCount(6);
  await page.screenshot({
    path: path.join(dir, "memory-all.png"),
    fullPage: true,
  });
  await page.getByLabel("Filter scope").selectOption("ws-cp");
  await expect(page.getByTestId("memory-card")).toContainText("Scope fixes to the named service");
  await page.screenshot({
    path: path.join(dir, "memory-construction-portal.png"),
    fullPage: true,
  });
  await page.getByRole("button", { name: /^roles ·/i }).click();
  await expect(page.getByTestId("role-card")).toHaveCount(4);
  await page.screenshot({ path: path.join(dir, "roles.png"), fullPage: true });
  await page.getByRole("button", { name: "Generate from chats", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "claude-team paused" })).toBeVisible();
  await page.screenshot({
    path: path.join(dir, "memory-paused.png"),
    fullPage: true,
  });
  await page.goto(`${stack.url}/s/w1?mock=1`);
  const context = page.getByRole("complementary", { name: "Chat context" });
  if (
    (await page
      .getByRole("button", { name: "Toggle context panel" })
      .getAttribute("aria-pressed")) === "false"
  )
    await page.getByRole("button", { name: "Toggle context panel" }).click();
  await expect(context.getByText("Memory", { exact: true })).toBeVisible();
  await page.screenshot({
    path: path.join(dir, "chat-context.png"),
    fullPage: true,
  });
});

test("memory budgets, sibling CLI imports, promotion and latest job display", async ({ page }) => {
  await login(page);
  const post = async (url: string, data: unknown = {}) => {
    const r = await page.request.post(stack.url + url, { data });
    expect(r.ok(), await r.text()).toBe(true);
    return r.json();
  };
  const root = path.join(stack.work, "budget-repos");
  const repo = path.join(root, "construction-portal-svc");
  const ui = path.join(root, "construction-portal-ui");
  for (const dir of [repo, ui, path.join(root, "construction-portal-e2e")])
    fs.mkdirSync(path.join(dir, ".git"), { recursive: true });
  const memdir = path.join(
    stack.dir,
    "claude-fixture",
    "projects",
    ui.replaceAll("/", "-"),
    "memory",
  );
  fs.mkdirSync(memdir, { recursive: true });
  fs.writeFileSync(
    path.join(memdir, "preference.md"),
    "---\nname: attribution-slug\ndescription: Commit attribution preference\n" +
      "type: user\n---\nUse no Claude co-author trailer in commits.",
  );
  fs.writeFileSync(path.join(ui, "CLAUDE.md"), "Use make check.");
  const p = await post("/api/projects", {
    name: "Budget fixture",
    node_id: "alpha",
    default_agent: "claude",
    default_cwd: root,
    import_roots: [root],
    auto_analyze: false,
  });
  const w = await post(`/api/projects/${p.id}/workstreams`, {
    name: "Construction Portal",
    match_paths: [repo],
  });
  const waitJob = async (id: string) => {
    await expect
      .poll(async () => {
        const jobs = await (await page.request.get(stack.url + "/api/jobs")).json();
        return jobs.find((j: any) => j.id === id)?.status;
      })
      .toBe("done");
  };
  for (let i = 0; i < 2; i++)
    await waitJob((await post(`/api/projects/${p.id}/memory/import-cli`)).id);
  let ms = await (await page.request.get(stack.url + `/api/projects/${p.id}/memory`)).json();
  expect(ms.find((m: any) => m.cli_name === "attribution-slug")).toMatchObject({
    title: "Commit attribution preference",
    scope: "workstream",
    workstream_id: w.id,
  });
  expect(ms.some((m: any) => m.title === "CLAUDE.md · construction-portal-ui")).toBe(true);
  const imported = ms.find((m: any) => m.cli_name === "attribution-slug");
  await page.request.patch(stack.url + `/api/memory/${imported.id}`, {
    data: { title: "My edited CLI title" },
  });
  await waitJob((await post(`/api/projects/${p.id}/memory/import-cli`)).id);
  ms = await (await page.request.get(stack.url + `/api/projects/${p.id}/memory`)).json();
  expect(ms.find((m: any) => m.id === imported.id).title).toBe("My edited CLI title");
  await waitJob((await post(`/api/projects/${p.id}/memory/generate`)).id);
  ms = await (await page.request.get(stack.url + `/api/projects/${p.id}/memory`)).json();
  expect(
    ms.some(
      (m: any) =>
        m.scope === "project" &&
        m.kind === "preference" &&
        m.body_md.includes("no Claude co-author trailer"),
    ),
  ).toBe(true);
  expect(ms.some((m: any) => m.scope === "workstream" && m.cli_name === "attribution-slug")).toBe(
    true,
  );
  await page.goto(`${stack.url}/m/${p.id}`);
  await expect(page.getByRole("status").filter({ hasText: "CLI memory" })).toHaveCount(1);
  await page.clock.install();
  await page.clock.fastForward(61000);
  await expect(page.getByRole("status").filter({ hasText: "CLI memory" })).toHaveCount(0);
  for (let i = 0; i < 15; i++)
    await post(`/api/projects/${p.id}/memory`, {
      title: `Project evidence ${i}`,
      body_md: `Evidence ${i}. `.repeat(300),
    });
  const chat = await post("/api/sessions", {
    project_id: p.id,
    node_id: "alpha",
    agent: "claude",
    cwd: repo,
    workstream_id: w.id,
    prompt: "Budget check",
    permission_mode: "acceptEdits",
  });
  for (let i = 0; i < 8; i++)
    await post(`/api/projects/${p.id}/memory`, {
      scope: "chat",
      session_id: chat.id,
      title: `Chat evidence ${i}`,
      body_md: `Chat finding ${i}. `.repeat(300),
    });
  await post(`/api/projects/${p.id}/memory`, {
    scope: "chat",
    session_id: chat.id,
    title: "Never add trailers",
    body_md: "Never add trailers. Keep commits concise.",
  });
  const preview = await (
    await page.request.get(stack.url + `/api/sessions/${chat.id}/injected`)
  ).json();
  expect(preview.bytes).toBeLessThanOrEqual(10000);
  expect(preview.scopes.every((g: any) => g.included > 0)).toBe(true);
  expect(preview.scopes[0].omitted).toBeGreaterThan(0);
  await page.goto(`${stack.url}/s/${chat.id}`);
  if (
    (await page
      .getByRole("button", { name: "Toggle context panel" })
      .getAttribute("aria-pressed")) === "false"
  )
    await page.getByRole("button", { name: "Toggle context panel" }).click();
  const context = page.getByRole("complementary", { name: "Chat context" });
  await context.getByText("Memory", { exact: true }).click();
  await expect(context.getByText(/\d+ more left out for size/)).toBeVisible();
  await expect(
    context.getByText("Never add trailers. Keep commits concise.", { exact: true }),
  ).toBeVisible();
  await expect(
    context.locator("p.text-zinc-300").filter({ hasText: /^Never add trailers$/ }),
  ).toHaveCount(0);
  await page.goto(`${stack.url}/m/${p.id}`);
  await page.getByLabel("Filter scope").selectOption("chats");
  const card = page
    .getByTestId("memory-card")
    .filter({ hasText: "Never add trailers. Keep commits concise." });
  await expect(card).toBeVisible();
  await expect(card.getByRole("heading", { name: "Never add trailers", exact: true })).toHaveCount(
    0,
  );
});

test("project memory restores legacy tabs and links, supports history and fits mobile", async ({
  page,
}) => {
  await page.goto(`${stack.url}/?mock=1`);
  await page.evaluate(() => {
    localStorage.setItem(
      "sw.layout",
      JSON.stringify({
        groups: [
          {
            tabs: [
              { kind: "project", id: "p-win" },
              { kind: "memory", id: "p-win" },
            ],
            active: "memory:p-win",
          },
        ],
        focus: 0,
        ratio: 0.5,
      }),
    );
    localStorage.setItem(
      "sw.layouts",
      JSON.stringify({
        "p-win": {
          groups: [
            {
              tabs: [
                { kind: "project", id: "p-win" },
                { kind: "memory", id: "p-win" },
              ],
              active: "memory:p-win",
            },
          ],
          focus: 0,
          ratio: 0.5,
        },
      }),
    );
    localStorage.setItem("sw.curProject", "p-win");
  });
  await page.goto(`${stack.url}/m/p-win?mock=1#memory-p-win-memory-0`);
  await expect(page).toHaveURL(`${stack.url}/p/p-win/memory?mock=1#memory-p-win-memory-0`);
  const sections = page.getByRole("navigation", { name: "Project sections" });
  await expect(sections.getByRole("button", { name: "Memory", exact: true })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect
    .poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("sw.layout")!).groups[0].tabs))
    .toEqual([{ kind: "project", id: "p-win", section: "memory" }]);
  await sections.getByRole("button", { name: "Workstreams", exact: true }).click();
  await expect(page).toHaveURL(`${stack.url}/p/p-win/workstreams`);
  await page.goBack();
  await expect(page.getByRole("heading", { name: "Memory & roles", exact: true })).toBeVisible();
  await page.reload();
  await expect(sections.getByRole("button", { name: "Memory", exact: true })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(page.locator("#memory-p-win-memory-0")).toBeVisible();
  await page.getByRole("button", { name: "Split editor right", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Memory & roles", exact: true })).toHaveCount(2);
  const left = page.getByRole("region", { name: "Editor group 1", exact: true });
  const right = page.getByRole("region", { name: "Editor group 2", exact: true });
  await left
    .getByRole("navigation", { name: "Project sections" })
    .getByRole("button", { name: "Settings", exact: true })
    .click();
  await expect(page).toHaveURL(`${stack.url}/p/p-win/settings`);
  await expect(right.getByRole("heading", { name: "Memory & roles", exact: true })).toBeVisible();
  await right.getByRole("heading", { name: "Memory & roles", exact: true }).click();
  await expect(page).toHaveURL(`${stack.url}/p/p-win/memory`);
  await left.getByRole("button", { name: "Close editor group", exact: true }).click();
  await page.getByRole("button", { name: "Notes", exact: true }).click();
  await expect(page.getByLabel("Project notes", { exact: true })).toBeVisible();
  await page.setViewportSize({ width: 375, height: 812 });
  await expect(sections).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    .toBe(true);
  await expect
    .poll(() => page.getByTestId("project-page").evaluate((el) => el.scrollWidth <= el.clientWidth))
    .toBe(true);
  await sections.getByRole("button", { name: "Settings", exact: true }).click();
  await expect(page).toHaveURL(`${stack.url}/p/p-win/settings`);
  await expect(page.getByRole("button", { name: "Default model", exact: true })).toBeVisible();
});

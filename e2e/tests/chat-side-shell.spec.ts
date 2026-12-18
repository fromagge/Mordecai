import { expect, test, type Page } from "@playwright/test";
import { loadStack } from "../lib/stack";

const stack = loadStack();

async function setup(page: Page) {
  await page.goto(stack.url);
  await page.locator("input[type=password]").fill(stack.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByPlaceholder("Filter chats…")).toBeAttached();
  const p = await (
    await page.request.post(`${stack.url}/api/projects`, {
      data: {
        name: "Side shell",
        node_id: "alpha",
        default_agent: "claude",
        default_cwd: stack.work,
        auto_analyze: false,
      },
    })
  ).json();
  const cwd = `${stack.work}/sample-tracker-svc`;
  const s = await (
    await page.request.post(`${stack.url}/api/sessions`, {
      data: { project_id: p.id, cwd, prompt: "side shell fixture", permission_mode: "acceptEdits" },
    })
  ).json();
  await page.request.patch(`${stack.url}/api/projects/${p.id}`, { data: { node_id: "beta" } });
  await page.goto(`${stack.url}/s/${s.id}`);
  await expect(page.getByText("Fake reply 1: side shell fixture", { exact: true })).toBeVisible();
  return { p, s, cwd };
}

const groups = (page: Page) => page.getByRole("region", { name: /^Editor group/ });
const state = async (page: Page) => (await page.request.get(`${stack.url}/api/state`)).json();

test("chat shell splits, reuses, resizes, survives reload and ends on pane close", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  const { p, s, cwd } = await setup(page);
  await page.getByRole("button", { name: "Open shell beside", exact: true }).click();
  await expect(groups(page)).toHaveCount(2);
  await expect(
    groups(page).first().getByText("Fake reply 1: side shell fixture", { exact: true }),
  ).toBeVisible();
  await expect(groups(page).last().locator(".xterm")).toBeVisible();
  await expect
    .poll(
      async () =>
        (await state(page)).terminals.filter(
          (t: any) => t.project_id === p.id && t.status === "open",
        ).length,
    )
    .toBe(1);
  const term = (await state(page)).terminals.find((t: any) => t.project_id === p.id);
  expect(term.node_id).toBe(s.node_id);
  expect(term.cwd).toBe(cwd);
  await page.getByRole("button", { name: "Open shell beside", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/t/${term.id}$`));
  await page.keyboard.type("echo SIDE_$((30+2))\n");
  await expect(groups(page).last().locator(".xterm-rows")).toContainText("SIDE_32");
  const divider = page.getByRole("separator", { name: "Resize editor groups" });
  const box = (await divider.boundingBox())!;
  await page.mouse.move(box.x, box.y + 100);
  await page.mouse.down();
  await page.mouse.move(box.x - 100, box.y + 100);
  await page.mouse.up();
  const ratio = await page.evaluate(() => JSON.parse(localStorage.getItem("sw.layout")!).ratio);
  expect(ratio).toBeLessThan(0.5);
  await page.reload();
  await expect(groups(page)).toHaveCount(2);
  await expect(groups(page).last().locator(".xterm")).toBeVisible();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("sw.layout")!).ratio)).toBe(
    ratio,
  );
  await page.getByRole("button", { name: "Open shell beside", exact: true }).click();
  expect((await state(page)).terminals.filter((t: any) => t.project_id === p.id)).toHaveLength(1);
  await groups(page)
    .last()
    .getByRole("button", { name: "Close editor group", exact: true })
    .click();
  await expect(groups(page)).toHaveCount(1);
  await expect
    .poll(async () => (await state(page)).terminals.some((t: any) => t.id === term.id))
    .toBe(false);
  await page.getByRole("button", { name: "Chat actions", exact: true }).click();
  await page.getByRole("menuitem", { name: /^Open shell beside/ }).click();
  await expect(groups(page)).toHaveCount(2);
  await groups(page).first().getByRole("button", { name: "Close tab", exact: true }).click();
  await expect(groups(page)).toHaveCount(1);
  await expect(page.locator(".xterm")).toBeVisible();
  expect(
    (await state(page)).terminals.filter((t: any) => t.project_id === p.id && t.status === "open"),
  ).toHaveLength(1);
});

test("side shell shortcut reuses an existing split and toggles from xterm", async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await setup(page);
  await page.keyboard.press("Control+\\");
  await expect(groups(page)).toHaveCount(2);
  await groups(page).last().getByRole("button", { name: "Open shell beside", exact: true }).click();
  await expect(groups(page)).toHaveCount(2);
  await expect(groups(page).first().locator(".xterm")).toBeVisible();
  await page.keyboard.press("Control+Shift+Backquote");
  await expect(page.locator(".xterm")).toHaveCount(0);
  await page.keyboard.press("Control+k");
  await page.getByPlaceholder("Switch tab, new chat…").fill("toggle shell beside");
  await page.getByPlaceholder("Switch tab, new chat…").press("Enter");
  await expect(page.locator(".xterm")).toBeVisible();
});

test("mobile side shell is a full screen tab with a quick return to chat", async ({ page }) => {
  await page.setViewportSize({ width: 768, height: 900 });
  const { p } = await setup(page);
  await page.getByRole("button", { name: "Chat actions", exact: true }).click();
  await page.getByRole("menuitem", { name: /^Open terminal/ }).click();
  await expect(groups(page)).toHaveCount(1);
  await expect(page.locator(".xterm")).toBeVisible();
  await expect(page.getByRole("separator", { name: "Resize editor groups" })).toHaveCount(0);
  await page.getByRole("button", { name: "Back to chat", exact: true }).click();
  await expect(page.getByText("Fake reply 1: side shell fixture", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Chat actions", exact: true }).click();
  await page.getByRole("menuitem", { name: /^Open terminal/ }).click();
  await expect(page.locator(".xterm")).toBeVisible();
  expect((await state(page)).terminals.filter((t: any) => t.project_id === p.id)).toHaveLength(1);
  await page.reload();
  await expect(page.getByRole("button", { name: "Back to chat", exact: true })).toBeVisible();
});

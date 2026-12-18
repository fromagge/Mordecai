import { expect, test, type Locator, type Page } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { loadStack, restartProc, startProc, stopProc } from "../lib/stack";

const stack = loadStack();
const PROJECT = "E2E Project";
const NOTES = "E2E-NOTES-MARKER: always answer politely.";

test.describe.configure({ mode: "serial" });

async function login(page: Page) {
  await page.goto(stack.url);
  await page.locator("input[type=password]").fill(stack.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByPlaceholder("Filter chats…")).toBeVisible();
}

const field = (scope: Page | Locator, label: string) =>
  scope.locator(`div:has(> label:text-is("${label}")) > :is(input, select, textarea)`);

const projectLink = (page: Page) => page.locator("nav").getByRole("link", { name: PROJECT });
// The project's node dot sits inside its sidebar link (title "online"/"offline" or the host's
// state).
const nodeDot = (page: Page) => projectLink(page).locator("span[title]").first();
const projectNav = (page: Page) =>
  page
    .locator("[data-project]")
    .filter({ has: page.getByRole("link", { name: new RegExp(`^${PROJECT}\\b`) }) });

async function newChat(page: Page, prompt: string, opts: { perm?: string; inject?: boolean } = {}) {
  if (opts.perm !== undefined || opts.inject !== undefined) {
    const p = (await (await page.request.get(`${stack.url}/api/state`)).json()).projects.find(
      (x: any) => x.name === PROJECT,
    );
    const s = await (
      await page.request.post(`${stack.url}/api/sessions`, {
        data: { project_id: p.id, prompt, permission_mode: opts.perm, inject_notes: opts.inject },
      })
    ).json();
    await page.goto(`${stack.url}/s/${s.id}`);
    return;
  }
  // The row's New chat button shows on hover.
  await projectLink(page).hover();
  await projectNav(page).getByRole("button", { name: "New chat", exact: true }).first().click();
  const box = page.getByLabel("Message", { exact: true });
  await expect(box).toBeVisible();
  await box.fill(prompt);
  await box.press("Enter");
  await expect(page).toHaveURL(/\/s\/.+/);
}

const sessionId = (page: Page) => page.url().match(/\/s\/([^/?#]+)/)![1];

async function expectTurn(page: Page, n: number, prompt: string) {
  await expect(page.getByText(`Fake reply ${n}: ${prompt}`)).toBeVisible();
  await expect(page.getByText(`fake-${n}.txt`).first()).toBeVisible();
  await expect(page.getByText(`hello from turn ${n}`)).toBeVisible();
  await expect(page.getByText("$0.0123").nth(n - 1)).toBeVisible();
}

test("login rejects a wrong password, accepts the right one", async ({ page }) => {
  await page.goto(stack.url);
  await page.locator("input[type=password]").fill("nope");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText("Wrong password")).toBeVisible();
  await login(page);
  await expect(page.getByRole("link", { name: "Overview" }).first()).toBeVisible();
  await expect(page.getByTitle("Reconnecting…")).toHaveCount(0);
});

test("create a project via Settings", async ({ page }) => {
  await login(page);
  await page.getByRole("link", { name: "Settings" }).click();
  await expect(page.getByText("Claude", { exact: true })).toHaveCount(2);
  await page.getByRole("button", { name: "New project" }).click();
  const form = page
    .locator("div.space-y-3")
    .filter({ has: page.getByRole("button", { name: "Save" }) });
  await field(form, "Name").fill(PROJECT);
  await field(form, "Node").selectOption("alpha");
  await field(form, "Default agent").selectOption("claude");
  await field(form, "Default working directory").fill(stack.work);
  await form.getByRole("button", { name: "Save" }).click();
  await expect(projectLink(page)).toBeVisible();
  await expect(nodeDot(page)).toHaveAttribute("title", /online/);
  const p = (await (await page.request.get(`${stack.url}/api/state`)).json()).projects.find(
    (x: any) => x.name === PROJECT,
  );
  expect(
    (
      await page.request.patch(`${stack.url}/api/projects/${p.id}`, {
        data: { default_permission_mode: "acceptEdits" },
      })
    ).ok(),
  ).toBeTruthy();
});

let firstChat = "";
test("new chat shows assistant text, Write diff card and result footer; follow-up works", async ({
  page,
}) => {
  await login(page);
  await newChat(page, "first prompt e2e");
  firstChat = page.url();
  await expectTurn(page, 1, "first prompt e2e");
  expect(fs.existsSync(path.join(stack.work, "fake-1.txt"))).toBe(true);

  const box = page.getByPlaceholder(/^Message…/);
  await box.fill("second message");
  await box.press("Enter");
  await expectTurn(page, 2, "second message");
});

test("reload keeps history", async ({ page }) => {
  await login(page);
  await page.goto(firstChat);
  await expectTurn(page, 1, "first prompt e2e");
  await expectTurn(page, 2, "second message");
  await page.reload();
  await expectTurn(page, 1, "first prompt e2e");
  await expectTurn(page, 2, "second message");
});

test("hub restart keeps login and history", async ({ page }) => {
  await login(page);
  await page.goto(firstChat);
  await expectTurn(page, 2, "second message");
  await restartProc(stack, "hub");
  await expect(async () => {
    expect((await page.request.get(stack.url + "/api/state")).status()).toBe(200);
  }).toPass({ timeout: 20_000 });
  await page.goto(firstChat);
  await expect(page.locator("input[type=password]")).toHaveCount(0);
  await expectTurn(page, 1, "first prompt e2e");
  await expectTurn(page, 2, "second message");
  await expect(nodeDot(page)).toHaveAttribute("title", /online/, { timeout: 20_000 });
});

test("terminal: run a command, close removes it", async ({ page }) => {
  await login(page);
  await projectLink(page).click();
  await page.locator("main").getByRole("button", { name: "New terminal" }).click();
  await expect(page).toHaveURL(/\/t\/.+/);
  const terminalID = page.url().split("/t/")[1];
  const screen = page.locator(".xterm");
  await expect(screen).toBeVisible();
  await screen.click();
  await page.keyboard.type("echo E2E_$((1+1))\n");
  await expect(page.locator(".xterm-rows")).toContainText("E2E_2");

  await page.getByRole("button", { name: "Close terminal" }).click();
  await expect
    .poll(async () =>
      (await (await page.request.get(stack.url + "/api/state")).json()).terminals.some(
        (t: any) => t.id === terminalID,
      ),
    )
    .toBe(false);
  await expect(page.locator("nav").locator(`a[href="/t/${terminalID}"]`)).toHaveCount(0);
  await page.reload();
  await expect(page.locator("nav").locator(`a[href="/t/${terminalID}"]`)).toHaveCount(0);
});

test("a terminal whose shell exits disappears without a reload", async ({ page }) => {
  await login(page);
  await projectLink(page).click();
  await page.locator("main").getByRole("button", { name: "New terminal" }).click();
  await expect(page).toHaveURL(/\/t\/.+/);
  const terminalID = page.url().split("/t/")[1];
  await expect(projectNav(page).locator(`a[href="/t/${terminalID}"]`)).toHaveCount(1);
  await page.locator(".xterm").click();
  await page.keyboard.type("exit\n");
  await expect(projectNav(page).locator(`a[href="/t/${terminalID}"]`)).toHaveCount(0);
  await expect(page.locator(".xterm")).toHaveCount(0);
});

test("Ctrl+K palette switches tab", async ({ page }) => {
  await login(page);
  await page.goto(firstChat);
  await newChat(page, "palette target e2e");
  await expect(page.getByText("Fake reply 1: palette target e2e")).toBeVisible();
  await page.keyboard.press("Control+k");
  const input = page.getByPlaceholder("Switch tab, new chat…");
  await expect(input).toBeVisible();
  await input.fill("first prompt");
  await input.press("Enter");
  await expect(page).toHaveURL(firstChat);
  await expect(page.getByRole("button", { name: "first prompt e2e" })).toBeVisible();
});

test("switching back to an open chat tab shows its history", async ({ page }) => {
  await login(page);
  await page.goto(firstChat);
  await newChat(page, "other chat e2e");
  await expect(page.getByText("Fake reply 1: other chat e2e")).toBeVisible();
  await page.locator("nav").getByRole("link", { name: "first prompt e2e" }).click();
  await expectTurn(page, 2, "second message");
});

test("project notes save, and the inject toggle controls --append-system-prompt", async ({
  page,
}) => {
  await login(page);
  await projectLink(page).click();
  await page
    .getByRole("navigation", { name: "Project sections" })
    .getByRole("button", { name: "Memory", exact: true })
    .click();
  await page.getByRole("button", { name: "Notes", exact: true }).click();
  await page.locator("textarea").first().fill(NOTES);
  await page.getByRole("button", { name: "Save", exact: true }).first().click();
  await expect(page.getByText("Saved")).toBeVisible();

  const argvOf = async (id: string) => {
    const r = await page.request.get(`${stack.url}/api/sessions/${id}/events`);
    expect(r.ok()).toBe(true);
    const init = JSON.stringify(await r.json());
    return init;
  };

  await newChat(page, "with notes e2e", { inject: true });
  await expect(page.getByText("Fake reply 1: with notes e2e")).toBeVisible();
  const on = await argvOf(sessionId(page));
  expect(on).toContain("--append-system-prompt");
  expect(on).toContain("E2E-NOTES-MARKER");

  await newChat(page, "without notes e2e", { inject: false });
  await expect(page.getByText("Fake reply 1: without notes e2e")).toBeVisible();
  const off = await argvOf(sessionId(page));
  expect(off).not.toContain(NOTES);
  expect(off).not.toContain("E2E-NOTES-MARKER");
});

test("permission prompt: allow writes the file, deny blocks it", async ({ page }) => {
  await login(page);
  await newChat(page, "perm allow e2e", { perm: "default" });
  await expect(page.getByText("Approval needed")).toBeVisible();
  expect(fs.existsSync(path.join(stack.work, "fake-1.txt"))).toBe(true);
  fs.rmSync(path.join(stack.work, "fake-1.txt"));
  await page.getByRole("button", { name: "Allow", exact: true }).click();
  await expect(page.getByText("Allowed", { exact: true })).toBeVisible();
  await expect(page.getByText("$0.0123")).toBeVisible();
  expect(fs.existsSync(path.join(stack.work, "fake-1.txt"))).toBe(true);

  fs.rmSync(path.join(stack.work, "fake-1.txt"));
  await newChat(page, "perm deny e2e", { perm: "default" });
  await expect(page.getByText("Approval needed")).toBeVisible();
  await page.getByPlaceholder(/Message to Claude/).fill("not today");
  await page.getByRole("button", { name: "Deny", exact: true }).click();
  await expect(page.getByText("Denied", { exact: true })).toBeVisible();
  await expect(page.getByText("$0.0123")).toBeVisible();
  expect(fs.existsSync(path.join(stack.work, "fake-1.txt"))).toBe(false);
});

test("AskUserQuestion: pick an option, answer reaches Claude and collapses", async ({ page }) => {
  await login(page);
  await newChat(page, "ask e2e", { perm: "default" });
  await expect(page.getByTestId("question-card")).toBeVisible();
  const send = page.getByRole("button", { name: "Send answer" });
  await expect(send).toBeDisabled();
  await page.getByRole("radio", { name: /Blue/ }).click();
  await send.click();
  await expect(page.getByTestId("question-summary")).toContainText("Blue");
  await expect(page.getByText(/Got it: User has answered: "Pick a color\?"="Blue"/)).toBeVisible();
  await expect(page.getByText("$0.0123")).toBeVisible();
});

test("AskUserQuestion with two questions steps through Next then Send answers", async ({
  page,
}) => {
  await login(page);
  await newChat(page, "ask2 e2e", { perm: "default" });
  await expect(page.getByTestId("question-card")).toBeVisible();
  const next = page.getByRole("button", { name: /Next/ });
  await expect(next).toBeDisabled();
  await page.getByRole("radio", { name: /Red/ }).click();
  await next.click();
  await expect(page.getByRole("button", { name: "Send answers" })).toBeDisabled();
  await page.getByRole("button", { name: /Back/ }).click();
  await expect(page.getByRole("radio", { name: /Red/ })).toHaveAttribute("aria-checked", "true");
  await next.click();
  await page.getByRole("checkbox", { name: /Small/ }).click();
  await page.getByRole("checkbox", { name: /Large/ }).click();
  await page.getByRole("button", { name: "Send answers" }).click();
  await expect(page.getByTestId("question-summary")).toContainText("Color: Red");
  await expect(
    page.getByText(
      /Got it: User has answered: "Pick a color\?"="Red", "Which sizes\?"="Small, Large"/,
    ),
  ).toBeVisible();
});

test("node kill shows offline, restart shows online", async ({ page }) => {
  await login(page);
  await expect(nodeDot(page)).toHaveAttribute("title", /online/);
  await stopProc(stack, "alpha");
  await expect(nodeDot(page)).toHaveAttribute("title", /offline/, { timeout: 20_000 });
  startProc(stack, "alpha");
  await expect(nodeDot(page)).toHaveAttribute("title", /online/, { timeout: 20_000 });
});

test("a second browser context sees a new chat in its sidebar without reload", async ({
  page,
  browser,
}) => {
  await login(page);
  const other = await browser.newContext();
  try {
    const page2 = await other.newPage();
    await login(page2);
    await newChat(page, "stream sidebar e2e");
    await expect(page.getByText("Fake reply 1: stream sidebar e2e")).toBeVisible();
    await expect(
      page2.locator("nav").getByRole("link", { name: "stream sidebar e2e" }),
    ).toBeVisible();
  } finally {
    await other.close();
  }
});

test("Ctrl+K search finds a chat by a word from an assistant reply", async ({ page }) => {
  await login(page);
  await newChat(page, "needle zanzibarquux e2e");
  await expect(page.getByText("Fake reply 1: needle zanzibarquux e2e")).toBeVisible();
  await page.goto(stack.url);
  await expect(page.getByLabel("Filter chats by title, ticket or summary")).toBeVisible();
  const input = page.getByPlaceholder("Switch tab, new chat…");
  await expect(async () => {
    await page.keyboard.press("Control+k");
    await expect(input).toBeVisible({ timeout: 1000 });
  }).toPass();
  await input.fill("zanzibarquux");
  await expect(page.getByText("Search chats…")).toBeVisible();
  await page.getByText("Search chats…").locator("xpath=following-sibling::div[1]").click();
  await expect(page).toHaveURL(/\/s\/.+/);
  await expect(page.getByText("Fake reply 1: needle zanzibarquux e2e")).toBeVisible();
});

test("Overview shows project cards and a Needs you entry for a pending permission", async ({
  page,
}) => {
  await login(page);
  await newChat(page, "overview perm e2e", { perm: "default" });
  await expect(page.getByText("Approval needed")).toBeVisible();
  const chat = page.url();
  await page.goto(stack.url);
  await expect(page).toHaveURL(stack.url + "/");
  await expect(page.getByRole("article", { name: PROJECT })).toBeVisible();
  const needs = page.getByRole("region", { name: "Needs you" });
  await expect(needs.getByText("overview perm e2e")).toBeVisible();
  await expect(needs.getByText("1 permission request")).toBeVisible();
  await page.goto(chat);
  await page.getByRole("button", { name: "Allow", exact: true }).click();
  await expect(page.getByText("Allowed", { exact: true })).toBeVisible();
});

test("hub serves /install.sh and /dl/manifest.json", async ({ request }) => {
  const sh = await request.get(stack.url + "/install.sh");
  expect(sh.status()).toBe(200);
  expect(await sh.text()).toContain("#!/bin/sh");
  const m = await request.get(stack.url + "/dl/manifest.json");
  expect(m.status()).toBe(200);
  const manifest = await m.json();
  const f = manifest.files.find((x: { name: string }) => x.name === "switchboard-node-linux-amd64");
  expect(f).toMatchObject({ os: "linux", arch: "amd64" });
  expect(f.sha256).toMatch(/^[a-f0-9]{64}$/);
  const bin = await request.get(stack.url + "/dl/switchboard-node-linux-amd64");
  expect(bin.status()).toBe(200);
  expect((await bin.body()).length).toBe(f.size);
});

import { expect, test, type Page } from "@playwright/test";
import fs from "node:fs";
import { loadStack } from "../lib/stack";

const stack = loadStack();
const shots = process.env.TICKET_SHOTS ?? "/tmp/mordecai-tickets";
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);

test.describe.configure({ mode: "serial" });

async function login(page: Page) {
  await page.goto(stack.url);
  await page.locator("input[type=password]").fill(stack.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.locator("input[type=password]")).toBeHidden();
}

for (const viewport of [
  { name: "desktop", width: 1280, height: 800, touch: false },
  { name: "phone", width: 390, height: 844, touch: true },
]) {
  test(`ticket from text and screenshots (${viewport.name})`, async ({ browser }) => {
    fs.mkdirSync(shots, { recursive: true });
    const suffix = viewport.touch ? "-phone" : "";
    const ctx = await browser.newContext({
      viewport: { width: viewport.width, height: viewport.height },
      isMobile: viewport.touch,
      hasTouch: viewport.touch,
    });
    const page = await ctx.newPage();
    await page.addInitScript(() => {
      navigator.mediaDevices.getUserMedia = async () => {
        const audio = new AudioContext();
        const tone = audio.createOscillator();
        const sink = audio.createMediaStreamDestination();
        tone.connect(sink);
        tone.start();
        return sink.stream;
      };
    });
    await login(page);
    const project = await (
      await page.request.post(`${stack.url}/api/projects`, {
        data: {
          name: `Tix ${viewport.name}`,
          node_id: "alpha",
          default_agent: "claude",
          default_cwd: stack.work,
        },
      })
    ).json();
    const base = `${stack.url}/api/projects/${project.id}/tickets`;
    for (const context of [
      "Export the sprint board as CSV",
      "VPN chip stays green after disconnect, a bug",
    ])
      expect(
        (await page.request.post(base, { multipart: { context } })).status(),
        "seed ticket",
      ).toBe(201);

    await page.goto(`${stack.url}/x/${project.id}`);
    await expect(page.getByTestId("tickets")).toBeVisible();
    await expect(page.getByTestId("column-ready").getByTestId("ticket-card")).toHaveCount(2);

    await page.getByRole("button", { name: "New", exact: true }).click();
    const dialog = page.getByTestId("capture-dialog");
    await expect(dialog).toBeVisible();
    await dialog.getByLabel("Context").fill("Login is broken: the page loops after OIDC sign-in");
    await page.evaluate((b64) => {
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const data = new DataTransfer();
      data.items.add(new File([bytes], "pasted.png", { type: "image/png" }));
      document.dispatchEvent(
        new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
      );
    }, PNG.toString("base64"));
    await dialog
      .getByLabel("Choose screenshots")
      .setInputFiles({ name: "picked.png", mimeType: "image/png", buffer: PNG });
    await expect(dialog.getByTestId("shot")).toHaveCount(2);

    await dialog.getByRole("button", { name: "Record" }).click();
    await expect(dialog.getByRole("button", { name: "Stop recording" })).toBeVisible();
    await page.waitForTimeout(1500);
    await dialog.getByRole("button", { name: "Stop recording" }).click();
    await expect(dialog.getByTestId("clip")).toHaveCount(1);
    await page.screenshot({ path: `${shots}/capture${suffix}.png` });

    await dialog.getByTestId("create-ticket").click();
    await expect(dialog).toBeHidden();
    const card = page.getByTestId("ticket-card").filter({ hasText: "Ticket: Login is broken" });
    await expect(card).toBeVisible();
    await expect(page.getByTestId("column-ready").getByTestId("ticket-card")).toHaveCount(3);
    await expect(card).toContainText(/TIX-3/);
    await expect(card.getByTitle("1 voice note")).toBeVisible();
    await expect(card.getByTitle("2 screenshots")).toBeVisible();

    await card.click();
    const detail = page.getByTestId("ticket-detail");
    await expect(detail).toBeVisible();
    await expect(detail).toContainText("Screenshots seen by the agent: 2");
    await expect(detail.getByLabel("Title")).toHaveValue(/Ticket: Login is broken/);
    await detail.getByTestId("raw-inputs").locator("summary").click();
    await expect(detail.getByText("Transcription not set up")).toBeVisible();
    await expect(detail.locator("audio")).toHaveCount(1);
    await detail.getByRole("button", { name: "Enlarge screenshot" }).first().click();
    await expect(page.getByRole("dialog", { name: "Image preview" })).toBeVisible();
    await page.keyboard.press("Escape");
    await detail.getByLabel("Title").fill("Login loops after OIDC");
    await detail.getByLabel("Title").blur();
    await detail.getByLabel("Column").selectOption("ready");
    await detail.evaluate((element) => element.scrollTo(0, 0));
    await page.screenshot({ path: `${shots}/detail${suffix}.png` });

    if (viewport.touch) {
      await detail.getByLabel("Column").selectOption("done");
      await detail.getByRole("button", { name: "Close" }).click();
      await page.getByRole("tab", { name: /Done/ }).click();
    } else {
      await detail.getByRole("button", { name: "Close" }).click();
      await expect(detail).toBeHidden();
      const from = await page
        .getByTestId("ticket-card")
        .filter({ hasText: "Login loops after OIDC" })
        .boundingBox();
      const to = await page.getByTestId("column-done").boundingBox();
      await page.mouse.move(from!.x + from!.width / 2, from!.y + from!.height / 2);
      await page.mouse.down();
      await page.mouse.move(from!.x + from!.width / 2 + 10, from!.y + from!.height / 2 + 10);
      await page.mouse.move(to!.x + to!.width / 2, to!.y + 40, { steps: 12 });
      await page.mouse.up();
    }
    await expect(
      page.getByTestId("column-done").getByTestId("ticket-card").filter({
        hasText: "Login loops after OIDC",
      }),
    ).toBeVisible();
    if (viewport.touch) await page.getByRole("tab", { name: /Ready/ }).click();
    await expect(page.getByTestId("column-ready").getByTestId("ticket-card")).toHaveCount(2);

    if (viewport.touch) await page.getByRole("tab", { name: /Done/ }).click();
    await page.getByTestId("ticket-card").filter({ hasText: "Login loops after OIDC" }).click();
    await page.getByTestId("ticket-detail").getByRole("button", { name: "Start chat" }).click();
    await expect(page).toHaveURL(/\/s\/.+/);
    await expect(page.getByText(/Fake reply 1: # TIX-3/)).toBeVisible();

    await page.goto(`${stack.url}/x/${project.id}`);
    if (viewport.touch) await page.getByRole("tab", { name: /In progress/ }).click();
    await expect(
      page.getByTestId("column-in_progress").getByTestId("ticket-card").filter({
        hasText: "Login loops after OIDC",
      }),
    ).toBeVisible();
    await page.screenshot({ path: `${shots}/board${suffix}.png` });
    await ctx.close();
  });
}

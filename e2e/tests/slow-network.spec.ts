import { expect, test, type Page } from "@playwright/test";
import { loadStack } from "../lib/stack";

const stack = loadStack();

async function signIn(page: Page) {
  await page.goto(stack.url);
  await page.locator("input[type=password]").fill(stack.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByPlaceholder("Filter chats…")).toBeAttached();
}

async function chat(page: Page, name: string, prompt: string) {
  const p = await (
    await page.request.post(`${stack.url}/api/projects`, {
      data: {
        name,
        node_id: "alpha",
        default_agent: "claude",
        default_cwd: stack.work,
        auto_analyze: false,
      },
    })
  ).json();
  const s = await (
    await page.request.post(`${stack.url}/api/sessions`, {
      data: {
        project_id: p.id,
        cwd: `${stack.work}/sample-tracker-svc`,
        prompt,
        permission_mode: "acceptEdits",
      },
    })
  ).json();
  return { p, s };
}

// Roughly "slow 3G": 400 kbit/s down, 400 ms round trip.
async function slow3g(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Network.emulateNetworkConditions", {
    offline: false,
    latency: 400,
    downloadThroughput: 50_000,
    uploadThroughput: 50_000,
  });
  let bytes = 0,
    ws = 0;
  const urls: Record<string, string> = {};
  cdp.on("Network.requestWillBeSent", (e) => {
    urls[e.requestId] = e.request.url;
  });
  cdp.on("Network.loadingFinished", (e) => {
    bytes += e.encodedDataLength;
    if (process.env.SW_NET_LOG && e.encodedDataLength > 4096)
      console.log(
        `  ${Math.round(e.encodedDataLength / 1024)} KB ` +
          `${urls[e.requestId]?.replace(stack.url, "")}`,
      );
  });
  cdp.on("Network.webSocketFrameReceived", (e) => {
    ws += e.response.payloadData.length;
  });
  return () => ({ http: bytes, ws });
}

test("a turn keeps running while no browser is connected", async ({ page, context }) => {
  await signIn(page);
  const { s } = await chat(page, "Away", "SLOW:2500 long job");
  await page.close();
  await expect
    .poll(
      async () => {
        const st = await (await context.request.get(`${stack.url}/api/state`)).json();
        return st.sessions.find((x: any) => x.id === s.id)?.status;
      },
      { timeout: 15_000 },
    )
    .toBe("idle");
  const back = await context.newPage();
  await back.goto(`${stack.url}/s/${s.id}`);
  await expect(back.getByText("Fake reply 1: SLOW:2500 long job", { exact: true })).toBeVisible();
});

test("a chat opens quickly on a slow connection", async ({ page }) => {
  test.setTimeout(120_000);
  await signIn(page);
  const { s } = await chat(page, "Slow link", "first");
  await page.goto(`${stack.url}/s/${s.id}`);
  const box = page.getByRole("textbox", { name: /message/i }).first();
  for (let i = 2; i <= 25; i++) {
    await box.fill(`message ${i} ${"lorem ipsum ".repeat(40)}`);
    await box.press("Enter");
    await expect(page.getByText(`Fake reply ${i}:`, { exact: false })).toBeVisible();
  }
  // A brand-new browser profile (nothing cached) that is signed in.
  const cold = await page
    .context()
    .browser()!
    .newContext({ storageState: await page.context().storageState() });
  const fresh = await cold.newPage();
  const usage = await slow3g(fresh);
  const t0 = Date.now();
  await fresh.goto(`${stack.url}/s/${s.id}`);
  await expect(fresh.getByText("Fake reply 25:", { exact: false })).toBeVisible({
    timeout: 60_000,
  });
  const ms = Date.now() - t0;
  const u = usage();
  console.log(
    `slow 3G cold open: ${ms} ms, ${Math.round(u.http / 1024)} KB http, ` +
      `${Math.round(u.ws / 1024)} KB websocket`,
  );
  await fresh.waitForTimeout(2000); // the chat's events are saved a second after they arrive
  const t1 = Date.now();
  await fresh.reload();
  await expect(fresh.getByText("Fake reply 25:", { exact: false })).toBeVisible({
    timeout: 60_000,
  });
  const u2 = usage();
  console.log(
    `slow 3G warm reload: ${Date.now() - t1} ms, ` +
      `${Math.round((u2.http - u.http) / 1024)} KB http, ` +
      `${Math.round((u2.ws - u.ws) / 1024)} KB websocket`,
  );
});

test("a message sent while offline goes out when the connection is back", async ({
  page,
  context,
}) => {
  await signIn(page);
  const { s } = await chat(page, "Offline", "hello");
  await page.goto(`${stack.url}/s/${s.id}`);
  await expect(page.getByText("Fake reply 1: hello", { exact: true })).toBeVisible();
  await context.setOffline(true);
  await page.waitForTimeout(500);
  const box = page.getByRole("textbox", { name: /message/i }).first();
  await box.fill("sent from a tunnel");
  await box.press("Enter");
  await page.waitForTimeout(1500);
  await context.setOffline(false);
  await expect(page.getByText("Fake reply 2: sent from a tunnel", { exact: true })).toBeVisible({
    timeout: 30_000,
  });
});

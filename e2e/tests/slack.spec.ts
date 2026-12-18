import { expect, test, type Page } from "@playwright/test";
import { loadStack } from "../lib/stack";

const stack = loadStack();
const base = Math.floor(Date.now() / 86400000) * 86400 + 3600;
const ts = (offset: number) => `${base + offset}.000001`;
const message = (offset: number, text: string, extra = {}) => ({
  ts: ts(offset),
  user: "U1",
  user_name: "Dana Rivers",
  text,
  ...extra,
});
const root = message(0, "Release checklist", {
  reply_count: 2,
  latest_reply: ts(250),
  reply_users: [{ id: "U2", name: "Priya Shah" }],
});
const history = [
  root,
  message(60, "Grouped follow-up"),
  message(120, "Unread update", {
    edited: true,
    reactions: [{ name: "eyes", count: 2 }],
    files: [
      {
        name: "report.txt",
        mimetype: "text/plain",
        size: 2048,
        permalink: "https://example.com/report",
      },
    ],
    attachments: [
      {
        title: "Release docs",
        title_link: "https://example.com/docs",
        service_name: "Docs",
        text: "Deployment guide",
      },
    ],
  }),
  ...Array.from({ length: 35 }, (_, i) => message(600 + i * 360, `Discussion ${i}`)),
];

async function slack(page: Page, mobile = false) {
  await page.setViewportSize(mobile ? { width: 390, height: 844 } : { width: 1600, height: 1000 });
  const login = await page.request.post(`${stack.url}/api/login`, {
    data: { password: stack.password },
  });
  expect(login.ok()).toBeTruthy();
  const response = await page.request.post(`${stack.url}/api/projects`, {
    data: {
      name: "Slack brief",
      node_id: "alpha",
      default_agent: "claude",
      default_cwd: stack.work,
      slack_lists: [{ id: "FTEST", label: "PR List" }],
    },
  });
  expect(response.ok()).toBeTruthy();
  const project = await response.json();
  const calls: { method: string; params: any }[] = [];
  let posts = 0;
  let arrival = false;
  await page.route("**/api/nodes/alpha/rpc*", async (route) => {
    const { method, params } = route.request().postDataJSON();
    calls.push({ method, params });
    let result: any = {};
    if (method === "slack.channels")
      result = {
        channels: [
          {
            id: "C1",
            name: "release-dev",
            kind: "channel",
            unread: true,
            mentions: 2,
            last_read: ts(60),
            latest: ts(20000),
            topic: "Ship together",
          },
          { id: "C2", name: "random", kind: "channel" },
          { id: "D1", name: "Priya Shah", kind: "im", latest: ts(60) },
        ],
      };
    if (method === "slack.history")
      result =
        params.channel === "D1"
          ? { messages: [message(0, "Direct message")] }
          : params.cursor
            ? { messages: [message(-86400, "Older history"), root], next_cursor: "" }
            : {
                messages: [
                  ...history,
                  ...(posts ? [message(30000, "Confirmed message")] : []),
                  ...(arrival ? [message(31000, "New arrival")] : []),
                ].reverse(),
                next_cursor: "older-page",
                has_more: true,
              };
    if (method === "slack.list")
      result = {
        title: "PR List",
        columns: [{ key: "name", name: "Name", type: "text" }],
        rows: [{ id: "R1", values: { Name: "Release PR" } }],
      };
    if (method === "slack.thread")
      result = {
        messages: [
          root,
          message(200, "Thread response", { user: "U2", user_name: "Priya Shah" }),
          message(250, "Thanks"),
        ],
      };
    if (method === "slack.mentions" || method === "slack.search")
      result = {
        messages: [
          {
            channel: "C1",
            channel_name: "release-dev",
            message: root,
            permalink: "https://example.slack.com/archives/C1/p123",
          },
        ],
      };
    if (method === "slack.activity")
      result = {
        items: [
          {
            key: "r1",
            kind: "reaction",
            unread: true,
            at: ts(300),
            channel: "C1",
            message: message(250, "Thanks"),
            thread_ts: root.ts,
            reaction: { name: "eyes", user_name: "Priya Shah" },
          },
        ],
      };
    if (method === "slack.permalink")
      result = { permalink: "https://example.slack.com/archives/C1/p123" };
    if (method === "slack.post") {
      posts++;
      result = { ts: ts(30000), channel: "C1" };
    }
    await route.fulfill({ json: { result } });
  });
  await page.goto(`${stack.url}/l/${project.id}`);
  await expect(page.getByRole("complementary", { name: "Slack conversations" })).toBeVisible();
  return {
    calls,
    projectId: project.id,
    arrive: () => {
      arrival = true;
    },
  };
}

test(
  "Slack groups messages, loads older history, " +
    "keeps threads beside channels and posts on Return",
  async ({ page }) => {
    const { calls, projectId, arrive } = await slack(page);
    try {
      const sidebar = page.getByRole("complementary", { name: "Slack conversations" });
      await expect(sidebar.getByRole("button", { name: "random", exact: true })).toBeVisible();
      await sidebar.getByRole("button", { name: /release-dev/ }).click();
      const conversation = page.getByRole("region", { name: "Slack conversation", exact: true });
      const messages = page.getByLabel("Channel messages");
      await expect(messages.locator(`[data-message="${ts(60)}"]`)).toHaveAttribute(
        "data-compact",
        "true",
      );
      await expect(messages.locator("[data-unread]")).toHaveText("New");
      await expect(messages.getByText("(edited)")).toBeVisible();
      await expect(messages.getByText("report.txt")).toBeVisible();
      await expect(messages.getByRole("link", { name: "Release docs" })).toBeVisible();
      await messages.evaluate((el) => {
        el.scrollTop = 0;
      });
      await expect(messages.getByText("Older history", { exact: true })).toBeVisible();
      expect(
        calls.some((c) => c.method === "slack.history" && c.params.cursor === "older-page"),
      ).toBeTruthy();
      await expect(messages.locator(`[data-message="${root.ts}"]`)).toHaveCount(1);
      arrive();
      await page.getByRole("button", { name: "Refresh conversation" }).click();
      await expect(page.getByRole("button", { name: "1 new message" })).toBeVisible();
      await page.getByRole("button", { name: "1 new message" }).click();
      await expect(messages.getByText("New arrival", { exact: true })).toBeInViewport();
      await messages.getByRole("button", { name: /2 replies/ }).click();
      const thread = page.getByRole("complementary", { name: "Thread", exact: true });
      await expect(thread.getByText("Thread response")).toBeVisible();
      await expect(
        conversation.getByRole("heading", { name: "release-dev", exact: true }),
      ).toBeVisible();
      const channelBox = await conversation.boundingBox(),
        threadBox = await thread.boundingBox();
      expect(threadBox!.x).toBeGreaterThan(channelBox!.x);
      await thread.getByRole("button", { name: "Close thread" }).click();
      // Return posts straight away, like Slack, and clears the box.
      const box = page.getByLabel("Message #release-dev", { exact: true });
      await box.fill("Confirmed message");
      await box.press("Enter");
      await expect(messages.getByText("Confirmed message", { exact: true })).toHaveCount(1);
      expect(calls.filter((c) => c.method === "slack.post")).toHaveLength(1);
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(box).toHaveValue("");
      await page.keyboard.press("Control+k");
      const switcher = page.getByRole("dialog", { name: "Jump to conversation" });
      await expect(switcher).toBeVisible();
      await switcher.getByRole("textbox").fill("Priya");
      await switcher.getByRole("textbox").press("Enter");
      await expect(page.getByRole("heading", { name: "Priya Shah", exact: true })).toBeVisible();
      await sidebar.getByRole("button", { name: /Mentions & reactions/ }).click();
      await expect(page.getByRole("heading", { name: /Mentions/ })).toBeVisible();
      await sidebar.getByRole("button", { name: "Activity", exact: true }).click();
      // Slack's list layout by default; the card layout is one switch away.
      const row = page.getByRole("button", {
        name: /Priya Shah.*Reacted.*to:.*Thanks.*release-dev/,
      });
      await expect(row).toBeVisible();
      await page.getByRole("button", { name: "Card view" }).click();
      const reaction = page.getByRole("button", { name: /Priya Shah.*Reacted in.*#release-dev/ });
      await expect(reaction).toBeVisible();
      await expect(reaction).toContainText("You: Thanks");
      await page.getByRole("button", { name: "List view" }).click();
      await row.click();
      await expect(
        page
          .getByRole("complementary", { name: "Thread", exact: true })
          .getByText("Thread response"),
      ).toBeVisible();
      expect(
        calls.some((c) => c.method === "slack.thread" && c.params.ts === root.ts),
      ).toBeTruthy();
      await sidebar.getByRole("button", { name: "Threads", exact: true }).click();
      await expect(
        page.getByText("Recent threads in your most active conversations"),
      ).toBeVisible();
      await sidebar.getByRole("button", { name: "PR List", exact: true }).click();
      await expect(page.getByText("Release PR", { exact: true })).toBeVisible();
      await sidebar.getByRole("button", { name: /release-dev/ }).click();
      await messages.getByRole("button", { name: /2 replies/ }).click();
      await expect(page.getByRole("complementary", { name: "Thread", exact: true })).toBeVisible();
      // "Notify me" on a thread is kept by the hub, and shows as on when the thread opens again.
      const notify = page
        .getByRole("complementary", { name: "Thread", exact: true })
        .getByRole("button", { name: "Notify me about every reply" });
      await notify.click();
      await expect(
        page.getByRole("button", { name: "Stop notifying me about this thread" }),
      ).toHaveAttribute("aria-pressed", "true");
      const watches = await (
        await page.request.get(`${stack.url}/api/slack/watch?node=alpha`)
      ).json();
      expect(watches).toHaveLength(1);
      await page.screenshot({ path: "/tmp/sb35-slack-desktop.png" });
    } finally {
      await page.request.delete(`${stack.url}/api/projects/${projectId}`);
    }
  },
);

test("Slack mobile stacks conversation and thread with back navigation", async ({ page }) => {
  const { projectId } = await slack(page, true);
  try {
    const sidebar = page.getByRole("complementary", { name: "Slack conversations" });
    await sidebar.getByRole("button", { name: /release-dev/ }).click();
    await expect(sidebar).toHaveCount(0);
    const messages = page.getByLabel("Channel messages");
    await messages.locator(`[data-message="${root.ts}"]`).scrollIntoViewIfNeeded();
    await messages.getByRole("button", { name: /2 replies/ }).click();
    const thread = page.getByRole("complementary", { name: "Thread", exact: true });
    await expect(thread.getByText("Thread response")).toBeVisible();
    await expect(page.getByLabel("Channel messages")).toBeHidden();
    await page.screenshot({ path: "/tmp/sb35-slack-mobile.png" });
    await thread.getByRole("button", { name: "Back to conversations" }).click();
    await expect(thread).toHaveCount(0);
    await expect(messages).toBeVisible();
    await page.getByRole("button", { name: "Back to conversations" }).click();
    await expect(sidebar).toBeVisible();
  } finally {
    await page.request.delete(`${stack.url}/api/projects/${projectId}`);
  }
});

test("the Slack bell keeps notifications: react, mark read, open the conversation", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.goto(`${stack.url}/l/p-win?mock=1`);
  const bell = page.getByRole("button", { name: /^Slack notifications/ });
  await expect(bell).toHaveAccessibleName("Slack notifications, 2 unread");
  // The Slack row and tab carry a badge while there is something new.
  await expect(
    page
      .locator("[data-project='p-win']")
      .getByRole("link", { name: "Slack", exact: true })
      .locator("xpath=.."),
  ).toContainText(/\d/);
  await bell.click();
  const note = page.getByTestId("slack-note").first();
  await note.getByRole("button", { name: "Add reaction" }).click();
  await page.getByRole("button", { name: "React with :eyes:" }).click();
  await expect(note.getByTitle(":eyes:")).toBeVisible();
  await note.getByRole("button", { name: "Read" }).click();
  await expect(bell).toHaveAccessibleName("Slack notifications, 1 unread");
  await note.getByRole("button", { name: "Open conversation" }).click();
  await expect(page.getByRole("dialog", { name: "Slack notifications" })).toHaveCount(0);
  const msg = page.locator("article[data-message]").first();
  await msg.hover();
  await msg.getByRole("button", { name: "Add reaction" }).first().click();
  await page.getByLabel("Search emoji").fill("rocket");
  await page.keyboard.press("Enter");
  await expect(msg.getByRole("button", { pressed: true })).toHaveCount(1);
  await msg.getByRole("button", { pressed: true }).click();
  await expect(msg.getByRole("button", { pressed: true })).toHaveCount(0);
});

test("own Slack messages can be deleted; Jira links unfurl like Slack's issue card", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.goto(`${stack.url}/l/p-win?mock=1`);
  await page
    .getByRole("navigation", { name: "Conversations", exact: true })
    .getByText("Dana Rivers", { exact: true })
    .click();
  const card = page.getByTestId("slack-jira-card");
  await expect(card).toContainText("Retry policy for carrier webhooks");
  await expect(card).toContainText("Story MP-777 in Jira Cloud");
  await expect(card.getByText("In Progress", { exact: true })).toBeVisible();
  await expect(card.getByText("Open in Jira")).toBeVisible();
  const mine = page.locator("article[data-message]").filter({ hasText: "Sure, 3pm works" });
  await mine.hover();
  await mine.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Delete message…" }).click();
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page.getByText("Sure, 3pm works")).toHaveCount(0);
  // Someone else's message offers no delete.
  const theirs = page.locator("article[data-message]").filter({ hasText: "Hey, quick one" });
  await theirs.hover();
  await theirs.getByRole("button", { name: "More actions" }).click();
  await expect(page.getByRole("menuitem", { name: "Delete message…" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  // Slack's quick reactions and Add to-do sit in the hover bar.
  await theirs.hover();
  await theirs.getByRole("button", { name: "React with :eyes:" }).click();
  await expect(theirs.getByRole("button", { pressed: true })).toHaveCount(1);
  await theirs.hover();
  await theirs.getByRole("button", { name: "Add to-do" }).click();
  await expect(page.getByText("Added to Todos")).toBeVisible();
});

test("Direct messages lists DMs newest first with previews and opens them beside the list", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1500, height: 950 });
  await page.goto(`${stack.url}/l/p-win?mock=1`);
  await page
    .getByRole("button", { name: /^Direct messages/ })
    .first()
    .click();
  const dms = page.getByTestId("slack-dms");
  const dana = dms.getByRole("button", { name: /Dana Rivers .*great, I'll send the invite/ });
  await expect(dana).toBeVisible();
  await expect(
    dms.getByRole("button", { name: /Alex Morgan \(you\).*You: todo/ }),
  ).toBeVisible();
  await dms.getByLabel("Find a DM").fill("priya");
  await expect(dms.getByRole("button", { name: /Dana Rivers/ })).toHaveCount(0);
  await dms.getByLabel("Find a DM").fill("");
  await dana.click();
  await expect(dms).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Message Dana Rivers" })).toBeVisible();
  await dms.getByRole("switch", { name: "Show only unread DMs" }).click();
  await expect(dms.getByRole("button", { name: /Ella McCrabb/ })).toHaveCount(0);
});

test("clicking a name or avatar opens Slack's profile panel", async ({ page }) => {
  await page.setViewportSize({ width: 1500, height: 950 });
  await page.goto(`${stack.url}/l/p-win?mock=1`);
  await page
    .getByRole("navigation", { name: "Conversations", exact: true })
    .getByText("Dana Rivers", { exact: true })
    .click();
  const msg = page.locator("article[data-message]").filter({ hasText: "Hey, quick one" });
  await msg.getByRole("button", { name: "Dana Rivers", exact: true }).click();
  const profile = page.getByRole("complementary", { name: "Profile" });
  await expect(profile.getByText("Product Manager · Acme")).toBeVisible();
  await expect(profile.getByText("dana@acme.example")).toBeVisible();
  await expect(profile.getByText("Out Friday")).toBeVisible();
  await profile.getByRole("button", { name: "Close profile" }).click();
  await expect(profile).toHaveCount(0);
  await msg.getByRole("button", { name: "Profile of Dana Rivers" }).click();
  await expect(page.getByRole("complementary", { name: "Profile" })).toBeVisible();
});

test(
  "own Slack messages can be edited in place; " +
    "an empty thread's reply box sits under the message",
  async ({ page }) => {
    await page.setViewportSize({ width: 1400, height: 900 });
    await page.goto(`${stack.url}/l/p-win?mock=1`);
    await page
      .getByRole("button", { name: /acme-dev/ })
      .first()
      .click();
    // Edit: Slack's inline box, Enter saves, the message shows "(edited)".
    const mine = page
      .locator("article[data-message]")
      .filter({ hasText: "Left two comments, nothing blocking" });
    await mine.hover();
    await mine.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("menuitem", { name: "Edit message" }).click();
    const box = page.getByRole("textbox", { name: "Edit message" });
    await expect(box).toHaveValue(
      "Left two comments, nothing blocking. The migration needs a down step though",
    );
    await box.fill("Left two comments, nothing blocking.");
    await box.press("Enter");
    await expect(mine).toContainText("Left two comments, nothing blocking.(edited)");
    await expect(box).toHaveCount(0);
    // Escape cancels without saving.
    await mine.hover();
    await mine.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("menuitem", { name: "Edit message" }).click();
    const again = page.getByRole("textbox", { name: "Edit message" });
    await again.fill("never mind");
    await again.press("Escape");
    await expect(again).toHaveCount(0);
    await expect(mine).not.toContainText("never mind");
    // Someone else's message can't be edited.
    const theirs = page
      .locator("article[data-message]")
      .filter({ hasText: "Rollback plan is in the ticket" });
    await theirs.hover();
    await theirs.getByRole("button", { name: "More actions" }).click();
    await expect(page.getByRole("menuitem", { name: "Edit message" })).toHaveCount(0);
    await page.keyboard.press("Escape");
    // A thread with no replies: the reply box follows the root message, not the bottom of the pane.
    await theirs.hover();
    await theirs.getByRole("button", { name: "Open thread" }).click();
    const pane = page.getByRole("complementary", { name: "Thread" });
    const root = pane.locator("article[data-message]").first();
    const reply = pane.getByRole("textbox", { name: "Reply…" });
    await expect(reply).toBeVisible();
    const [r, c, p] = await Promise.all([
      root.boundingBox(),
      reply.boundingBox(),
      pane.boundingBox(),
    ]);
    expect(c!.y - (r!.y + r!.height)).toBeLessThan(80);
    expect(p!.y + p!.height - (c!.y + c!.height)).toBeGreaterThan(200);
    await expect(pane.getByText("Also send to")).toContainText("#acme-dev");
  },
);

test(
  "Slack images show as thumbnails with a viewer; " + "panes resize and remember their width",
  async ({ page }) => {
    await page.setViewportSize({ width: 1400, height: 900 });
    await page.goto(`${stack.url}/l/p-win?mock=1`);
    await page
      .getByRole("button", { name: /acme-dev/ })
      .first()
      .click();
    const msg = page
      .locator("article[data-message]")
      .filter({ hasText: "load test from last night" });
    await expect(msg.getByText("p95-dashboard.png")).toBeVisible();
    await expect(msg.getByText("retention-loadtest.pdf")).toBeVisible();
    await msg.getByRole("button", { name: "Open p95-dashboard.png" }).click();
    await expect(page.getByRole("dialog", { name: "p95-dashboard.png" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog", { name: "p95-dashboard.png" })).toHaveCount(0);
    // Drag the sidebar wider; it keeps the width after a reload; double-click resets.
    const side = page.getByRole("complementary", { name: "Slack conversations" });
    const before = (await side.boundingBox())!.width;
    const handle = page.getByRole("separator", { name: "Resize sidebar" });
    const h = (await handle.boundingBox())!;
    await page.mouse.move(h.x + h.width / 2, h.y + 200);
    await page.mouse.down();
    await page.mouse.move(h.x + h.width / 2 + 120, h.y + 200, { steps: 6 });
    await page.mouse.up();
    const wider = (await side.boundingBox())!.width;
    expect(wider - before).toBeGreaterThan(80);
    await page.reload();
    await expect
      .poll(async () => Math.round((await side.boundingBox())!.width))
      .toBe(Math.round(wider));
    await handle.dblclick();
    await expect
      .poll(async () => Math.round((await side.boundingBox())!.width))
      .toBe(Math.round(before));
  },
);

test("mentions open from anywhere", async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.goto(`${stack.url}/l/p-win?mock=1`);
  // Mentions: clicking the message itself (not just its header) opens it.
  await page
    .getByRole("button", { name: /^Mentions & reactions/ })
    .first()
    .click();
  await page.getByText("can you take a look at the PR for").first().click();
  await expect(page.getByRole("complementary", { name: "Thread" })).toBeVisible();
});

test("the Direct messages list resizes and keeps its width", async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.goto(`${stack.url}/l/p-win?mock=1`);
  await page
    .getByRole("button", { name: /^Direct messages/ })
    .first()
    .click();
  const handle = page.getByRole("separator", { name: "Resize direct messages" });
  const pane = handle.locator("..");
  const before = (await pane.boundingBox())!.width;
  const h = (await handle.boundingBox())!;
  await page.mouse.move(h.x + h.width / 2, h.y + 200);
  await page.mouse.down();
  await page.mouse.move(h.x + h.width / 2 + 120, h.y + 200, { steps: 6 });
  await page.mouse.up();
  const wider = (await pane.boundingBox())!.width;
  expect(wider - before).toBeGreaterThan(80);
  await page.reload();
  await page
    .getByRole("button", { name: /^Direct messages/ })
    .first()
    .click();
  await expect
    .poll(async () =>
      Math.round(
        (await page
          .getByRole("separator", { name: "Resize direct messages" })
          .locator("..")
          .boundingBox())!.width,
      ),
    )
    .toBe(Math.round(wider));
});

test("Slack's sidebar lists the 20 most recent DMs and finds anyone else by name", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  const login = await page.request.post(`${stack.url}/api/login`, {
    data: { password: stack.password },
  });
  expect(login.ok()).toBeTruthy();
  const response = await page.request.post(`${stack.url}/api/projects`, {
    data: {
      name: "Slack people",
      node_id: "alpha",
      default_agent: "claude",
      default_cwd: stack.work,
      slack_lists: [{ id: "FTEST", label: "PR List" }],
    },
  });
  const project = await response.json();
  const dms = Array.from({ length: 25 }, (_, i) => ({
    id: `D${i}`,
    name: `Person ${i}`,
    kind: "im",
    user: `U${i}`,
    latest: ts(1000 - i),
  }));
  const opened: string[] = [];
  await page.route("**/api/nodes/alpha/rpc*", async (route) => {
    const { method, params } = route.request().postDataJSON();
    let result: any = {};
    if (method === "slack.channels")
      result = { channels: [{ id: "C1", name: "general", kind: "channel" }, ...dms] };
    if (method === "slack.user")
      result = {
        users: String(params.id_or_name).toLowerCase().includes("clyde")
          ? [{ id: "USAM", name: "sam.lee", real_name: "Sam Lee" }]
          : [],
      };
    if (method === "slack.open") {
      opened.push(params.user);
      result = { channel: { id: "DSAM", name: "Sam Lee", kind: "im", user: params.user } };
    }
    if (method === "slack.history")
      result = {
        messages:
          params.channel === "DSAM"
            ? [{ ts: ts(5), user: "USAM", user_name: "Sam Lee", text: "Old chat with Sam" }]
            : [],
      };
    await route.fulfill({ json: { result } });
  });
  await page.goto(`${stack.url}/l/${project.id}`);
  const sidebar = page.getByRole("complementary", { name: "Slack conversations" });
  await expect(sidebar.locator('[data-id="D0"]')).toBeVisible();
  await expect(sidebar.locator('[data-id="D19"]')).toBeVisible();
  await expect(sidebar.locator('[data-id="D20"]')).toHaveCount(0);
  await sidebar.getByLabel("Find a conversation, search Slack or paste a link").fill("clyde");
  await sidebar
    .getByTestId("slack-people")
    .getByRole("button", { name: /Sam Lee/ })
    .click();
  await expect(page.getByLabel("Channel messages").getByText("Old chat with Sam")).toBeVisible();
  expect(opened).toEqual(["USAM"]);
  await sidebar.getByLabel("Find a conversation, search Slack or paste a link").fill("");
  await expect(sidebar.locator('[data-id="DSAM"]')).toBeVisible();
  await page.request.delete(`${stack.url}/api/projects/${project.id}`);
});

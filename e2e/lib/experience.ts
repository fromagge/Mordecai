import { expect, type Page, type Locator } from "@playwright/test";
import { loadStack } from "./stack";
export const stack = loadStack();
export const pr = {
  number: 42,
  title: "Mobile release",
  url: "https://github.com/acme/app/pull/42",
  repo: "acme/app",
  author: "dev",
  state: "OPEN",
  draft: false,
  base: "main",
  branch: "release",
  updated: new Date().toISOString(),
  created: new Date().toISOString(),
  review: "APPROVED",
  checks: "SUCCESS",
  mergeable: "MERGEABLE",
  merge_state: "CLEAN",
  approvals: ["reviewer"],
  changes_requested_by: [],
  requested: [],
  labels: [],
  comments: 0,
  additions: 1,
  deletions: 0,
  body: "Release description",
  viewer_can_merge: false,
  merge_methods: [],
  merge_blockers: [],
  ready_to_merge: true,
  commits_count: 0,
  files_count: 0,
  commits: [],
  files: [],
  check_runs: [],
  reviews: [],
  timeline: [],
  threads: [],
};
export const issue = {
  key: "APP-1",
  summary: "Ship the mobile release",
  status: "To Do",
  status_category: "new",
  type: "Task",
  priority: "Medium",
  assignee: "Dana",
  url: "https://example.atlassian.net/browse/APP-1",
  labels: [],
};
export async function experience(page: Page) {
  await page.request.post(stack.url + "/api/login", { data: { password: stack.password } });
  const response = await page.request.post(stack.url + "/api/projects", {
    data: {
      name: "Mobile coverage",
      node_id: "alpha",
      default_agent: "claude",
      default_cwd: stack.work,
      jira_board: 7,
      auto_analyze: false,
    },
  });
  expect(response.ok()).toBeTruthy();
  const project = await response.json();
  let vpn = "down";
  const calls: string[] = [];
  await page.route("**/api/state", async (route) => {
    const state = await (await route.fetch()).json();
    state.nodes.forEach((n: any) => {
      n.features = ["jira", "slack", "github", "vpn"];
      n.update_waiting = true;
    });
    await route.fulfill({ json: state });
  });
  await page.route("**/api/nodes/alpha/rpc*", async (route) => {
    const { method } = route.request().postDataJSON();
    calls.push(method);
    let result: any;
    if (method === "github.prs") result = { prs: [pr], repos: ["acme/app"] };
    else if (method === "github.pr_detail" || method === "github.pr") result = pr;
    else if (method === "jira.board")
      result = {
        id: 7,
        name: "Release board",
        type: "scrum",
        columns: [
          { name: "To Do", status_ids: ["1"] },
          { name: "Done", status_ids: ["2"] },
        ],
        sprints: [
          {
            id: 1,
            name: "Release sprint",
            state: "active",
            issues: [{ issue, status_id: "1", points: 3 }],
          },
        ],
        backlog: [
          {
            issue: { ...issue, key: "APP-2", summary: "Plan the next release" },
            status_id: "1",
            points: 2,
          },
        ],
      };
    else if (method === "jira.search") result = { issues: [issue] };
    else if (method === "jira.issue")
      result = {
        ...issue,
        description_md: "Release details",
        comments: [],
        subtasks: [],
        links: [],
        attachments: [],
      };
    else if (method === "jira.transitions") result = { transitions: [] };
    else if (method === "slack.channels")
      result = { channels: [{ id: "C1", name: "release", kind: "channel" }] };
    else if (method === "slack.history")
      result = {
        messages: [
          {
            ts: "1792737000.000001",
            user: "U1",
            user_name: "Dana",
            text: "Release discussion",
            reply_count: 1,
          },
        ],
      };
    else if (method === "slack.thread")
      result = {
        messages: [
          { ts: "1792737000.000001", user: "U1", user_name: "Dana", text: "Release discussion" },
          { ts: "1792737001.000001", user: "U2", user_name: "Sam", text: "Thread answer" },
        ],
      };
    else if (method.startsWith("vpn.")) {
      if (method === "vpn.up") vpn = "up";
      if (method === "vpn.down") vpn = "down";
      result = { name: "Test VPN", status: vpn };
    } else {
      await route.continue();
      return;
    }
    await route.fulfill({ json: { result } });
  });
  return {
    project,
    calls,
    cleanup: () =>
      page.request.delete(stack.url + "/api/projects/" + project.id, { timeout: 5000 }),
  };
}
export async function fits(page: Page) {
  await expect
    .poll(() =>
      page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
    )
    .toBeLessThanOrEqual(0);
  if (await page.evaluate(() => matchMedia("(pointer: coarse)").matches)) {
    const small = await page
      .locator("button:visible, select:visible, a.icon-btn:visible")
      .evaluateAll((elements) =>
        elements
          .filter((el) => {
            const r = el.getBoundingClientRect();
            return r.width < 40 || r.height < 40;
          })
          .map((el) => ({
            label: el.getAttribute("aria-label") || el.textContent,
            width: el.getBoundingClientRect().width,
            height: el.getBoundingClientRect().height,
          })),
      );
    expect(small, "Touch controls must be at least 40px in each direction").toEqual([]);
  }
}
export async function target(locator: Locator) {
  const box = await locator.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.width).toBeGreaterThanOrEqual(40);
  expect(box!.height).toBeGreaterThanOrEqual(40);
}

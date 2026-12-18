import { expect, test } from "@playwright/test";
import { loadStack } from "../lib/stack";

const stack = loadStack();
const url = "https://github.com/acme/app/pull/42";
const detail = {
  number: 42,
  title: "Improve PR details",
  url,
  repo: "acme/app",
  author: "dev",
  state: "OPEN",
  draft: false,
  base: "main",
  branch: "feature",
  updated: "2026-10-23T01:00:00Z",
  created: "2026-10-23T01:00:00Z",
  review: "APPROVED",
  checks: "SUCCESS",
  mergeable: "MERGEABLE",
  merge_state: "CLEAN",
  approvals: ["reviewer"],
  changes_requested_by: [],
  requested: [],
  labels: [],
  comments: 1,
  additions: 10,
  deletions: 2,
  body: "**Description** of this pull request. [Related PR](https://github.com/acme/app/pull/99)",
  viewer_can_merge: true,
  viewer_did_approve: false,
  merge_methods: ["squash", "merge"],
  merge_blockers: [],
  ready_to_merge: true,
  commits_count: 1,
  files_count: 1,
  commits: [],
  files: [{ path: "src/app.ts", additions: 10, deletions: 2, changeType: "MODIFIED" }],
  check_runs: [{ name: "lint", state: "SUCCESS", url, duration: 60 }],
  reviews: [],
  timeline: [],
  threads: [
    {
      id: "thread-1",
      isResolved: true,
      viewerCanUnresolve: true,
      path: "src/app.ts",
      line: 12,
      comments: {
        nodes: [
          {
            author: { login: "reviewer" },
            body: "Already resolved",
            createdAt: "2026-10-23T01:00:00Z",
            url,
          },
        ],
      },
    },
  ],
};
test("PR links open details, show merge status and confirm writes on desktop and mobile", async ({
  page,
}) => {
  const writes: any[] = [];
  const reads: string[] = [];
  let failDetail = false;
  await page.route("**/api/nodes/*/rpc*", async (route) => {
    const request = route.request().postDataJSON();
    if (request.method === "github.prs")
      await route.fulfill({ json: { prs: [detail], repos: ["acme/app"] } });
    else if (request.method === "github.pr_detail" || request.method === "github.pr") {
      reads.push(request.params.url);
      await route.fulfill(
        failDetail
          ? { status: 503, json: { error: "GitHub temporarily unavailable" } }
          : { json: detail },
      );
    } else if (request.method === "github.pr_action") {
      writes.push(request);
      await route.fulfill({
        json:
          request.params.action === "merge"
            ? {
                ...detail,
                state: "MERGED",
                ready_to_merge: false,
                merge_blockers: ["Pull request is merged"],
              }
            : detail,
      });
    } else await route.continue();
  });
  await page.request.post(`${stack.url}/api/login`, { data: { password: stack.password } });
  const response = await page.request.post(`${stack.url}/api/projects`, {
    data: {
      name: "PR detail test",
      node_id: "alpha",
      default_agent: "claude",
      default_cwd: stack.work,
    },
  });
  expect(response.ok()).toBeTruthy();
  const project = await response.json();
  await page.route("**/api/state", async (route) => {
    const response = await route.fetch();
    const state = await response.json();
    state.nodes.forEach((node: any) => (node.features = [...(node.features || []), "github"]));
    await route.fulfill({ json: state });
  });
  try {
    await page.goto(`${stack.url}/g/${project.id}`);
    await page.getByRole("tab", { name: /Mine/ }).click();
    await page.getByRole("link", { name: "Improve PR details", exact: true }).click();
    await expect(page).toHaveURL(/\/r\//);
    await expect(page.getByRole("heading", { name: "Improve PR details #42" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Merge status" })).toContainText(
      "Ready to merge",
    );
    failDetail = true;
    await page.getByRole("button", { name: "Refresh pull request" }).click();
    await expect(page.getByRole("alert")).toContainText("GitHub temporarily unavailable");
    failDetail = false;
    await page.getByRole("button", { name: "Refresh pull request" }).click();
    await expect(page.getByRole("alert")).toHaveCount(0);
    await expect(page.getByText("All conversations resolved")).toBeVisible();
    await expect(page.getByText("Already resolved")).not.toBeVisible();
    await page.getByRole("button", { name: "1 resolved conversation" }).click();
    await page.locator("summary").filter({ hasText: "Resolved" }).click();
    await expect(page.getByText("Already resolved")).toBeVisible();
    await page.getByRole("tab", { name: /Checks/ }).click();
    // Checks are grouped by workflow like GitHub's checks tab; passing groups start collapsed.
    await page.getByRole("button", { name: /lint/ }).click();
    await expect(page.getByText("60s", { exact: true })).toBeVisible();
    await page.getByRole("tab", { name: /Files changed/ }).click();
    await expect(page.getByText("src/app.ts", { exact: false }).first()).toBeVisible();
    // Reviews are submitted from the Files changed toolbar, like GitHub's "Submit review" popover.
    await page.getByRole("button", { name: "Submit review" }).click();
    const review = page.getByRole("dialog", { name: "Finish your review" });
    await review.getByLabel("Review body").fill("Looks good");
    await review.getByLabel("Approve").check();
    await review.getByRole("button", { name: "Submit review" }).click();
    const confirm = page
      .getByRole("dialog")
      .filter({ has: page.getByRole("button", { name: "Confirm", exact: true }) });
    await confirm.getByRole("button", { name: "Cancel", exact: true }).click();
    expect(writes).toHaveLength(0);
    await review.getByRole("button", { name: "Submit review" }).click();
    await page.getByRole("button", { name: "Confirm", exact: true }).click();
    await expect.poll(() => writes.length).toBe(1);
    expect(writes[0].params).toMatchObject({ action: "approve", body: "Looks good" });
    await expect(review).toBeHidden();
    // The conversation ends with GitHub's "Add a comment" box.
    await page.getByRole("tab", { name: /^Conversation/ }).click();
    await page.getByLabel("Comment body").fill("Thanks!");
    await page.getByRole("button", { name: "Comment", exact: true }).click();
    await page.getByRole("button", { name: "Confirm", exact: true }).click();
    await expect.poll(() => writes.length).toBe(2);
    expect(writes[1].params).toMatchObject({ action: "comment", body: "Thanks!" });
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByRole("button", { name: "Squash and merge", exact: true })).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    ).toBeTruthy();
    await page.getByRole("button", { name: "Squash and merge", exact: true }).click();
    expect(writes).toHaveLength(2);
    await page.getByRole("dialog").getByRole("button", { name: "Merge", exact: true }).click();
    await expect.poll(() => writes.length).toBe(3);
    expect(writes[2].params).toMatchObject({ action: "merge", method: "squash" });
    await expect(page.getByRole("region", { name: "Merge status" })).toContainText(
      "Pull request successfully merged",
    );
    await page.getByRole("link", { name: "Related PR", exact: true }).click();
    await expect.poll(() => reads.includes("https://github.com/acme/app/pull/99")).toBeTruthy();
    await expect(page).toHaveURL(/\/r\//);
  } finally {
    await page.request
      .delete(`${stack.url}/api/projects/${project.id}`, { timeout: 5000 })
      .catch(() => {});
  }
});

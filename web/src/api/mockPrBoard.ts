// Synthetic PR board snapshot for ?mock=1 (generic names only; not real data).
import type { BoardEdge, BoardNode, BoardSnapshot, Health, Step } from "@/features/prboard/types";

const minutesAgo = (mins: number) => new Date(Date.now() - mins * 60_000).toISOString();

type Status = Step["status"];
const STEPS: [string, string][] = [
  ["dependencies", "Dependencies"],
  ["build", "Build"],
  ["unit_tests", "Unit tests"],
  ["pr_env_deploy", "PR environment"],
  ["smoke_tests", "Smoke tests"],
  ["reviews", "Reviews"],
  ["routing_removed", "Routing removed"],
  ["merged", "Merged"],
  ["on_dev", "On dev"],
  ["on_qa", "On QA"],
  ["on_staging", "On staging"],
  ["on_production", "On production"],
];

function steps(statuses: Status[]): Step[] {
  return STEPS.map(([key, label], i) => ({ key, label, status: statuses[i] ?? "pending" }));
}

interface PrOpts {
  repo: string;
  number: number;
  ticket: string;
  title: string;
  author: string;
  mine?: boolean;
  state?: "open" | "merged";
  draft?: boolean;
  stage: string;
  stageLabel: string;
  health: Health;
  next: string;
  steps: Status[];
  approvals?: number;
  reviewers?: { login: string; state: string; at?: string }[];
  requested?: string[];
  dnm?: { sha: string; message: string }[];
  comment?: { author: string; mins: number };
  smokeFailed?: boolean;
  layout: { column: number; group: number; row: number };
  dependsOn?: string[];
  blocks?: string[];
  unmet?: string[];
}

const LABELS: Record<string, string> = {
  "events-svc": "events-svc",
  "web-app": "Web app",
  "infra-cfg": "INFRA",
  "docs-site": "Docs",
};

function pr(o: PrOpts): BoardNode {
  const id = `${o.repo}#${o.number}`;
  const url = `https://git.example.test/demo/${o.repo}/pull/${o.number}`;
  return {
    id,
    kind: "pr",
    repo: o.repo,
    repo_label: LABELS[o.repo] ?? o.repo,
    number: o.number,
    ticket: o.ticket,
    title: o.title,
    short_title: o.title.length > 44 ? o.title.slice(0, 42) + "…" : o.title,
    url,
    author: o.author,
    is_mine: !!o.mine,
    state: o.state ?? "open",
    is_draft: !!o.draft,
    review: {
      decision: o.approvals ? "APPROVED" : "REVIEW_REQUIRED",
      approvals: o.approvals ?? 0,
      changes_requested_by: [],
      reviewers: o.reviewers ?? [],
      requested: o.requested ?? [],
    },
    checks: {
      overall: o.smokeFailed ? "failure" : "success",
      build: { status: "success", url: `${url}/checks?check=build` },
      unit_tests: { status: "success", url: `${url}/checks?check=unit` },
      pr_env_deploy: { status: "success", url: `${url}/checks?check=deploy` },
      smoke_tests: {
        status: o.smokeFailed ? "failure" : "success",
        url: `${url}/checks?check=smoke`,
      },
    },
    do_not_merge_commits: o.dnm ?? [],
    last_comment: o.comment
      ? { author: o.comment.author, at: minutesAgo(o.comment.mins), url: `${url}#issuecomment-1` }
      : null,
    steps: steps(o.steps),
    stage: o.stage,
    stage_label: o.stageLabel,
    health: o.health,
    next_action: o.next,
    depends_on: o.dependsOn ?? [],
    blocks: o.blocks ?? [],
    unmet_dependencies: o.unmet ?? [],
    layout: o.layout,
  };
}

const edge = (
  from: string,
  to: string,
  type: BoardEdge["type"],
  satisfied: boolean,
  text: string,
): BoardEdge => ({ from, to, type, satisfied, evidence: [{ source: "pr_description", text }] });

const nodes: BoardNode[] = [
  pr({
    repo: "events-svc",
    number: 210,
    ticket: "DEMO-101",
    title: "Publish order-created events to the bus",
    author: "robin-k",
    stage: "ci_running",
    stageLabel: "CI running",
    health: "running",
    next: "Wait for tests",
    steps: ["passed", "passed", "running", "pending", "pending", "pending"],
    approvals: 0,
    requested: ["sam-lee"],
    comment: { author: "sam-lee", mins: 95 },
    layout: { column: 0, group: 0, row: 0 },
    blocks: ["web-app#305", "infra-cfg#44"],
  }),
  {
    id: "DEMO-103",
    kind: "ticket",
    ticket: "DEMO-103",
    title: "Backfill historical orders",
    short_title: "Backfill historical orders",
    stage: "no_pr",
    stage_label: "No PR yet",
    health: "neutral",
    layout: { column: 0, group: 0, row: 1 },
  },
  pr({
    repo: "web-app",
    number: 305,
    ticket: "DEMO-102",
    title: "Show live order status on the dashboard",
    author: "you-demo",
    mine: true,
    stage: "blocked",
    stageLabel: "Blocked",
    health: "blocked",
    next: "Waiting on events-svc#210",
    steps: ["blocked", "passed", "passed", "passed", "pending", "pending"],
    approvals: 1,
    reviewers: [
      { login: "sam-lee", state: "approved", at: minutesAgo(300) },
      { login: "ana-ortiz", state: "commented", at: minutesAgo(200) },
    ],
    comment: { author: "ana-ortiz", mins: 200 },
    layout: { column: 1, group: 0, row: 0 },
    dependsOn: ["events-svc#210"],
    unmet: ["events-svc#210"],
    blocks: ["infra-cfg#44"],
  }),
  pr({
    repo: "infra-cfg",
    number: 44,
    ticket: "DEMO-102",
    title: "Add dashboard feature flag and routing",
    author: "you-demo",
    mine: true,
    stage: "waiting",
    stageLabel: "Waiting on dependency",
    health: "waiting",
    next: "Merge web-app#305 first",
    steps: ["blocked", "passed", "passed", "skipped", "skipped", "pending"],
    requested: ["sam-lee"],
    layout: { column: 2, group: 0, row: 0 },
    dependsOn: ["web-app#305", "events-svc#210"],
    unmet: ["web-app#305", "events-svc#210"],
  }),
  pr({
    repo: "web-app",
    number: 310,
    ticket: "DEMO-110",
    title: "Fix pagination on the invoices table",
    author: "you-demo",
    mine: true,
    stage: "ready",
    stageLabel: "Ready to merge",
    health: "good",
    next: "Merge it",
    steps: ["passed", "passed", "passed", "passed", "passed", "passed", "passed"],
    approvals: 2,
    reviewers: [
      { login: "sam-lee", state: "approved", at: minutesAgo(60) },
      { login: "ana-ortiz", state: "approved", at: minutesAgo(45) },
    ],
    comment: { author: "sam-lee", mins: 60 },
    layout: { column: 0, group: 1, row: 0 },
  }),
  pr({
    repo: "docs-site",
    number: 12,
    ticket: "DEMO-120",
    title: "Document the public API rate limits",
    author: "robin-k",
    stage: "needs_review",
    stageLabel: "Needs review",
    health: "waiting",
    next: "Review this PR",
    steps: ["passed", "passed", "passed", "passed", "passed", "pending"],
    requested: ["you-demo", "ana-ortiz"],
    layout: { column: 0, group: 2, row: 0 },
  }),
  pr({
    repo: "web-app",
    number: 312,
    ticket: "DEMO-130",
    title: "Experiment with a compact navigation bar",
    author: "you-demo",
    mine: true,
    draft: true,
    stage: "draft",
    stageLabel: "Draft",
    health: "neutral",
    next: "Mark ready when done",
    steps: ["passed", "passed", "passed", "pending", "pending", "pending"],
    dnm: [{ sha: "a1b2c3d", message: "DO NOT MERGE: temporary debug banner" }],
    layout: { column: 0, group: 3, row: 0 },
  }),
  pr({
    repo: "events-svc",
    number: 215,
    ticket: "DEMO-140",
    title: "Retry failed deliveries with backoff",
    author: "you-demo",
    mine: true,
    stage: "failed",
    stageLabel: "Smoke tests failing",
    health: "bad",
    next: "Fix the smoke tests",
    steps: ["passed", "passed", "passed", "passed", "failed", "pending"],
    smokeFailed: true,
    approvals: 1,
    reviewers: [{ login: "sam-lee", state: "changes_requested", at: minutesAgo(30) }],
    comment: { author: "sam-lee", mins: 30 },
    layout: { column: 0, group: 4, row: 0 },
  }),
  pr({
    repo: "web-app",
    number: 290,
    ticket: "DEMO-090",
    title: "Upgrade the charting library",
    author: "you-demo",
    mine: true,
    state: "merged",
    stage: "merged",
    stageLabel: "Merged",
    health: "done",
    next: "",
    steps: ["passed", "passed", "passed", "passed", "passed", "passed", "passed", "passed"],
    approvals: 2,
    layout: { column: 0, group: 5, row: 0 },
  }),
];

const edges: BoardEdge[] = [
  edge("web-app#305", "events-svc#210", "depends_on", false, "Requires the order-created event"),
  edge("infra-cfg#44", "web-app#305", "stacked_on", false, "Branch is based on web-app#305"),
  edge("infra-cfg#44", "events-svc#210", "depends_on", false, "Needs the event schema deployed"),
  edge("web-app#305", "DEMO-103", "routed_to", true, "Traffic routed to the backfill path"),
];

export function prBoardSnapshot(): BoardSnapshot {
  return {
    schema_version: 1,
    generated_at: minutesAgo(3),
    viewer: "you-demo",
    org: "demo-org",
    refresh_interval_seconds: 600,
    summary: {
      my_open: 5,
      my_ready_to_merge: 1,
      my_waiting_on_dependency: 2,
      my_recently_merged: 1,
      by_stage: {},
    },
    nodes,
    edges,
    groups: [
      { index: 0, nodes: ["events-svc#210", "DEMO-103", "web-app#305", "infra-cfg#44"] },
      { index: 1, nodes: ["web-app#310"] },
      { index: 2, nodes: ["docs-site#12"] },
      { index: 3, nodes: ["web-app#312"] },
      { index: 4, nodes: ["events-svc#215"] },
      { index: 5, nodes: ["web-app#290"] },
    ],
    events: [],
    errors: [],
    refreshing: false,
    last_error: null,
    last_attempt: minutesAgo(3),
  };
}

/** Answers prboard.* RPCs in mock mode; `?mock=1&prboard=offline` makes the service look down. */
export async function prBoardRpc(method: string): Promise<BoardSnapshot> {
  if (new URLSearchParams(location.search).get("prboard") === "offline") {
    throw new Error("board service offline");
  }
  if (method === "prboard.refresh") await new Promise((done) => setTimeout(done, 2000));
  return prBoardSnapshot();
}

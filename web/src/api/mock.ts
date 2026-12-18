import { mockHistory } from "@/features/jira/mockHistory";
import { memoryFixtures } from "./mockMemory";
import { prBoardRpc } from "./mockPrBoard";
import { defaultRole } from "@/features/memory/memory";
import type {
  ChatLogEntry,
  ErrorGroup,
  LogEntry,
  Memory,
  Role,
  RoleProposal,
  UsageEvent,
  UsageRow,
  UsageSummary,
  YouMemory,
  YouRepeat,
  AppState,
  BoardNote,
  MetricGPU,
  OverviewMetrics,
  Routine,
  SlackInboxItem,
  Todo,
  BulkAction,
  ClaudeEvent,
  ClientMsg,
  Job,
  Knowledge,
  NewBoardNote,
  NewSession,
  Project,
  ServerMsg,
  Session,
  Terminal,
  Workstream,
} from "@/types";
import type { ChildInfo } from "@/features/chat/childState";
import { mockToolsApi } from "./mockTools";
import { mockActivityApi, recordMockDelete, takeMockDeleted } from "./mockActivity";
import { mockResearchApi } from "./mockResearch";
import { mockRecipesApi } from "./mockRecipes";
import { mockShoppingApi } from "./mockShopping";
import { mockPortalsApi } from "./mockPortals";
import { createMockTickets } from "./mockTickets";
import {
  MOCK_NODE_SKILLS,
  mockAIHealth,
  MOCK_GPU_MEMORY,
  mockGPU,
  setMockGPU,
  mockSettingsApi,
  mockTranscribeEnabled,
} from "./mockSettings";
import {
  acmeAnalyses,
  acmeHistory,
  acmeNotes,
  acmeProject,
  acmeSessions,
  acmeTerminals,
  acmeTickets,
  acmeWorkstreams,
} from "./mockAcme";

const fixtureLoaders = import.meta.glob("./fixtures/real-*.json", { import: "default" }) as Record<
  string,
  () => Promise<any[]>
>;
const realFixtures: Record<string, any[]> = Object.fromEntries(
  await Promise.all(
    Object.entries(fixtureLoaders).map(async ([key, load]) => [key, await load()] as const),
  ),
);

const now = Date.now();
const iso = (ago: number) => new Date(now - ago).toISOString();

const state: AppState = {
  nodes: [
    {
      id: "n-work",
      hostname: "alex-xps",
      os: "linux",
      arch: "amd64",
      version: "0.2.0",
      online: true,
      agents: [
        { name: "claude", kind: "claude", version: "2.1.0" },
        { name: "claude-team", kind: "claude", version: "2.1.0" },
        { name: "codex", kind: "codex", version: "0.162.0" },
      ],
      features: ["jira", "vpn", "prboard"],
    },
    {
      id: "n-aff",
      hostname: "aff-thinkpad",
      os: "linux",
      arch: "amd64",
      version: "0.1.0",
      online: true,
      agents: [{ name: "copilot", kind: "copilot", version: "0.0.370" }],
      features: ["vpn"],
    },
    {
      id: "n-off",
      hostname: "side-gig",
      os: "linux",
      arch: "amd64",
      version: "0.1.0",
      online: false,
      wakeable: true,
      agents: [{ name: "claude", kind: "claude" }],
    },
  ],
  projects: [
    acmeProject,
    {
      id: "p1",
      name: "Acme Platform",
      color: "#a277ff",
      node_id: "n-work",
      default_agent: "claude",
      default_cwd: "/home/me/acme",
      jira_board: 593,
      links: [
        { label: "Jira board", url: "https://acme.atlassian.net" },
        { label: "Slack", url: "https://acme.slack.com" },
      ],
      notes_md: "# Acme\n\n- Use pnpm, not npm\n- Staging deploy: `make deploy-staging`\n",
    },
    {
      id: "p2",
      name: "Affiliate Co",
      color: "#61ffca",
      node_id: "n-aff",
      default_agent: "copilot",
      default_cwd: "/home/me/aff",
      links: [],
      notes_md: "",
    },
    {
      id: "p3",
      name: "Personal",
      color: "#ffca85",
      node_id: "n-off",
      default_agent: "claude",
      default_cwd: "/home/me/side",
      powers: true,
      links: [],
      notes_md: "",
    },
    // Quick-chat mockup: projects the routing hint can point at.
    {
      id: "p-beta",
      name: "Beta",
      color: "#ff7ab2",
      node_id: "n-aff",
      default_agent: "copilot",
      default_cwd: "/home/me/beta",
      links: [],
      notes_md: "",
    },
    {
      id: "p-delta",
      name: "Delta",
      color: "#8fd16a",
      node_id: "n-work",
      default_agent: "claude",
      default_cwd: "/home/me/delta",
      links: [],
      notes_md: "",
    },
  ],
  sessions: [
    {
      id: "s-aff-1",
      project_id: "p-beta",
      node_id: "n-aff",
      agent: "copilot",
      cwd: "/home/me/beta",
      title: "Summarize the thread in #payments-oncall about the settlement delay",
      status: "idle",
      created_at: iso(5400e3),
    },
    {
      id: "s-delta-1",
      project_id: "p-delta",
      node_id: "n-work",
      agent: "claude",
      cwd: "/home/me/delta",
      title: "PROJ-212 venue schedule export",
      status: "exited",
      created_at: iso(30000e3),
    },
    {
      id: "s1",
      project_id: "p1",
      node_id: "n-work",
      agent: "claude",
      cwd: "/home/me/acme",
      title: "Fix flaky retry test",
      model: "claude-sonnet-5-5",
      status: "idle",
      cli_session_id: "cli-s1",
      background_tasks: 2,
      created_at: iso(3600e3),
    },
    {
      id: "s2",
      project_id: "p1",
      node_id: "n-work",
      agent: "claude-team",
      cwd: "/home/me/acme",
      title: "Review PR 482",
      starred: true,
      status: "exited",
      created_at: iso(86400e3),
    },
    {
      id: "s3",
      project_id: "p2",
      node_id: "n-aff",
      agent: "copilot",
      cwd: "/home/me/aff",
      title: "Explain build setup",
      starred: true,
      status: "idle",
      created_at: iso(7200e3),
    },
    {
      id: "s-perm",
      project_id: "p1",
      node_id: "n-work",
      agent: "claude",
      cwd: "/home/me/acme",
      title: "Permission demo",
      status: "running",
      created_at: iso(600e3),
    },
    {
      id: "s-ask",
      project_id: "p1",
      node_id: "n-work",
      agent: "claude",
      cwd: "/home/me/acme",
      title: "Question demo",
      status: "running",
      created_at: iso(500e3),
    },
    {
      id: "s-stop",
      project_id: "p1",
      node_id: "n-work",
      agent: "claude",
      cwd: "/home/me/acme",
      title: "Stopped turn demo",
      status: "idle",
      created_at: iso(450e3),
    },
    {
      id: "s-run",
      project_id: "p2",
      node_id: "n-aff",
      agent: "copilot",
      cwd: "/home/me/aff",
      title: "Refactor feed loader",
      status: "running",
      created_at: iso(240e3),
    },
    {
      id: "s-sleep",
      project_id: "p1",
      node_id: "n-work",
      agent: "claude",
      cwd: "/home/me/acme",
      title: "Sleeping chat",
      starred: true,
      status: "sleeping",
      created_at: iso(5400e3),
    },
    {
      id: "s-codex",
      project_id: "p-win",
      node_id: "n-work",
      agent: "codex",
      cwd: "/home/me/work/acme",
      title: "MP-1223: Shopify inventory reconciliation",
      status: "sleeping",
      created_at: iso(2400e3),
      cli_session_id: "T1",
    },
  ],
  terminals: [
    {
      id: "t1",
      project_id: "p1",
      node_id: "n-work",
      cwd: "/home/me/acme",
      title: "shell",
      status: "open",
      created_at: iso(1800e3),
    },
    {
      id: "t2",
      project_id: "p1",
      node_id: "n-work",
      cwd: "/home/me/acme",
      title: "old shell",
      status: "exited",
      created_at: iso(7200e3),
    },
    ...acmeTerminals,
  ],
  workstreams: acmeWorkstreams,
  work_tickets: [],
  todos: [
    {
      id: 1,
      project_id: "p1",
      session_id: "s1",
      workstream_id: "",
      ticket_key: "",
      title: "Replace the retry sleep with a fake clock",
      body_md:
        "The flaky retry test sleeps 2s per attempt. Inject `clock.Fake` into `retry.Do` so " +
        "the test runs instantly.\n\n- `internal/retry/retry.go`\n- `internal/retry/" +
        "retry_test.go`",
      status: "open",
      created_at: iso(50 * 60e3),
      done_at: "",
    },
    {
      id: 2,
      project_id: "p1",
      session_id: "s2",
      workstream_id: "",
      ticket_key: "",
      title: "Follow up on PR 482 pagination edge case",
      body_md:
        "Reviewer asked what happens when `cursor` is past the end. Add a test and an " +
        "empty-page response.",
      status: "open",
      created_at: iso(20 * 3600e3),
      done_at: "",
    },
    {
      id: 4,
      project_id: "p1",
      session_id: "",
      workstream_id: "",
      ticket_key: "",
      title: "Compare used GPU prices against the 13 Nov baseline (for todo #42)",
      body_md:
        'Baseline for todo #42 "Pick a desktop GPU to replace the Zephyrus M16". The budget ' +
        "is fairly low (exact number not given yet). When asked, re-run the Marketplace " +
        "search and diff against the baseline.\n\n- RTX 3060 12 GB: ~COP 900k\n- RX 6700 XT: " +
        "~COP 1.1M",
      status: "open",
      created_at: iso(2 * 86400e3),
      done_at: "",
    },
    {
      id: 3,
      project_id: "p2",
      session_id: "s3",
      workstream_id: "",
      ticket_key: "",
      title: "Document the build matrix in the README",
      body_md: "",
      status: "done",
      created_at: iso(3 * 86400e3),
      done_at: iso(86400e3),
    },
  ],
  routines: [
    {
      id: 1,
      project_id: "p-win",
      title: "Morning updates",
      instructions_md:
        "Check my Slack DMs and mentions, my Jira tickets in the current sprint and my open " +
        "PRs. Give me a short list of what changed overnight and what needs me today.",
      learnings_md:
        "- Start with `slack.unread`; DMs from the PM matter most.\n- Jira: only the current " +
        "sprint on board 593.\n- Skip PRs with no new activity since the last run.",
      schedule: { kind: "weekdays", time: "08:30", tz: "America/Panama" },
      agent: "",
      enabled: true,
      runs: 12,
      last_run_at: iso(3 * 3600e3),
      last_session_id: "s1",
      next_run_at: new Date(Date.now() + 18 * 3600e3).toISOString(),
      created_at: iso(14 * 86400e3),
    },
    {
      id: 2,
      project_id: "p-win",
      title: "Release notes draft",
      instructions_md:
        "Collect merged PRs since the last release tag and draft release notes grouped by area.",
      learnings_md: "",
      schedule: { kind: "manual" },
      agent: "codex",
      enabled: true,
      runs: 0,
      last_run_at: "",
      last_session_id: "",
      next_run_at: "",
      created_at: iso(86400e3),
    },
  ],
};
state.sessions.unshift(...acmeSessions);
/** Every chat started from id, at any depth. */
function mockTree(id: string): Session[] {
  const out: Session[] = [];
  for (let frontier = [id]; frontier.length;) {
    const kids = state.sessions.filter((item) => frontier.includes(item.parent_id ?? "\0"));
    out.push(...kids);
    frontier = kids.map((item) => item.id);
  }
  return out;
}
// Long-chat handoff: a 182k parent already continued in Part 2 and Part 3, a 176k chat that
// still shows the banner, and a normal 64k chat.
const handoffAgo = (ms: number) => new Date(Date.now() - ms).toISOString();
const handoffStatus: Record<string, Session["status"]> = {
  "s-long": "idle",
  "s-long-2": "idle",
  "s-long-3": "running",
  "s-mid": "idle",
  "s-big": "idle",
};
const handoffBase = {
  project_id: "p-win",
  node_id: "n-work",
  agent: "claude-team",
  cwd: "/home/alex/work/acme/sample-tracker-svc",
  model: "claude-opus-5-5",
  source: "live" as const,
};
state.sessions.unshift(
  {
    ...handoffBase,
    id: "s-long",
    title: "Sample export rewrite",
    status: "idle",
    context_tokens: 182_000,
    cli_session_id: "cli-s-long",
    created_at: handoffAgo(30 * 3600e3),
    updated_at: handoffAgo(20 * 60e3),
  },
  {
    ...handoffBase,
    id: "s-long-2",
    title: "Sample export rewrite: tests and cleanup",
    status: "idle",
    context_tokens: 158_000,
    parent_id: "s-long",
    summary: "Tests green, cleanup merged to master, deployed as d-4412. Nothing left for you.",
    cli_session_id: "cli-s-long-2",
    created_at: handoffAgo(10 * 3600e3),
    updated_at: handoffAgo(3 * 3600e3),
  },
  {
    ...handoffBase,
    id: "s-long-3",
    title: "Sample export rewrite: PR and rollout",
    status: "running",
    context_tokens: 41_000,
    parent_id: "s-long",
    cli_session_id: "cli-s-long-3",
    created_at: handoffAgo(2 * 3600e3),
    updated_at: handoffAgo(60e3),
  },
  {
    ...handoffBase,
    id: "s-mid",
    title: "Retention policy edge cases",
    starred: true,
    status: "idle",
    context_tokens: 64_000,
    cli_session_id: "cli-s-mid",
    created_at: handoffAgo(5 * 3600e3),
    updated_at: handoffAgo(40 * 60e3),
  },
  {
    ...handoffBase,
    id: "s-big",
    title: "Audit log ingestion",
    starred: true,
    status: "idle",
    context_tokens: 176_000,
    cli_session_id: "cli-s-big",
    created_at: handoffAgo(8 * 3600e3),
    updated_at: handoffAgo(15 * 60e3),
  },
);
const tickets = acmeTickets.slice();
const analyses = { ...acmeAnalyses };
let board: BoardNote[] = acmeNotes.slice();
const tombstones = new Set<string>();

const history: Record<string, ClaudeEvent[]> = {};
for (const [path, frames] of Object.entries(realFixtures)) {
  const id = path.match(/real-([0-9a-f]+)\.json$/)?.[1];
  if (!id || !Array.isArray(frames)) continue;
  const sid = `real-${id.slice(0, 8)}`;
  history[sid] = frames.map((frame) => frame?.event ?? frame);
  state.sessions.push({
    id: sid,
    project_id: "p1",
    node_id: "n-work",
    agent: "claude",
    cwd: "/tmp",
    title: `Real transcript ${id.slice(0, 6)}`,
    status: "idle",
    created_at: iso(1000e3),
  });
}

const slackInbox: SlackInboxItem[] = [
  {
    id: 2,
    node_id: "n-work",
    kind: "mention",
    channel: "C2",
    ts: "1792700000.000200",
    read: false,
    created_at: new Date(Date.now() - 40 * 60e3).toISOString(),
    note: {
      kind: "mention",
      channel: "C2",
      channel_kind: "channel",
      channel_name: "eng-platform",
      user_name: "Priya Shah",
      text: "@Alex can you sanity-check the retention job before we ship?",
      ts: "1792700000.000200",
    },
  },
  {
    id: 1,
    node_id: "n-work",
    kind: "thread",
    channel: "",
    ts: "",
    read: true,
    created_at: new Date(Date.now() - 5 * 3600e3).toISOString(),
    note: { kind: "thread", channel: "", text: "New replies in threads that mention you" },
  },
];
// ?away=1: a day's worth of unread Slack across three projects, for the "While you were away" card.
if (new URLSearchParams(location.search).get("away") === "1") {
  const mins = (count: number) => new Date(Date.now() - count * 60e3).toISOString();
  const away = (
    id: number,
    node_id: string,
    kind: SlackInboxItem["kind"],
    ago: number,
    note: Omit<SlackInboxItem["note"], "kind">,
  ) =>
    slackInbox.push({
      id,
      node_id,
      kind,
      channel: note.channel,
      ts: note.ts ?? "",
      read: false,
      created_at: mins(ago),
      note: { kind, ...note },
    });
  away(10, "n-work", "message", 12, {
    channel: "C9",
    channel_kind: "channel",
    channel_name: "ci-alerts",
    user_name: "Buildkite",
    ts: "1792700100.000100",
    text:
      "*Attention:* build #4821 failed on `main` :warning:\n" +
      "\u2022 `make test-integration` timed out after 20m\n" +
      "\u2022 `lint` passed\n" +
      "\u2022 Retry from the pipeline page or ask in #eng-platform",
  });
  away(11, "n-work", "thread", 95, {
    channel: "C3",
    channel_kind: "channel",
    channel_name: "delta-gamma-platform-engineering",
    user_name: "Marcus Lee",
    ts: "1792700200.000100",
    thread_ts: "1792690000.000100",
    in_thread: true,
    text: "Looks right to me, I'll merge it after standup :+1:",
  });
  away(12, "n-aff", "dm", 180, {
    channel: "D2",
    channel_kind: "im",
    channel_name: "Dana Rivers",
    user_name: "Dana Rivers",
    ts: "1792700300.000100",
    text: "Hey, quick one: could you pair on *MP-917* this afternoon?",
  });
  away(13, "n-aff", "mention", 400, {
    channel: "C4",
    channel_kind: "channel",
    channel_name: "beta-launch",
    user_name: "Sam Ortiz",
    ts: "1792700400.000100",
    text: "<!here> @Alex the staging cert expires Friday, can you own the renewal?",
  });
  away(14, "n-off", "message", 700, {
    channel: "C5",
    channel_kind: "channel",
    channel_name: "general",
    user_name: "Priya Shah",
    ts: "1792700500.000100",
    text: "Lunch is on the 4th floor today :pizza:",
  });
  away(15, "n-work", "message", 900, {
    channel: "C2",
    channel_kind: "channel",
    channel_name: "eng-platform",
    user_name: "Chen Wu",
    ts: "1792700600.000100",
    text: "Deploy window moved to 4 PM",
  });
  away(16, "n-work", "dm", 1000, {
    channel: "D3",
    channel_kind: "im",
    channel_name: "Chen Wu",
    user_name: "Chen Wu",
    ts: "1792700700.000100",
    text: "ping me when you're back",
  });
}
const notes: Record<string, string> = Object.fromEntries(
  state.projects.map((project) => [project.id, project.notes_md]),
);
let emitSessions: (serverMsg: ServerMsg) => void = () => {};
/** Adds an event to a chat and streams it to whoever watches it (set once the mock hub is up). */
let pushMockEvent: (id: string, event: ClaudeEvent) => void = () => {};
const pushSession = (id: string) => {
  const sessionItem = state.sessions.find((session) => session.id === id);
  if (sessionItem) emitSessions({ type: "session.updated", session: structuredClone(sessionItem) });
};
const jobs: Job[] = [
  {
    id: "job-import",
    kind: "import",
    project_id: "p-win",
    status: "running",
    done: 37,
    total: 112,
    message: "Importing claude-team history under ~/work/acme",
  },
];
let limitPause: { agent: string; retry_at: string; message: string } | undefined;
// Draft flag: ?aboutyou=empty shows the empty "About you" setup (kept for the session).
if (new URLSearchParams(location.search).get("aboutyou") === "empty")
  sessionStorage.setItem("sw.aboutyou", "empty");
const slackExpired = new URLSearchParams(location.search).get("slackexpired") === "1";
const mockLogin = new URLSearchParams(location.search).get("login") === "1";
let loggedIn = !mockLogin;
const unauthorized = () => Object.assign(new Error("unauthorized"), { status: 401 });

function knowledgeOf(pid: string): Knowledge {
  const ss = state.sessions.filter((session) => session.project_id === pid);
  const live = (session: Session) =>
    session.status === "running" || session.status === "idle" || session.status === "tui";
  const wss = state.workstreams.filter((workstream) => workstream.project_id === pid);
  return {
    workstreams: wss.map((workstream) => ({
      ...workstream,
      session_count: ss.filter((session) => session.workstream_id === workstream.id).length,
      live_count: ss.filter((session) => session.workstream_id === workstream.id && live(session))
        .length,
    })),
    tickets: tickets
      .filter((ticket) => ticket.project_id === pid)
      .map((ticket) => ({
        ...ticket,
        session_ids: ss
          .filter((session) => (session.ticket_keys ?? []).includes(ticket.key))
          .map((session) => session.id),
      })),
    unsorted_count: ss.filter(
      (session) =>
        !session.workstream_id ||
        !wss.some((workstream) => workstream.id === session.workstream_id),
    ).length,
  };
}

function runAnalysis(id: string) {
  const session = state.sessions.find((session) => session.id === id);
  if (!session) return;
  session.analysis_status = "pending";
  pushSession(id);
  setTimeout(() => {
    session.analysis_status = "running";
    pushSession(id);
  }, 600);
  setTimeout(() => {
    session.analysis_status = "done";
    session.summary ||= `Discussed ${session.title.toLowerCase()}; next step is to verify on staging.`;
    analyses[id] = {
      session_id: id,
      status: "done",
      model: "sonnet",
      analyzed_seq: 12,
      updated_at: new Date().toISOString(),
      result: {
        ...(analyses[id]?.result ?? {}),
        one_line: session.summary,
        outcome: analyses[id]?.result?.outcome ?? "in_progress",
        summary_md: session.summary,
        decisions: [],
        learnings: [],
        files: [],
        open_questions: [],
        tags: [],
      },
    };
    pushSession(id);
  }, 2600);
}
let counter = 100;
const uid = (text: string) => `${text}${++counter}`;
const sleep = (ms: number) => new Promise((callback) => setTimeout(callback, ms));

let memories: Memory[] = [],
  roles: Role[] = [];
// Quick-chat mockup projects (p-beta, p-delta, p3) have no mock roles/memories.
// They only exist for the routing hint; give them empty fixtures.
const QUICK_CHAT_PROJECTS = new Set(["p-beta", "p-delta", "p3"]);
for (const project of state.projects) {
  if (QUICK_CHAT_PROJECTS.has(project.id)) {
    continue;
  }
  const memoryFixturesItem = memoryFixtures(
    project.id,
    state.workstreams.filter((workstream) => workstream.project_id === project.id),
    state.sessions.find((session) => session.project_id === project.id)?.id ?? "",
  );
  memories.push(...memoryFixturesItem.memories);
  roles.push(...memoryFixturesItem.roles);
}
const youAt = new Date().toISOString();
const youRow = (id: string, title: string, body_md: string, extra: Partial<YouMemory> = {}) =>
  ({
    id,
    kind: "preference",
    title,
    body_md,
    status: "active",
    source: "user",
    source_ids: [],
    seen_in: [],
    hash: id,
    enabled: true,
    created_at: youAt,
    updated_at: youAt,
    ...extra,
  }) as YouMemory;
const youEmpty = sessionStorage.getItem("sw.aboutyou") === "empty";
let youRows: YouMemory[] = youEmpty
  ? []
  : [
      youRow(
        "y1",
        "Reply briefly",
        "Straight to the point, no walls of text; technical detail only when needed.",
      ),
      youRow("y2", "Call me Boss", "Address me as Boss in every reply."),
      youRow(
        "y3",
        "No Claude attribution in commits",
        "Leave Co-Authored-By and generated-with lines out of commits and PRs.",
      ),
      youRow(
        "y4",
        '"Go" means commit, merge and deploy',
        "When I say go, commit, merge to master and deploy straight away.",
      ),
    ];
let youRepeats: YouRepeat[] = youEmpty
  ? []
  : [
      {
        key: "r1",
        title: "Use amber, not red, for non-error states",
        body_md: "Warnings and in-progress states use the amber token.",
        kind: "preference",
        seen_in: ["Personal", "Delta"],
        copies: 3,
        member_ids: [],
      },
      {
        key: "r2",
        title: "Check at phone width first",
        body_md: "Design and verify UI at 390px before desktop.",
        kind: "preference",
        seen_in: ["Personal", "Mordecai"],
        copies: 2,
        member_ids: [],
      },
    ];
const youPush = () => emitSessions({ type: "memory.updated", project_id: "" });
let proposals: RoleProposal[] = [];
for (const project of state.projects) {
  const mine = roles.filter((role) => role.project_id === project.id).slice(0, 3);
  const edits = [
    {
      current: [
        "Work in a worktree, test, then merge to master.",
        "Address the user as Boss.",
        "Never add Claude attribution to commits.",
        "Open a PR for every change.",
        "Check phone width (390px) first.",
      ],
      next: [
        "Work in a worktree, test, then merge to master.",
        "Draft UI in mock mode and screenshot before committing.",
        "Check phone width (390px) first.",
      ],
      moved: [
        { text: "Address the user as Boss.", to: "you" },
        { text: "Never add Claude attribution to commits.", to: "you" },
      ],
    },
    {
      current: ["Keep PRs small and focused.", "Deploy runs via ssh hub and the deploy script."],
      next: ["Keep PRs small and focused.", "Squash-merge once e2e is green."],
      moved: [{ text: "Deploy runs via ssh hub and the deploy script.", to: "project" }],
    },
    {
      current: ["Review for correctness before style."],
      next: ["Review for correctness before style.", "Flag red used for non-error states."],
      moved: [],
    },
  ];
  mine.forEach((role, index) => {
    const edit = edits[index];
    role.instructions_md = edit.current.map((line) => `- ${line}`).join("\n");
    proposals.push({
      id: `rp-${role.id}`,
      project_id: project.id,
      role_id: role.id,
      name: role.name,
      description: role.description,
      current_md: role.instructions_md,
      instructions_md: edit.next.map((line) => `- ${line}`).join("\n"),
      workstream_ids: role.workstream_ids,
      moved: edit.moved as RoleProposal["moved"],
      created_at: youAt,
    });
  });
}
function preview(id: string) {
  const session = state.sessions.find((session) => session.id === id)!;
  const role = session.memory_off
    ? undefined
    : (roles.find((role) => role.enabled && role.id === session.role_id) ??
      defaultRole(
        roles.filter((role) => role.project_id === session.project_id),
        session.workstream_id,
      ));
  const ms = session.memory_off
    ? []
    : memories.filter(
        (memory) =>
          memory.enabled &&
          memory.project_id === session.project_id &&
          (memory.scope === "project" ||
            (memory.scope === "workstream" && memory.workstream_id === session.workstream_id) ||
            (memory.scope === "chat" && memory.session_id === session.id)),
      );
  const text = [
    role?.instructions_md ?? "",
    ...ms.map((memory) => `${memory.title}\n${memory.body_md}`),
  ].join("\n\n");
  return {
    role_id: role?.id ?? "",
    memory_ids: ms.map((memory) => memory.id),
    bytes: new TextEncoder().encode(text).length,
    text,
    system_append: text,
  };
}
function memoryPush(project_id: string, role = false) {
  emitSessions({ type: role ? "roles.updated" : "memory.updated", project_id });
}
function assignRole(role: Role) {
  if (role.enabled)
    for (const other of roles) {
      if (other.id === role.id || other.project_id !== role.project_id) continue;
      if (role.is_project_default) other.is_project_default = false;
      other.workstream_ids = other.workstream_ids.filter((id) => !role.workstream_ids.includes(id));
    }
}
const mockWatches = new Set<string>();
const chatLogRows: ChatLogEntry[] = (() => {
  const iso = (hours: number) => new Date(Date.now() - hours * 3600e3).toISOString();
  const base = {
    project_id: "p1",
    agent: "claude-team",
    model: "claude-opus-5-5",
    routing: {},
    tags: [],
    files: [],
    ticket_keys: [],
    outcome: "",
    summary_md: "",
  };
  return [
    {
      ...base,
      session_id: "log-1",
      title: "Fix the flaky upload retry",
      created_at: iso(30),
      ended_at: iso(2),
      end_kind: "delete",
      role_history: [{ role_id: "r1", role_name: "Builder", at: iso(30), by: "start" }],
      workstream_name: "Uploads",
      workstream_id: "w1",
      ticket_keys: ["UP-212"],
      one_line: "Retries now back off and stop after five tries.",
      summary_md:
        "- Found the retry loop ignoring the abort signal\n- Added backoff with a cap\n" +
        "- Added a test for the cancelled case",
      outcome: "done",
      tags: ["uploads", "retry"],
      files: ["src/upload/retry.ts", "src/upload/retry.test.ts"],
      cost_usd: 1.84,
      user_turns: 9,
      first_message: "The upload retry sometimes fires after the user cancels. Can you look?",
    },
    {
      ...base,
      session_id: "log-2",
      title: "Try the new sidebar layout",
      created_at: iso(52),
      ended_at: iso(26),
      end_kind: "incinerate",
      agent: "codex",
      model: "gpt-5.2-codex",
      role_history: [],
      workstream_name: "",
      workstream_id: "",
      cost_usd: 0.12,
      user_turns: 2,
      first_message: "Sketch a sidebar with two columns, just to see it.",
    },
    {
      ...base,
      session_id: "log-3",
      title: "Plan the billing export",
      created_at: iso(120),
      ended_at: iso(75),
      end_kind: "delete",
      role_history: [
        { role_id: "r2", role_name: "Researcher", at: iso(120), by: "start" },
        { role_id: "r1", role_name: "Builder", at: iso(100), by: "change" },
        { role_id: "", role_name: "", at: iso(90), by: "role deleted" },
      ],
      workstream_name: "Billing",
      workstream_id: "w2",
      ticket_keys: ["BIL-40", "BIL-41"],
      one_line: "Chose a nightly CSV export over a live API.",
      summary_md:
        "- Compared a nightly CSV against a live API\n- Picked the CSV: simpler, fits the audit need\n" +
        "- Switched to Builder to stub the job",
      outcome: "partial",
      tags: ["billing"],
      files: ["docs/billing-export.md"],
      cost_usd: 3.4,
      user_turns: 21,
      first_message: "What would it take to export billing data for the auditors?",
    },
  ] as ChatLogEntry[];
})();
const errorLog: (LogEntry & { fingerprint: string })[] = (() => {
  const at = (count: number) => Date.now() - count * 3600e3;
  return [
    {
      at: at(30),
      source: "hub" as const,
      level: "error" as const,
      message:
        "Hub froze: its lock was held 30s by hub.(*Hub).patchSessionRow (hub/" +
        "knowledge.go:385); restarting",
      detail: "goroutine 1712 [sync.Mutex.Lock]:\n…",
      fingerprint: "f1",
    },
    {
      at: at(5),
      source: "hub" as const,
      level: "warn" as const,
      message: "hub lock held long held=6s by=hub.(*Hub).reconcile (hub/hub.go:466)",
      fingerprint: "f2",
    },
    {
      at: at(2),
      source: "browser" as const,
      level: "error" as const,
      message: 'TypeError: can\'t access property "name", n is undefined',
      detail: "render@/assets/SlackPage.js:1:200",
      view: "slack",
      device: "phone",
      fingerprint: "f3",
    },
    {
      at: at(1),
      source: "browser" as const,
      level: "error" as const,
      message: 'TypeError: can\'t access property "name", n is undefined',
      detail: "render@/assets/SlackPage.js:1:200",
      view: "slack",
      device: "desktop",
      fingerprint: "f3",
    },
  ];
})();
const usageTrail: UsageEvent[] = (() => {
  const at = (count: number) => Date.now() - count * 3600e3;
  const ev = (
    count: number,
    kind: UsageEvent["kind"],
    view: string,
    name = "",
    ms = 0,
    device: UsageEvent["device"] = "desktop",
  ): UsageEvent => ({ at: at(count), device, kind, view, name, ms });
  return [
    ev(30, "view", "slack/activity", "", 540_000),
    ev(29.8, "action", "slack/activity", "Conversations › Direct messages"),
    ev(29.7, "view", "slack/dms", "", 300_000),
    ev(26, "view", "jira/board", "", 420_000),
    ev(25.9, "call", "jira/board", "jira.board"),
    ev(25.8, "action", "jira/board", "Jira view › Backlog"),
    ev(25.7, "view", "jira/backlog", "", 120_000),
    ev(5, "view", "overview", "", 60_000, "phone"),
    ev(4.9, "action", "overview", "Mark as read", 0, "phone"),
    ev(4, "view", "chat", "", 900_000),
    ev(3.9, "key", "chat", "Ctrl+K"),
    ev(2, "view", "slack/activity", "", 240_000),
    ev(1.9, "call", "slack/activity", "slack.activity"),
    ev(1, "view", "github", "", 180_000),
    ev(0.9, "view", "pr/files", "", 200_000),
  ];
})();

let reserve = 80;
/**
 * Whisper 12 jobs (9 audio minutes), Jeff 30 routes and Qwen 18 routes (1,800 in / 60 out tokens
 * each) over 14 days, scaled for the range asked for. The money follows the hub's default prices.
 */
function mockGPUMetrics(days: number, day: (i: number) => string): MetricGPU {
  const prices = {
    whisper_per_minute_usd: 0.006,
    route_input_per_mtok_usd: 0.1,
    route_output_per_mtok_usd: 0.5,
    kwh_usd: 0.2,
  };
  const models = [
    { model: "whisper", jobs: 12, load: 2100, wait: 4200, vram: 1.6, loaded: 5400, busy: 380 },
    { model: "jeff", jobs: 30, load: 3400, wait: 260, vram: 2.7, loaded: 7800, busy: 640 },
    { model: "qwen", jobs: 18, load: 2900, wait: 310, vram: 2.3, loaded: 3600, busy: 250 },
  ] as const;
  const units = {
    whisper: { minutes: 9, inTok: 0, outTok: 0, wh: 0.9 },
    jeff: { minutes: 0, inTok: 30 * 420, outTok: 0, wh: 1.4 },
    qwen: { minutes: 0, inTok: 18 * 1800, outTok: 18 * 60, wh: 0.7 },
  };
  const scale = days / 14;
  const weight = (i: number, k: number) => Math.max(0, Math.sin(i * 1.3 + k * 2) + 1.2 - 0.6);
  const money = (m: (typeof models)[number]) => {
    const u = units[m.model];
    const cloud =
      (u.minutes * prices.whisper_per_minute_usd +
        (u.inTok / 1e6) * prices.route_input_per_mtok_usd +
        (u.outTok / 1e6) * prices.route_output_per_mtok_usd) *
      scale;
    const kwh = (u.wh / 1000) * scale;
    return { cloud, kwh, power: kwh * prices.kwh_usd };
  };
  const dayWeights = models.map((_, k) => Array.from({ length: days }, (_, i) => weight(i, k)));
  const daily = Array.from({ length: days }, (_, i) =>
    models.flatMap((m, k) => {
      const w = dayWeights[k][i];
      if (w <= 0) return [];
      const sum = dayWeights[k].reduce((a, b) => a + b, 0);
      const { cloud, power } = money(m);
      return [
        {
          day: day(i),
          model: m.model,
          loaded_sec: Math.round((m.loaded / 14) * (w + 0.6)),
          busy_sec: Math.round((m.busy / 14) * (w + 0.6)),
          saved_usd: ((cloud - power) * w) / sum,
        },
      ];
    }),
  ).flat();
  const total = models.reduce((sum, m) => sum + m.loaded * scale, 0);
  const rows = models
    .map((m) => {
      const u = units[m.model];
      const { cloud, kwh, power } = money(m);
      return {
        model: m.model,
        loads: Math.round((m.jobs / 3) * scale),
        jobs: Math.round(m.jobs * scale),
        jobs_by_kind:
          m.model === "whisper"
            ? { transcribe: Math.round(m.jobs * scale) }
            : { route: Math.round(m.jobs * scale) },
        busy_sec: m.busy * scale,
        loaded_sec: m.loaded * scale,
        avg_load_ms: m.load,
        avg_wait_ms: m.wait,
        vram_bytes: m.vram * 2 ** 30,
        share_pct: ((m.loaded * scale) / total) * 100,
        audio_minutes: u.minutes * scale,
        in_tokens: Math.round(u.inTok * scale),
        out_tokens: Math.round(u.outTok * scale),
        cloud_usd: cloud,
        power_usd: power,
        saved_usd: cloud - power,
        kwh,
      };
    })
    .sort((a, b) => b.loaded_sec - a.loaded_sec);
  const sum = (key: "cloud_usd" | "power_usd" | "kwh") =>
    rows.reduce((total, row) => total + row[key], 0);
  return {
    daily,
    models: rows,
    totals: {
      cloud_usd: sum("cloud_usd"),
      power_usd: sum("power_usd"),
      saved_usd: sum("cloud_usd") - sum("power_usd"),
      kwh: sum("kwh"),
    },
    prices,
  };
}

export const api = {
  memories: async (id: string, data: { text?: string } = {}) =>
    structuredClone(
      memories.filter(
        (memory) =>
          memory.project_id === id &&
          (!data.text ||
            `${memory.title} ${memory.body_md}`.toLowerCase().includes(data.text.toLowerCase())),
      ),
    ),
  createMemory: async (id: string, partial: Partial<Memory>) => {
    const memory = {
      id: uid("mem"),
      project_id: id,
      scope: "project",
      kind: "fact",
      source: "user",
      enabled: true,
      pinned: false,
      confidence: 1,
      source_session_ids: [],
      source_path: "",
      session_id: "",
      workstream_id: "",
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      ...partial,
    } as Memory;
    memories.push(memory);
    memoryPush(id);
    return structuredClone(memory);
  },
  updateMemory: async (id: string, partial: Partial<Memory>) => {
    const memory = memories.find((memory) => memory.id === id)!;
    Object.assign(memory, partial, { user_edited: true, updated_at: new Date().toISOString() });
    memoryPush(memory.project_id);
    return structuredClone(memory);
  },
  deleteMemory: async (id: string) => {
    const memory = memories.find((memory) => memory.id === id)!;
    memories = memories.filter((memory) => memory.id !== id);
    memoryPush(memory.project_id);
  },
  roles: async (id: string) => structuredClone(roles.filter((role) => role.project_id === id)),
  createRole: async (id: string, partial: Partial<Role>) => {
    const role = {
      id: uid("role"),
      project_id: id,
      source: "user",
      enabled: true,
      is_project_default: false,
      workstream_ids: [],
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      ...partial,
    } as Role;
    roles.push(role);
    assignRole(role);
    memoryPush(id, true);
    return structuredClone(role);
  },
  updateRole: async (id: string, partial: Partial<Role>) => {
    const role = roles.find((role) => role.id === id)!;
    Object.assign(role, partial);
    assignRole(role);
    memoryPush(role.project_id, true);
    return structuredClone(role);
  },
  deleteRole: async (id: string) => {
    const role = roles.find((role) => role.id === id)!;
    roles = roles.filter((role) => role.id !== id);
    for (const session of state.sessions)
      if (session.role_id === id) {
        session.role_id = "";
        pushSession(session.id);
      }
    memoryPush(role.project_id, true);
  },
  roleProposals: async (id: string) =>
    structuredClone(proposals.filter((proposal) => proposal.project_id === id)),
  acceptRoleProposal: async (id: string) => {
    const proposal = proposals.find((item) => item.id === id)!;
    const role = roles.find((item) => item.id === proposal.role_id);
    if (role) role.instructions_md = proposal.instructions_md;
    for (const move of proposal.moved)
      if (move.to === "you")
        youRows.push(
          youRow(uid("y"), move.text.replace(/\.$/, ""), move.text, { source: "promoted" }),
        );
    proposals = proposals.filter((item) => item.id !== id);
    memoryPush(proposal.project_id, true);
    youPush();
  },
  skipRoleProposal: async (id: string) => {
    const proposal = proposals.find((item) => item.id === id)!;
    proposals = proposals.filter((item) => item.id !== id);
    memoryPush(proposal.project_id, true);
  },
  you: async () =>
    structuredClone({
      memories: youRows.filter((row) => row.status === "active"),
      suggestions: youRows.filter((row) => row.status === "suggested"),
      repeats: youRepeats,
    }),
  addYou: async (partial: Partial<YouMemory>) => {
    const row = youRow(uid("y"), partial.title ?? "", partial.body_md ?? "");
    youRows.push(row);
    youPush();
    return structuredClone(row);
  },
  setupYou: async (body: { reply_style: string; work: string; tools: string }) => {
    const styles: Record<string, [string, string]> = {
      brief: [
        "Reply briefly",
        "Straight to the point, no walls of text; technical detail only when needed.",
      ],
      balanced: [
        "Balanced replies",
        "Explain the key reasoning, then the result; skip filler and long preambles.",
      ],
      detailed: [
        "Detailed replies",
        "Explain reasoning and trade-offs in full, with context and examples.",
      ],
    };
    const made = [
      styles[body.reply_style],
      body.work.trim() && ["Works on", body.work.trim()],
      body.tools.trim() && ["Daily tools", body.tools.trim()],
    ]
      .filter((pair): pair is [string, string] => !!pair)
      .map(([title, text]) => youRow(uid("y"), title, text, { source: "setup" }));
    youRows.push(...made);
    youPush();
    return structuredClone(made);
  },
  updateYou: async (id: string, partial: Partial<YouMemory>) => {
    const row = youRows.find((item) => item.id === id)!;
    Object.assign(row, partial);
    youPush();
    return structuredClone(row);
  },
  deleteYou: async (id: string) => {
    youRows = youRows.filter((row) => row.id !== id);
    youPush();
  },
  acceptYou: async (key: string) => {
    const repeat = youRepeats.find((item) => item.key === key);
    const row = repeat
      ? youRow(uid("y"), repeat.title, repeat.body_md, {
          source: "promoted",
          seen_in: repeat.seen_in,
        })
      : youRows.find((item) => item.id === key)!;
    row.status = "active";
    if (repeat) youRows.push(row);
    youRepeats = youRepeats.filter((item) => item.key !== key);
    youPush();
    return structuredClone(row);
  },
  dismissYou: async (key: string) => {
    youRepeats = youRepeats.filter((item) => item.key !== key);
    youRows = youRows.filter((row) => row.id !== key);
    youPush();
  },
  injected: async (id: string) => preview(id),
  projectAgents: async (id: string, days: number) => {
    const project = state.projects.find((project) => project.id === id);
    const nodeInfo = state.nodes.find((node) => node.id === project?.node_id);
    const now = Math.floor(Date.now() / 1000);
    return {
      node_id: project?.node_id ?? "",
      days,
      agents: (nodeInfo?.agents ?? []).map((agentInfo, i) => ({
        ...agentInfo,
        default: agentInfo.name === project?.default_agent,
        fallback: agentInfo.name === project?.fallback_agent,
        running: i ? 0 : 2,
        idle: i ? 1 : 3,
        limits:
          agentInfo.kind === "claude"
            ? {
                // First profile is near its weekly limit, the second hit its 5-hour one.
                status: i === 0 ? "allowed_warning" : i === 1 ? "rejected" : "allowed",
                rateLimitType: i === 0 ? "seven_day" : i === 1 ? "five_hour" : undefined,
                resetsAt: i === 0 ? now + 3 * 86400 : i === 1 ? now + 7800 : undefined,
                overageStatus: "rejected",
                unifiedWindows: {
                  five_hour: { utilization: i === 1 ? 1 : 0.52, resetsAt: now + 7800 },
                  seven_day: { utilization: 0.81, resetsAt: now + 3 * 86400 },
                },
              }
            : undefined,
        limits_at: now - 240,
        premium_month:
          agentInfo.kind === "copilot"
            ? {
                used: 812,
                allowance: 1000,
                resets_at:
                  Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() + 1, 1) / 1000,
              }
            : undefined,
        pause:
          agentInfo.kind === "copilot"
            ? { retry_at: new Date(Date.now() + 86400e3).toISOString(), message: "monthly quota" }
            : undefined,
        usage: {
          chats: ((6 * days) / 7) | 0,
          turns: ((48 * days) / 7) | 0,
          active_minutes: 210,
          cost: agentInfo.kind === "claude" ? 12.4 : 0,
          tokens: 2.1e6,
          premium_requests: agentInfo.kind === "copilot" ? 37 : 0,
          limit_hits: 1,
          fallbacks: 0,
          background_calls: 14,
          background_cost: agentInfo.kind === "claude" ? 0.83 : 0,
          background_premium: agentInfo.kind === "copilot" ? 6 : 0,
        },
      })),
    };
  },
  media: async (id: string) =>
    (history[id] ?? [])
      .map((event: any, i: number) => ({ seq: i + 1, event }))
      .filter((value: any) => value.event?.type === "switchboard_media"),
  importMemory: async (id: string) => {
    const j: Job = {
      id: uid("job"),
      kind: "memory_import",
      project_id: id,
      status: "done",
      done: 4,
      total: 4,
      message: "CLI memories refreshed",
    };
    jobs.unshift(j);
    emitSessions({ type: "job.updated", job: j });
    memoryPush(id);
    return j;
  },
  generateMemory: async (id: string) => {
    const j: Job = {
      id: uid("job"),
      kind: "memory",
      project_id: id,
      status: "paused",
      done: 0,
      total: 4,
      agent: "claude-team",
      retry_at: new Date(Date.now() + 1800000).toISOString(),
      message: "Session limit · automatically resumes after reset",
    };
    jobs.unshift(j);
    emitSessions({ type: "job.updated", job: j });
    return j;
  },
  sessionEvents: async (
    _id: string,
    _before: number,
    _limit = 500,
  ): Promise<{ seq: number; event: ClaudeEvent }[]> => [],
  search: async (text: string) =>
    state.sessions
      .filter((session) => session.title.toLowerCase().includes(text.toLowerCase()))
      .map((session) => ({
        session_id: session.id,
        project_id: session.project_id,
        title: session.title,
        snippet: session.title,
        seq: 1,
      })),
  login: async (pw: string) => {
    await sleep(250);
    if (mockLogin && pw !== "mock")
      throw Object.assign(new Error("Wrong password"), { status: 401 });
    loggedIn = true;
  },
  logout: async (): Promise<{ end_session_url?: string } | undefined> => {
    loggedIn = false;
    return undefined;
  },
  authConfig: async () => ({ password: true, oidc: { label: "Sign in with Authentik" } }),
  me: async () => ({
    name: "Alex Morgan",
    email: "alex@example.com",
    subject: "mock",
    method: "oidc" as const,
  }),
  state: async (): Promise<AppState> => {
    if (!loggedIn) throw unauthorized();
    return {
      ...structuredClone(state),
      nodes: structuredClone(state.nodes).map((node) => ({
        ...node,
        skills: MOCK_NODE_SKILLS[node.id] ?? [],
      })),
      transcribe_enabled: mockTranscribeEnabled(),
      ai_health: mockAIHealth(),
      gpu: mockGPU(),
    };
  },
  ...mockSettingsApi,
  ...mockToolsApi,
  ...mockActivityApi,
  restoreChat: async (id: string) => {
    const session = takeMockDeleted(id);
    if (!session) throw new Error("Not found");
    state.sessions.push(session);
    emitSessions({ type: "session.updated", session: structuredClone(session) });
    return structuredClone(session);
  },
  ...mockResearchApi,
  ...mockRecipesApi,
  ...mockShoppingApi,
  ...mockPortalsApi,
  deleteSession: async (id: string) => {
    const session = state.sessions.find((session) => session.id === id);
    if (session?.cli_session_id) tombstones.add(session.cli_session_id);
    if (session) recordMockDelete(structuredClone(session));
    state.sessions = state.sessions.filter((session) => session.id !== id);
    emitSessions({ type: "session.deleted", id });
  },
  deleteTerminal: async (id: string) => {
    state.terminals = state.terminals.filter((terminal) => terminal.id !== id);
    emitSessions({ type: "terminal.deleted", id });
  },
  updateTerminal: async (id: string, data: { title: string }) => {
    const terminal = state.terminals.find((terminal) => terminal.id === id);
    if (terminal) Object.assign(terminal, data);
  },
  bulk: async (
    ids: string[],
    action: BulkAction,
    extra: { workstream_id?: string; ticket_keys?: string[] } = {},
  ) => {
    await sleep(150);
    for (const id of ids) {
      const session = state.sessions.find((session) => session.id === id);
      if (!session) continue;
      if (action === "delete" || action === "incinerate") {
        await api.deleteSession(id);
        continue;
      }
      if (action === "archive" || action === "unarchive") session.archived = action === "archive";
      if (action === "move") {
        if (extra.workstream_id !== undefined) session.workstream_id = extra.workstream_id;
        if (extra.ticket_keys) session.ticket_keys = extra.ticket_keys;
        session.classification_locked = true;
      }
      if (action === "analyze") {
        runAnalysis(id);
        continue;
      }
      pushSession(id);
    }
    return { ok: ids.length, failed: [] };
  },
  workstreams: async (pid: string) =>
    state.workstreams.filter((workstream) => workstream.project_id === pid),
  createWorkstream: async (pid: string, partial: Partial<Workstream>): Promise<Workstream> => {
    const nw: Workstream = {
      id: uid("ws-"),
      project_id: pid,
      name: partial.name ?? "New",
      slug: (partial.name ?? "new").toLowerCase().replace(/\s+/g, "-"),
      color: partial.color ?? "#a277ff",
      description: "",
      match_paths: [],
      keywords: [],
      digest_md: "",
      sort: state.workstreams.length,
      ...partial,
    };
    state.workstreams = [...state.workstreams, nw];
    return nw;
  },
  updateWorkstream: async (id: string, partial: Partial<Workstream>) => {
    state.workstreams = state.workstreams.map((workstream) =>
      workstream.id === id ? { ...workstream, ...partial } : workstream,
    );
    return state.workstreams.find((workstream) => workstream.id === id)!;
  },
  deleteWorkstream: async (id: string) => {
    state.workstreams = state.workstreams.filter((workstream) => workstream.id !== id);
    state.sessions.forEach((session) => {
      if (session.workstream_id === id) {
        session.workstream_id = "";
        pushSession(session.id);
      }
    });
  },
  knowledge: async (pid: string) => structuredClone(knowledgeOf(pid)),
  analysis: async (id: string) => {
    await sleep(120);
    return structuredClone(
      analyses[id] ?? { session_id: id, status: "pending" as const, result: null },
    );
  },
  analyze: async (id: string) => {
    runAnalysis(id);
  },
  board: async (pid: string, scope: { workstream_id?: string; ticket?: string } = {}) => {
    await sleep(80);
    return board.filter(
      (boardNote) =>
        boardNote.project_id === pid &&
        (!scope.workstream_id || boardNote.workstream_id === scope.workstream_id) &&
        (!scope.ticket || boardNote.ticket_key === scope.ticket),
    );
  },
  postNote: async (pid: string, newBoardNote: NewBoardNote): Promise<BoardNote> => {
    const note: BoardNote = {
      id: Date.now(),
      project_id: pid,
      workstream_id: newBoardNote.workstream_id ?? "",
      ticket_key: newBoardNote.ticket_key ?? "",
      author_session_id: newBoardNote.author_session_id ?? "",
      target_session_id: newBoardNote.target_session_id ?? "",
      body_md: newBoardNote.body_md,
      created_at: new Date().toISOString(),
    };
    board = [note, ...board];
    emitSessions({ type: "board.note", note });
    return note;
  },
  deleteNote: async (id: number) => {
    board = board.filter((boardNote) => boardNote.id !== id);
  },
  metrics: async (days: number): Promise<OverviewMetrics> => {
    await sleep(120);
    const day = (i: number) => new Date(Date.now() - i * 86400e3).toISOString().slice(0, 10);
    const wave = (i: number, count: number) => Math.round((Math.sin(i * 1.7 + count) + 1.3) * 6);
    const daily = Array.from({ length: days }, (_, i) => [
      {
        day: day(i),
        project_id: "p-win",
        agent: "claude-team",
        chats: wave(i, 0) % 5,
        turns: wave(i, 1) * 4,
        active_minutes: wave(i, 2) * 9,
        cost: wave(i, 3) * 0.85,
        tokens: wave(i, 4) * 41000,
        limits: i % 6 === 2 ? 1 : 0,
        prs: i % 3 === 0 ? 1 : 0,
        fallbacks: i % 9 === 4 ? 1 : 0,
      },
      {
        day: day(i),
        project_id: "p1",
        agent: "claude",
        chats: wave(i, 5) % 4,
        turns: wave(i, 6) * 3,
        active_minutes: wave(i, 7) * 6,
        cost: wave(i, 8) * 0.4,
        tokens: wave(i, 9) * 23000,
        limits: 0,
        prs: i % 4 === 1 ? 1 : 0,
        fallbacks: 0,
      },
    ]).flat();
    const background = Array.from({ length: days }, (_, i) => [
      {
        day: day(i),
        project_id: "p-win",
        kind: "digest",
        calls: 3,
        cost: wave(i, 10) * 0.03,
        premium_requests: 0,
      },
      {
        day: day(i),
        project_id: "p-win",
        kind: "analysis",
        calls: 5,
        cost: wave(i, 11) * 0.02,
        premium_requests: 0,
      },
      { day: day(i), project_id: "p2", kind: "memory", calls: 1, cost: 0, premium_requests: 2 },
    ]).flat();
    return {
      daily,
      background,
      groups: [
        { project_id: "p-win", kind: "ticket", name: "MP-724", chats: 4 },
        { project_id: "p-win", kind: "ticket", name: "MP-917", chats: 3 },
        { project_id: "p-win", kind: "workstream", name: "Sample Tracker", chats: 6 },
        { project_id: "p1", kind: "workstream", name: "Unsorted", chats: 5 },
      ],
      agents: [
        { project_id: "p-win", agent: "claude-team", kind: "claude", running: 3, idle: 3 },
        { project_id: "p1", agent: "claude", kind: "claude", running: 4, idle: 2 },
        { project_id: "p2", agent: "copilot", kind: "copilot", running: 2, idle: 0 },
      ],
      nodes: structuredClone(state.nodes),
      job_errors_24h: 1,
      cache_hit_rate: 0.82,
      gpu: mockGPUMetrics(days, day),
    };
  },
  addTodo: async (
    pid: string,
    value: Pick<Todo, "title"> & Partial<Pick<Todo, "body_md" | "session_id" | "ticket_key">>,
  ): Promise<Todo> => {
    const todo: Todo = {
      id: Date.now(),
      project_id: pid,
      session_id: "",
      workstream_id: "",
      ticket_key: "",
      body_md: "",
      ...value,
      status: "open",
      created_at: new Date().toISOString(),
      done_at: "",
    };
    state.todos = [todo, ...state.todos];
    emitSessions({ type: "todo.updated", todo: structuredClone(todo) });
    return todo;
  },
  updateTodo: async (
    id: number,
    partial: Partial<Pick<Todo, "title" | "body_md" | "status">>,
  ): Promise<Todo> => {
    const todoItem = state.todos.find((todo) => todo.id === id)!;
    Object.assign(
      todoItem,
      partial,
      partial.status ? { done_at: partial.status === "done" ? new Date().toISOString() : "" } : {},
    );
    emitSessions({ type: "todo.updated", todo: structuredClone(todoItem) });
    return { ...todoItem };
  },
  addRoutine: async (
    pid: string,
    pick: Pick<Routine, "title" | "instructions_md" | "schedule" | "agent">,
  ): Promise<Routine> => {
    const row: Routine = {
      id: Date.now(),
      project_id: pid,
      learnings_md: "",
      enabled: true,
      runs: 0,
      last_run_at: "",
      last_session_id: "",
      next_run_at:
        pick.schedule.kind === "manual" ? "" : new Date(Date.now() + 86400e3).toISOString(),
      created_at: new Date().toISOString(),
      ...pick,
    };
    state.routines = [...state.routines, row];
    emitSessions({ type: "routine.updated", routine: structuredClone(row) });
    return row;
  },
  updateRoutine: async (id: number, partial: Partial<Routine>): Promise<Routine> => {
    const routineItem = state.routines.find((routine) => routine.id === id)!;
    Object.assign(routineItem, partial);
    emitSessions({ type: "routine.updated", routine: structuredClone(routineItem) });
    return { ...routineItem };
  },
  deleteRoutine: async (id: number) => {
    state.routines = state.routines.filter((routine) => routine.id !== id);
    emitSessions({ type: "routine.deleted", id: String(id) });
  },
  runRoutine: async (id: number): Promise<Session> => {
    const routineItem = state.routines.find((routine) => routine.id === id)!;
    const session = await api.createSession({
      project_id: routineItem.project_id,
      prompt: `Routine: ${routineItem.title}\n\n${routineItem.instructions_md}`,
    } as NewSession);
    pushSession(session.id);
    Object.assign(routineItem, {
      runs: routineItem.runs + 1,
      last_run_at: new Date().toISOString(),
      last_session_id: session.id,
    });
    emitSessions({ type: "routine.updated", routine: structuredClone(routineItem) });
    return session;
  },
  routineRuns: async (id: number) => {
    const routine = state.routines.find((routine) => routine.id === id);
    return routine?.last_session_id
      ? [
          {
            session_id: routine.last_session_id,
            trigger: "on schedule",
            started_at: routine.last_run_at,
            title: "",
            status: "idle",
          },
        ]
      : [];
  },
  slackNotes: async () => structuredClone(slackInbox),
  recordUsage: async (events: UsageEvent[]) => {
    usageTrail.push(...events);
  },
  usage: async (days: number, device?: string): Promise<UsageSummary> => {
    const since = Date.now() - days * 86400e3;
    const rows = new Map<string, UsageRow>(),
      byDay = new Map<string, { day: string; views: number; actions: number; ms: number }>(),
      devices: Record<string, number> = {};
    for (const event of usageTrail) {
      if (event.at < since || (device && event.device !== device)) continue;
      const text = `${event.kind}|${event.view}|${event.name}`;
      const usageRow = rows.get(text) ?? {
        kind: event.kind,
        view: event.view,
        name: event.name,
        count: 0,
        ms: 0,
        last: 0,
      };
      rows.set(text, {
        ...usageRow,
        count: usageRow.count + 1,
        ms: usageRow.ms + event.ms,
        last: Math.max(usageRow.last, event.at),
      });
      const day = new Date(event.at).toISOString().slice(0, 10),
        data = byDay.get(day) ?? { day, views: 0, actions: 0, ms: 0 };
      byDay.set(day, {
        ...data,
        views: data.views + (event.kind === "view" ? 1 : 0),
        actions: data.actions + (event.kind === "action" || event.kind === "key" ? 1 : 0),
        ms: data.ms + event.ms,
      });
      if (event.kind === "view") devices[event.device] = (devices[event.device] ?? 0) + 1;
    }
    return {
      since: new Date(since).toISOString().slice(0, 10),
      rows: [...rows.values()].sort((first, second) => second.count - first.count),
      days: [...byDay.values()].sort((first, second) => first.day.localeCompare(second.day)),
      devices,
    };
  },
  usageTrail: async (limit: number) => usageTrail.slice(-limit).reverse(),
  clearUsage: async () => {
    usageTrail.length = 0;
    return { cleared: true };
  },
  reportErrors: async (entries: LogEntry[]) => {
    errorLog.push(
      ...entries.map((logEntry) => ({
        ...logEntry,
        source: "browser" as const,
        level: "error" as const,
        fingerprint: logEntry.message.replace(/\d+/g, "#"),
      })),
    );
    return { saved: entries.length };
  },
  errors: async (days: number, source?: string) => {
    const groups = new Map<string, ErrorGroup>();
    for (const value of errorLog) {
      if (value.at < Date.now() - days * 86400e3 || (source && value.source !== source)) continue;
      const errorGroup = groups.get(value.fingerprint) ?? {
        fingerprint: value.fingerprint,
        source: value.source ?? "browser",
        level: value.level ?? "error",
        message: value.message,
        count: 0,
        first: value.at,
        last: value.at,
        views: "",
      };
      groups.set(value.fingerprint, {
        ...errorGroup,
        count: errorGroup.count + 1,
        first: Math.min(errorGroup.first, value.at),
        last: Math.max(errorGroup.last, value.at),
        views: [
          ...new Set([...errorGroup.views.split(","), value.view ?? ""].filter(Boolean)),
        ].join(","),
      });
    }
    return { groups: [...groups.values()].sort((first, second) => second.last - first.last) };
  },
  errorOccurrences: async (fingerprint: string) =>
    errorLog.filter((value) => value.fingerprint === fingerprint).reverse(),
  chatLog: async (project?: string, limit = 50, offset = 0) => {
    const rows = chatLogRows.filter((row) => !project || row.project_id === project);
    return {
      items: rows.slice(offset, offset + limit).map((row) => ({ ...row, summary_md: "" })),
      total: rows.length,
    };
  },
  chatLogEntry: async (id: string) => {
    const row = chatLogRows.find((value) => value.session_id === id);
    if (!row) throw new Error("not in the chat log");
    return row;
  },
  clearErrors: async () => {
    errorLog.length = 0;
    return { cleared: true };
  },
  limits: async () => ({
    reserve,
    agents: state.projects.map((project) => ({
      ...(limitPause && project.default_agent === limitPause.agent
        ? { pause: { retry_at: limitPause.retry_at, message: limitPause.message } }
        : {}),
      node_id: project.node_id,
      agent: project.default_agent || "claude",
      kind: "claude",
      projects: [project.id],
      limits_at: Date.now() / 1000 - 240,
      limits: {
        status: "allowed",
        unifiedWindows: {
          five_hour: { utilization: 0.52, resetsAt: Date.now() / 1000 + 7800 },
          seven_day: { utilization: 0.81, resetsAt: Date.now() / 1000 + 3 * 86400 },
        },
      },
    })),
  }),
  setReserve: async (count: number) => {
    reserve = count;
    return { reserve };
  },
  pushInfo: async () => ({ key: "", devices: 0, agents: "all" as const }),
  pushSettings: async (agents: "all" | "attention" | "off") => ({ agents }),
  pushSubscribe: async () => ({ ok: true }),
  pushUnsubscribe: async () => ({ ok: true }),
  pushTest: async () => ({ sent: 0 }),
  slackWatches: async (nodeId: string) =>
    [...mockWatches]
      .filter((text) => text.startsWith(`${nodeId}|`))
      .map((text) => {
        const [node_id, channel, thread_ts] = text.split("|");
        return { node_id, channel, thread_ts };
      }),
  watchThread: async (nodeId: string, channel: string, threadTs: string, on: boolean) => {
    const text = `${nodeId}|${channel}|${threadTs}`;
    if (on) mockWatches.add(text);
    else mockWatches.delete(text);
    return { on };
  },
  readSlackNotes: async (value: { ids: number[] } | { all: true; node_id?: string }) => {
    const hit = slackInbox.filter(
      (slackInboxItem) =>
        !slackInboxItem.read &&
        ("ids" in value
          ? value.ids.includes(slackInboxItem.id)
          : !value.node_id || slackInboxItem.node_id === value.node_id),
    );
    hit.forEach((slackInboxItem) => {
      slackInboxItem.read = true;
    });
    return { read: hit.length };
  },
  deleteTodo: async (id: number) => {
    state.todos = state.todos.filter((todo) => todo.id !== id);
    emitSessions({ type: "todo.deleted", id: String(id) });
  },
  jobs: async () => structuredClone(jobs),
  importHistory: async (pid: string): Promise<Job> => {
    const j: Job = {
      id: uid("job-"),
      kind: "import",
      project_id: pid,
      status: "running",
      done: 0,
      total: 24,
      message: "Scanning transcripts",
    };
    jobs.push(j);
    emitSessions({ type: "job.updated", job: structuredClone(j) });
    return j;
  },
  digest: async (pid: string): Promise<Job> => {
    const j: Job = {
      id: uid("job-"),
      kind: "digest",
      project_id: pid,
      status: "running",
      done: 0,
      total: 3,
      message: "Regenerating digests",
    };
    jobs.push(j);
    emitSessions({ type: "job.updated", job: structuredClone(j) });
    return j;
  },
  createProject: async (partial: Partial<Project>): Promise<Project> => {
    const np = {
      id: uid("p"),
      name: "New",
      color: "#82e2ff",
      node_id: state.nodes[0].id,
      default_agent: "claude",
      default_cwd: "~",
      links: [],
      notes_md: "",
      ...partial,
    } as Project;
    state.projects.push(np);
    return np;
  },
  updateProject: async (id: string, partial: Partial<Project>) => {
    const pr = state.projects.find((project) => project.id === id)!;
    Object.assign(pr, partial);
    return { ...pr };
  },
  deleteProject: async (id: string) => {
    state.projects = state.projects.filter((project) => project.id !== id);
  },
  wakeNode: async (id: string) => {
    await new Promise((resolve) => setTimeout(resolve, 1200));
    const node = state.nodes.find((item) => item.id === id);
    if (node) node.online = true;
    emitSessions({
      type: "node.status",
      node_id: id,
      online: true,
      features: node?.features ?? [],
    });
  },
  transcribe: async (_audio: Blob) => {
    await new Promise((resolve) => setTimeout(resolve, 2200));
    return "Can you check why the build is failing on main?";
  },
  upload: async (file: File) => ({
    id: Array.from({ length: 64 }, () => "0123456789abcdef"[Math.floor(Math.random() * 16)]).join(
      "",
    ),
    size: file.size,
    media_type: file.type || "application/octet-stream",
  }),
  uploadLogo: async (id: string, _file: Blob): Promise<Project> => {
    const pr = state.projects.find((project) => project.id === id)!;
    pr.logo = "";
    return { ...pr };
  },
  removeLogo: async (id: string): Promise<Project> => {
    const pr = state.projects.find((project) => project.id === id)!;
    pr.logo = "";
    return { ...pr };
  },
  createSession: async (newSession: NewSession): Promise<Session> => {
    const project = state.projects.find((project) => project.id === newSession.project_id)!;
    const ns: Session = {
      id: uid("s"),
      project_id: project.id,
      node_id: project.node_id,
      agent: newSession.agent || project.default_agent,
      cwd: newSession.cwd || project.default_cwd,
      role_id: newSession.role_id,
      // Quick-chat mockup projects have no mock roles; don't borrow Acme's.
      memory_off: newSession.memory_off || project.id === "p-beta" || project.id === "p-delta",
      workstream_id: newSession.workstream_id,
      ticket_keys: newSession.ticket_keys,
      title: newSession.prompt.slice(0, 40) || "New chat",
      model: newSession.model || project.default_model,
      status: newSession.audio_id ? "transcribing" : "running",
      created_at: new Date().toISOString(),
    };
    state.sessions.push(ns);
    if (newSession.audio_id) {
      ns.title = newSession.prompt.slice(0, 40) || "Voice note";
      ns.pending = {
        kind: "transcribe",
        audio_id: newSession.audio_id,
        audio_type: newSession.audio_type,
        peaks: newSession.audio_peaks,
        duration: newSession.audio_duration,
        typed: newSession.prompt,
      };
      finishMockVoice(ns);
      return structuredClone(ns);
    }
    const injected = preview(ns.id);
    history[ns.id] = [{ type: "switchboard_injected", ...injected }, userEv(newSession.prompt)];
    return ns;
  },
  retrySession: async (id: string): Promise<Session> => {
    const ns = state.sessions.find((session) => session.id === id);
    if (!ns?.pending) throw new Error("This chat has nothing to retry");
    ns.status = "transcribing";
    ns.pending = { ...ns.pending, error: undefined };
    pushSession(id);
    finishMockVoice(ns);
    return structuredClone(ns);
  },
  /** Handoff children: live ones with their outcome, plus one that was finished and deleted. */
  children: async (id: string) => {
    const kids: ChildInfo[] = state.sessions
      .filter((other) => other.parent_id === id && other.spawn !== "task")
      .map((other) => ({
        id: other.id,
        title: other.title,
        status: other.status,
        one_line: other.summary ?? "",
        outcome: other.id === "s-long-2" ? "done" : other.summary ? "in_progress" : "",
      }));
    if (id === "s-long")
      kids.push({
        id: "s-long-4",
        title: "Sample export rewrite: docs",
        status: "deleted",
        outcome: "done",
        one_line: "Docs updated and merged; nothing for you to do.",
        ended_at: handoffAgo(5 * 3600e3),
        deleted: true,
      });
    return { children: kids };
  },
  handoff: async (id: string) => {
    const parent = state.sessions.find((session) => session.id === id)!;
    if (parent.status === "running")
      throw new Error("this chat is busy; wait for its turn to finish");
    parent.status = "running";
    pushSession(id);
    setTimeout(() => {
      let part = 2;
      for (let cur = parent; cur.parent_id; part++)
        cur = state.sessions.find((session) => session.id === cur.parent_id) ?? {
          ...cur,
          parent_id: "",
        };
      const child: Session = {
        ...parent,
        id: uid("s"),
        title: `${parent.title.replace(/: part \d+$/, "")}: part ${part}`,
        status: "running",
        context_tokens: 0,
        parent_id: id,
        cli_session_id: "",
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };
      state.sessions.push(child);
      history[child.id] = [
        userEv(`Continued from the chat "${parent.title}". Handoff note:\n\n(mock note)`),
      ];
      parent.status = "idle";
      pushSession(id);
      pushSession(child.id);
    }, 2500);
    return { ok: true };
  },
  // Compress: waits while the chat or a sub-chat runs, then "asks", then swaps in a fresh chat.
  compress: async (id: string) => {
    const session = state.sessions.find((item) => item.id === id)!;
    if (session.compress_state) throw new Error("compress is already under way");
    const tree = mockTree(id);
    const busy = tree.filter((item) => item.status === "running").length;
    session.compress_state = "queued";
    pushSession(id);
    const step = () => {
      const now = state.sessions.find((item) => item.id === id);
      if (!now || now.compress_state !== "queued") return;
      if (mockTree(id).some((item) => item.status === "running"))
        return void setTimeout(step, 3000);
      now.compress_state = "asked";
      pushSession(id);
      setTimeout(() => {
        const old = state.sessions.find((item) => item.id === id);
        if (!old || old.compress_state !== "asked") return;
        const into: Session = {
          ...old,
          id: uid("s"),
          status: "idle",
          context_tokens: 0,
          compress_state: undefined,
          compress_into: undefined,
          cli_session_id: "",
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        };
        const gone = new Set([id, ...mockTree(id).map((item) => item.id)]);
        state.sessions = [...state.sessions.filter((item) => !gone.has(item.id)), into];
        history[into.id] = [userEv(`This chat replaces "${old.title}" (mock brief).`)];
        pushSession(into.id);
        gone.forEach((gid) =>
          emitSessions(
            gid === id
              ? { type: "session.deleted", id: gid, reason: "compressed", text: into.id }
              : { type: "session.deleted", id: gid },
          ),
        );
      }, 2500);
    };
    setTimeout(step, busy ? 4000 : 300);
    return { ok: true, busy };
  },
  cancelCompress: async (id: string) => {
    const session = state.sessions.find((item) => item.id === id);
    if (session) {
      session.compress_state = undefined;
      pushSession(id);
    }
    return { ok: true };
  },
  updateSession: async (id: string, partial: Partial<Session>) => {
    const session = state.sessions.find((session) => session.id === id)!;
    Object.assign(session, partial);
    if ("workstream_id" in partial || "ticket_keys" in partial)
      session.classification_locked = true;
    if ("title" in partial) session.title_locked = true;
    pushSession(id);
    return { ...session };
  },
  getNotes: async (id: string) => notes[id] ?? "",
  putNotes: async (id: string, md: string) => {
    notes[id] = md;
  },
  rpc: async (_node: string, method: string, params: any = {}): Promise<any> => {
    await sleep(100);
    if (method.startsWith("prboard.")) return prBoardRpc(method);
    if (method === "system.stats") {
      const wobble = (base: number, spread: number) => base + (Math.random() - 0.5) * spread;
      return {
        at: new Date().toISOString(),
        hostname: "Acme",
        os: "linux",
        arch: "amd64",
        version: "de27784",
        cpus: 8,
        load: [wobble(1.4, 0.6), wobble(1.1, 0.2), 0.92],
        mem_total: 16 * 2 ** 30,
        mem_available: wobble(6.2, 0.8) * 2 ** 30,
        uptime_seconds: 3 * 86400 + 5 * 3600 + 12 * 60,
        node_memory: 48 * 2 ** 20,
        disk: {
          free: 9.7 * 2 ** 30,
          total: 40 * 2 ** 30,
          freed: 2.4 * 2 ** 30,
          low: true,
          at: new Date(Date.now() - 2 * 3600e3).toISOString(),
        },
        running_chats: 2,
        open_terminals: 1,
        agents: [
          { name: "claude-team", kind: "claude" },
          { name: "codex", kind: "codex" },
        ],
        tools: [
          { name: "git", path: "/usr/bin/git" },
          { name: "graphify", path: "/home/user/.local/bin/graphify" },
          { name: "ffmpeg", path: "/home/user/.local/bin/ffmpeg" },
          { name: "gh", path: "" },
          { name: "node", path: "/home/user/.nvm/versions/node/v20.19.4/bin/node" },
        ],
      };
    }
    if (method === "agents.memory_roots")
      return [
        { agent: "claude", config_dir: "~/.claude" },
        { agent: "claude-team", config_dir: "~/.claude-team" },
      ];
    if (method === "mcp.list") return mockMcp(_node, params.agent);
    if (method === "vpn.status")
      return _node === "n-work"
        ? { name: "GlobalProtect", status: "up", readonly: true }
        : { name: "WireGuard", status: "down" };
    if (
      realWork &&
      method === "jira.board" &&
      realWork.jira.board &&
      params.board === realWork.jira.board.params.board
    )
      return structuredClone(realWork.jira.board.result);
    if (realWork && method === "jira.issue" && realWork.jira.issues[params.key])
      return structuredClone(realWork.jira.issues[params.key]);
    if (realWork && method === "github.prs") {
      const hit = realWork.github.prs.find(
        (data) =>
          (data.params.state ?? "open") === (params.state ?? "open") &&
          (data.params.scope ?? "mine") === (params.scope ?? "mine"),
      );
      if (hit) return structuredClone(hit.result);
    }
    if (realWork && method === "github.pr_detail" && realWork.github.detail[params.url])
      return structuredClone(realWork.github.detail[params.url]);
    if (realWork && method === "github.pr_files" && realWork.github.files[params.url])
      return structuredClone(realWork.github.files[params.url]);
    if (realWork && method === "github.pr" && realWork.github.pr[params.url])
      return structuredClone(realWork.github.pr[params.url]);
    if (method.startsWith("jira.")) return jiraRpc(method, params);
    if (method === "slack.post") {
      // Slack takes a moment to confirm a post, so the pending state shows. ?slackfail=1 fails it.
      await sleep(2500);
      if (new URLSearchParams(location.search).get("slackfail") === "1")
        throw new Error("Slack didn't take the message (mock failure)");
    }
    // ?slackexpired=1: the node's Slack login has expired.
    if (method.startsWith("slack.") && slackExpired)
      throw new Error(
        "Slack session expired — refresh SLACK_TOKEN/SLACK_D_COOKIE in the Slack env file",
      );
    if (method.startsWith("slack.")) return slackRpc(method, params);
    if (method.startsWith("github.")) return githubRpc(method, params);
    if (method === "github.pr") {
      const [, repo, text] = String(params.url).match(/github\.com\/(.+)\/pull\/(\d+)/) ?? [];
      return {
        number: Number(text),
        title: "Flag copied sheets before import",
        url: params.url,
        repo,
        author: "rmonteseba",
        author_name: "Rosa Monteseba",
        state: "OPEN",
        draft: false,
        branch: "fix/sheets",
        base: "main",
        created: new Date().toISOString(),
        updated: new Date().toISOString(),
        review: "APPROVED",
        checks: "SUCCESS",
        mergeable: "MERGEABLE",
        merge_state: "CLEAN",
        approvals: ["rmonteseba", "me"],
        changes_requested_by: [],
        requested: [],
        ready_to_merge: true,
      };
    }
    if (method === "fs.list") {
      const text: string = params.path ?? "~/.claude";
      if (text.endsWith("/projects"))
        return { entries: Object.keys(mockMemDirs).map((name) => ({ name, is_dir: true })) };
      if (text.endsWith("memory"))
        return {
          entries: (mockMemDirs[text.split("/").slice(-2)[0]] ?? ["user_prefs.md"]).map((name) => ({
            name,
            is_dir: false,
          })),
        };
      return {
        entries: [
          { name: "CLAUDE.md", is_dir: false },
          { name: "memory", is_dir: true },
        ],
      };
    }
    if (method === "fs.read") return { content: fsFiles[params.path] ?? mockMemFile(params.path) };
    if (method === "fs.write") {
      fsFiles[params.path] = params.content;
      return {};
    }
    return {};
  },
};
const fsFiles: Record<string, string> = {};

const mockMemDirs: Record<string, string[]> = {
  "-home-alex-work-acme": ["MEMORY.md", "deploy_process.md", "user_preferences.md"],
  "-home-alex-work-acme-sample-tracker-svc": ["MEMORY.md", "retention_rules.md"],
  "-home-alex-work-acme-construction-portal": ["MEMORY.md", "feature_flags.md", "testing.md"],
  "-home-alex-projects-dotfiles": ["MEMORY.md"],
  "-home-alex": ["MEMORY.md"],
  "-home-me-acme": ["MEMORY.md", "project_notes.md"],
  "-tmp": [],
};
function mockMemFile(path: string): string {
  const name = path.split("/").pop() ?? "";
  if (name === "CLAUDE.md")
    return (
      "# Global instructions\n\n- Prefer small, focused commits; no co-author trailers.\n- Ask " +
      "before running database migrations.\n- Use `rg` instead of `grep -r`.\n"
    );
  if (name === "MEMORY.md")
    return (
      "# Memory index\n\n- [Deploy process](deploy_process.md) — staging first, then prod after " +
      "QA sign-off\n- [User preferences](user_preferences.md) — terse answers, TypeScript " +
      "strict\n"
    );
  const title = name.replace(/\.md$/, "").replace(/_/g, " ");
  return (
    `---\nname: ${title}\ntype: project\n---\n\n# ${title[0]?.toUpperCase()}${title.slice(1)}\n\n` +
    `Staging deploys run \`make deploy-staging\` from the repo root; production needs a green ` +
    `pipeline **and** QA sign-off in the PR.\n\n- Feature flags live in \`config/flags.yaml\`\n- ` +
    `Never force-push \`main\`\n`
  );
}
function mockMcp(node: string, agent?: string) {
  if (node === "n-aff" || /copilot/.test(agent ?? ""))
    return {
      servers: [
        { name: "github-mcp-server", target: "built in", status: "configured", source: "builtin" },
        {
          name: "atlassian",
          target: "https://mcp.atlassian.com/v1/sse",
          status: "configured",
          source: "user",
        },
        {
          name: "playwright",
          target: "npx @playwright/mcp@latest",
          status: "configured",
          source: "user",
        },
      ],
    };
  const auth = [
    "Asana",
    "Atlassian",
    "Box",
    "Canva",
    "Figma",
    "Gmail",
    "Google Drive",
    "HubSpot",
    "Intercom",
    "Linear",
    "Microsoft 365",
    "Notion",
    "monday.com",
  ];
  const servers = [
    {
      name: "Claude Docs",
      target: "https://docs.mcp.claude.ai/mcp (HTTP)",
      status: "connected",
      detail: "Connected",
      source: "claude.ai",
    },
    {
      name: "context7",
      target: "npx -y @upstash/context7-mcp",
      status: "connected",
      detail: "Connected",
      source: "user",
    },
    {
      name: "playwright",
      target: "npx @playwright/mcp@latest",
      status: "connected",
      detail: "Connected",
      source: "user",
    },
    ...auth.map((text) => ({
      name: text,
      target: `https://mcp.${text.toLowerCase().replace(/[^a-z0-9]/g, "")}.com/mcp (HTTP)`,
      status: "needs_auth",
      detail: "Needs authentication",
      source: "claude.ai",
    })),
    {
      name: "rea",
      target: "/home/alex/bin/rea-mcp",
      status: "failed",
      detail: "Failed to connect",
      source: "user",
    },
  ];
  return {
    servers,
    output: servers
      .map(
        (server) =>
          `${server.source === "claude.ai" ? "claude.ai " : ""}${server.name}: ` +
          `${server.target} - ${server.status === "connected" ? "✔" : "✗"} ${server.detail}`,
      )
      .join("\n"),
  };
}

const jiraIssues = [
  ...acmeTickets.map((acmeTicket, idx) => ({
    key: acmeTicket.key,
    summary: acmeTicket.summary,
    status: acmeTicket.status,
    status_category:
      acmeTicket.status === "Done"
        ? "done"
        : acmeTicket.status === "To Do"
          ? "new"
          : "indeterminate",
    priority: ["Highest", "High", "Medium", "Low", "Lowest"][idx % 5],
    type: ["Story", "Bug", "Task", "Epic", "Sub-task", "Spike"][idx % 6],
    created: iso(30 * 86400e3),
    labels: ["acme", idx % 2 ? "backend" : "frontend"],
    sprint: "Acme Sprint 24",
    parent_key: "MP-700",
    updated: acmeTicket.updated_at ?? iso(3600e3),
    url: `https://acme.atlassian.net/browse/${acmeTicket.key}`,
    assignee: "Alex Morgan",
  })),
  {
    key: "ACME-101",
    summary: "Retry test flakes on CI",
    status: "In Progress",
    status_category: "indeterminate",
    priority: "High",
    type: "Bug",
    updated: iso(3600e3),
    url: "https://acme.atlassian.net/browse/ACME-101",
    assignee: "Me",
  },
  {
    key: "ACME-102",
    summary: "Add MaxRetries to config",
    status: "To Do",
    status_category: "new",
    priority: "Medium",
    type: "Task",
    updated: iso(86400e3),
    url: "https://acme.atlassian.net/browse/ACME-102",
    assignee: "Me",
  },
  {
    key: "ACME-97",
    summary: "Upgrade queue library",
    status: "Done",
    status_category: "done",
    priority: "Low",
    type: "Story",
    updated: iso(5 * 86400e3),
    url: "https://acme.atlassian.net/browse/ACME-97",
    assignee: "Me",
  },
];
const jiraComments: Record<
  string,
  { id: string; author: string; created: string; updated: string; body: string }[]
> = {
  "ACME-101": [
    {
      id: "10001",
      author: "Dana",
      created: iso(7200e3),
      updated: iso(7200e3),
      body: "Seen again on **main** this morning, see [the run](https://ci.example.com/run/1).",
    },
  ],
};
function richJira(issue: { key: string; summary: string; url: string }) {
  const child = (key: string, summary: string, type: string, status: string, category: string) => ({
    key,
    summary,
    type,
    status,
    status_category: category,
    priority: "Medium",
    assignee: "Alex Morgan",
    updated: iso(3600e3),
    url: issue.url,
  });
  return {
    reporter: "Dana Rivers",
    created: iso(30 * 86400e3),
    due: new Date(Date.now() - 86400e3).toISOString().slice(0, 10),
    components: ["Platform API", "Web experience"],
    fix_versions: ["2026.10"],
    sprint: "Acme Sprint 24",
    story_points: 5,
    description_md: `## Context

${issue.summary}. We need a reliable workflow for every store.

> ℹ️ Coordinate rollout with the platform team.

### Acceptance criteria

- **Validate** incoming events
  - Preserve retry metadata
- Track failures with \`request_id\`

\`\`\`typescript
const retry = { attempts: 3, backoff: 1000 };
await queue.publish(retry);
\`\`\`

| Scenario | Expected |
| --- | --- |
| Network timeout | Retry safely |
| Invalid input | Show validation |

See [design notes](https://example.com/design).`,
    parent: child("MP-700", "Platform reliability", "Epic", "In Progress", "indeterminate"),
    subtasks: [
      child("MP-901", "Add request validation", "Sub-task", "Done", "done"),
      child("MP-902", "Cover integration scenarios", "Sub-task", "In Progress", "indeterminate"),
    ],
    links: [
      {
        type: "Blocks",
        direction: "outward",
        label: "blocks",
        key: "MP-810",
        summary: "Deploy updated worker",
        type_name: "Task",
        status: "To Do",
        status_category: "new",
      },
      {
        type: "Blocks",
        direction: "inward",
        label: "is blocked by",
        key: "MP-811",
        summary: "Approve schema contract",
        type_name: "Story",
        status: "In Progress",
        status_category: "indeterminate",
      },
    ],
    attachments: [
      {
        filename: "workflow-design.png",
        size: 124800,
        created: iso(2 * 86400e3),
        author: "Dana Rivers",
        mime: "image/png",
      },
      {
        filename: "contract.json",
        size: 2048,
        created: iso(86400e3),
        author: "Alex Morgan",
        mime: "application/json",
      },
    ],
  };
}
// Boards shaped like the two real ones: Acme's kanban "AID Board" and Delta's scrum
// "Pink Cadillacs - New Board".
const jiraPeople = [
  "Alex Morgan",
  "Clara Mendez",
  "Raj Kumar",
  "Maya Diaz",
  "Mateo Navarro",
  "Vic Vance",
];
const epicsMock: Record<string, { key: string; name: string; color: string }> = {
  cp: { key: "MP-900", name: "Construction Portal", color: "#6554c0" },
  os: { key: "MP-901", name: "Ongoing Support & Maintenance", color: "#00c7e6" },
  lo: { key: "MP-902", name: "Labor Optimization", color: "#8777d9" },
  st: { key: "MP-903", name: "Sample Tracker | Buying", color: "#2684ff" },
  nos: { key: "PROJ-23700", name: "Duplicate NOS Settlement", color: "#ff991f" },
  dl: { key: "PROJ-23701", name: "Download Forecast", color: "#8777d9" },
  bu: { key: "PROJ-23702", name: "Recover From a Business Unit Cancel", color: "#8c9bab" },
  nv: { key: "PROJ-23703", name: "NOS Version Names", color: "#c0b6f2" },
  cs: { key: "PROJ-23704", name: "Clone from Settlement", color: "#ffc400" },
  mlg: { key: "PROJ-23705", name: "Multi-Leg Grid - Excel", color: "#ff7452" },
  cbc: { key: "PROJ-23706", name: "Change Base Currency", color: "#36b37e" },
};
const kanbanStatus: Record<string, [string, string, string]> = {
  backlog: ["1", "Backlog", "new"],
  sel: ["2", "Selected for Development", "new"],
  prog: ["3", "In Progress", "indeterminate"],
  review: ["4", "Code Review", "indeterminate"],
  qa: ["5", "Ready for QA", "indeterminate"],
  inqa: ["6", "In QA", "indeterminate"],
  uat: ["7", "Ready for UAT", "indeterminate"],
  deploy: ["8", "Ready for Deployment", "indeterminate"],
  done: ["9", "Done", "done"],
  blocked: ["10", "Blocked", "indeterminate"],
  new: ["11", "New", "new"],
  test: ["12", "In Test", "indeterminate"],
  rev: ["13", "In Review", "indeterminate"],
  smoke: ["14", "Smoke Testing", "indeterminate"],
};
const boardItem = (
  key: string,
  summary: string,
  st: string,
  extra: {
    type?: string;
    epic?: string;
    who?: string | null;
    pts?: number | null;
    prio?: string;
    versions?: string[];
    flagged?: boolean;
    subtasks?: number;
    labels?: string[];
  } = {},
) => {
  const [id, name, cat] = kanbanStatus[st];
  const who = extra.who === undefined ? "Alex Morgan" : extra.who;
  return {
    issue: {
      key,
      summary,
      status: name,
      status_category: cat,
      priority: extra.prio ?? "Medium",
      type: extra.type ?? "Story",
      updated: iso(3600e3),
      url: `https://${key.startsWith("PROJ") ? "acmelive" : "acme"}.atlassian.net/browse/${key}`,
      assignee: who ?? "",
      labels: extra.labels ?? [],
    },
    status_id: id,
    points: extra.pts ?? null,
    ...(extra.epic ? { epic: epicsMock[extra.epic] } : {}),
    ...(extra.versions ? { versions: extra.versions } : {}),
    ...(extra.flagged ? { flagged: true } : {}),
    ...(extra.subtasks ? { subtasks: extra.subtasks } : {}),
    ...(who ? { assignee_id: who } : {}),
  };
};
const kanbanColumns = [
  "backlog",
  "sel",
  "prog",
  "review",
  "qa",
  "inqa",
  "uat",
  "deploy",
  "done",
  "blocked",
].map((text) => ({
  name: kanbanStatus[text][1],
  status_ids: [kanbanStatus[text][0]],
  max: text === "prog" ? 4 : 0,
}));
const kanbanIssues = [
  boardItem("MP-917", "Construction Portal", "backlog", { type: "Epic", epic: "cp", prio: "High" }),
  ...Array.from({ length: 14 }, (_, i) =>
    boardItem(
      `MP-${1300 + i}`,
      [
        "Store Portal | Events | Bulk edit",
        "Sample Tracker | Export to CSV",
        "Middleware | Retry webhooks",
        "Construction Portal | Permit reminders",
      ][i % 4] + ` #${i + 1}`,
      "backlog",
      {
        epic: ["lo", "st", "os", "cp"][i % 4],
        who: i % 3 ? jiraPeople[1 + (i % 5)] : null,
        prio: i % 5 === 0 ? "High" : "Medium",
        labels: i % 2 ? ["frontend"] : ["backend"],
      },
    ),
  ),
  boardItem("MP-949", "Notifications (In-App & Email)", "prog", {
    epic: "cp",
    prio: "High",
    subtasks: 3,
  }),
  boardItem("MP-950", "Store Portal | Events | Calendar sync", "prog", {
    epic: "lo",
    who: "Clara Mendez",
  }),
  boardItem("MP-256", "Middleware | Add Email Notification For Failed Imports", "review", {
    epic: "os",
    prio: "High",
    subtasks: 2,
  }),
  boardItem("MP-1101", "Middleware | NewStore | Validate inventory payloads", "review", {
    type: "Task",
    prio: "High",
  }),
  boardItem("MP-1194", "Store Portal | Events | Display Mall Hours", "review", {
    epic: "lo",
    prio: "High",
    subtasks: 1,
  }),
  boardItem("MP-1195", "Store Portal | Events | Replace Miles with Kilometers", "review", {
    epic: "lo",
    prio: "High",
    subtasks: 1,
  }),
  boardItem("MP-1196", "TTR | CAD | Currency rounding", "review", { epic: "os", who: "Raj Kumar" }),
  boardItem("MP-532", "Middleware | LOE / Discovery | Shopify connector", "qa", {
    epic: "os",
    prio: "High",
  }),
  boardItem("MP-1005", "Sample Tracker | Buying | Workspace permissions", "qa", { epic: "st" }),
  boardItem("MP-1127", "Store Portal | Add View Permissions for Managers", "done", {
    prio: "High",
  }),
  boardItem("MP-973", "Construction Portal | Change Order Log & History", "blocked", {
    epic: "cp",
    flagged: true,
  }),
  boardItem("MP-995", "Construction Portal | COI Status Tracking", "blocked", {
    epic: "cp",
    flagged: true,
  }),
  boardItem("MP-996", "Construction Portal | Wood Shop Fixtures", "blocked", { epic: "cp" }),
  boardItem("MP-997", "Construction Portal | Budget Estimate, Bid & Award", "blocked", {
    epic: "cp",
    who: "Maya Diaz",
  }),
  boardItem("MP-1210", "Hotfix: store hours off by one hour after DST", "prog", {
    type: "Bug",
    prio: "Highest",
    who: "Mateo Navarro",
  }),
];
const v4 = ["2026-Touring-Q4"];
const sprint94 = [
  boardItem("PROJ-23744", "[Excel Worker] Copy and Stamp the Duplicate NOS Workbook", "test", {
    epic: "nos",
    pts: 5,
    versions: v4,
    subtasks: 2,
  }),
  boardItem("PROJ-23745", "[GTAGG] Duplicate NOS", "rev", {
    epic: "nos",
    pts: 5,
    versions: v4,
    who: "Clara Mendez",
    subtasks: 1,
  }),
  boardItem("PROJ-23746", "[FE] Duplicate NOS Action and Telemetry", "rev", {
    epic: "nos",
    pts: 3,
    versions: v4,
  }),
  boardItem("PROJ-20796", "[Excel] MLG: Create Territories Sheet", "new", {
    epic: "mlg",
    versions: v4,
    who: "Raj Kumar",
  }),
  boardItem("PROJ-23773", "[GTAGG] Forecast Download Link", "smoke", {
    epic: "dl",
    pts: 3,
    versions: v4,
    subtasks: 2,
  }),
  boardItem("PROJ-23774", "[FE] Save Forecast Copy on the Reforecast Tab", "smoke", {
    epic: "dl",
    pts: 3,
    versions: v4,
    who: "Clara Mendez",
  }),
  boardItem("PROJ-23088", "[FE] Show an Invalid Business Unit and Let the User Replace It", "new", {
    epic: "bu",
    versions: v4,
    flagged: true,
  }),
  boardItem("PROJ-23924", "[Settlements BE] Store an Optional Name on NOS Versions", "new", {
    epic: "nv",
    pts: 2,
    versions: v4,
    flagged: true,
    who: null,
  }),
  boardItem("PROJ-23925", "[GTAGG] Rename a NOS Version", "new", {
    epic: "nv",
    pts: 3,
    versions: v4,
    flagged: true,
    who: null,
  }),
  boardItem(
    "PROJ-19396",
    "Event Summary Report Doesn't Download from Embedded Reporting Tab",
    "new",
    { type: "Bug", who: null },
  ),
  boardItem(
    "PROJ-16177",
    "Forecast Failure from Managed Sheets and Market Sheet Table Misalignment",
    "new",
    { type: "Bug", prio: "High", who: null },
  ),
  boardItem("PROJ-10677", "Spike: Solidify Feature Flag clean up process", "new", {
    type: "Spike",
    pts: 0,
    who: null,
  }),
  boardItem(
    "PROJ-23902",
    "[ExcelWorker] ToBase Columns on Market Sheets Not Formatted Correctly on Change Base Currency",
    "done",
    { type: "Bug", epic: "cbc", versions: v4 },
  ),
  boardItem("PROJ-23095", "QE - Create new seed tours and unskip Excelworker tests", "new", {
    type: "Task",
    who: "Mateo Navarro",
  }),
];
const sprint95 = [
  boardItem("PROJ-17621", "[FE] Clone Events: Choose Offer or Settlement for Each Show", "new", {
    epic: "cs",
    pts: 5,
    versions: v4,
    who: null,
  }),
  boardItem("PROJ-17622", "[Add-In] Settlement Tab for Cloning from Settlement", "new", {
    epic: "cs",
    pts: 5,
    versions: v4,
    who: null,
  }),
  boardItem(
    "PROJ-17624",
    "[GTAGG] Settlement-to-Modeling Field Mapping for Fixed & Variable Costs",
    "new",
    { epic: "cs", pts: 5, versions: v4, who: null },
  ),
  boardItem("PROJ-23861", "[GTAGG] Clone Events: Accept a Source for Each Event", "new", {
    epic: "cs",
    pts: 3,
    versions: v4,
    who: null,
  }),
];
const mockBoards: Record<number, any> = {
  101: {
    id: 101,
    name: "AID Board",
    type: "kanban",
    project_key: "MP",
    columns: kanbanColumns,
    sprints: [],
    backlog: [],
    issues: kanbanIssues,
    me: { id: "Alex Morgan", name: "Alex Morgan" },
  },
  593: {
    id: 593,
    name: "Pink Cadillacs - New Board",
    type: "scrum",
    project_key: "PROJ",
    me: { id: "Alex Morgan", name: "Alex Morgan" },
    columns: ["new", "prog", "rev", "test", "smoke", "done"].map((text) => ({
      name: kanbanStatus[text][1],
      status_ids: [kanbanStatus[text][0]],
    })),
    sprints: [
      {
        id: 94,
        name: "Sprint 94",
        state: "active",
        origin_board: "Elvis Modernization",
        start: new Date(now - 2 * 86400e3).toISOString(),
        end: new Date(now + 12 * 86400e3).toISOString(),
        issues: sprint94,
      },
      {
        id: 95,
        name: "Sprint 95 (3 Week Sprint)",
        state: "future",
        origin_board: "Elvis Modernization",
        start: new Date(now + 13 * 86400e3).toISOString(),
        end: new Date(now + 33 * 86400e3).toISOString(),
        issues: sprint95,
      },
    ],
    backlog: [
      boardItem(
        "PROJ-21406",
        "[SPIKE] Evaluate Existing Arch to Work with Multiple Source(/Reference) Workbooks",
        "new",
        { type: "Spike", epic: "mlg", who: null, versions: ["2026-Touring-Q3"] },
      ),
    ],
  },
};
const allBoardItems = () =>
  Object.values(mockBoards).flatMap((value: any) => [
    ...(value.issues ?? []),
    ...value.sprints.flatMap((sprint: any) => sprint.issues),
    ...value.backlog,
  ]);

function jiraRpc(method: string, params: any): any {
  const issue =
    jiraIssues.find((i) => i.key === params.key) ??
    allBoardItems().find((allBoardItem) => allBoardItem.issue.key === params.key)?.issue;
  switch (method) {
    case "jira.boards":
      return {
        boards: Object.entries(mockBoards).map(([id, value]: [string, any]) => ({
          id: Number(id),
          name: value.name ?? `Board ${id}`,
          type: value.type ?? "scrum",
          project_key: value.project_key,
        })),
        suggested: !params.name && !params.project,
      };
    case "jira.board": {
      const mockBoardsItem = mockBoards[params.board];
      if (!mockBoardsItem) throw new Error("board not found");
      return structuredClone(mockBoardsItem);
    }
    case "jira.history":
      return mockHistory(params.start_at, params.max);
    case "jira.worklog":
      return {
        entries: [
          {
            author: "Alex Morgan",
            started: "2026-10-21T14:00:00Z",
            time_spent: "2h",
            comment: "Validated retention policy and audit records.",
          },
        ],
      };
    case "jira.search":
      return { issues: jiraIssues.slice(0, params.max ?? 50) };
    case "jira.issue":
      return (
        issue && {
          ...issue,
          ...richJira(issue),
          description:
            `## Context\n\n${issue.summary}.\n\n` +
            "- happens ~1 in 20 runs\n- see `internal/queue`",
          comments: jiraComments[issue.key] ?? [],
        }
      );
    case "jira.comment":
      (jiraComments[params.key] ??= []).push({
        id: String(Date.now()),
        author: "Me",
        created: new Date().toISOString(),
        updated: new Date().toISOString(),
        body: params.body,
      });
      return {};
    case "jira.transitions": {
      const onBoard = allBoardItems().some((allBoardItem) => allBoardItem.issue.key === params.key);
      if (onBoard)
        return {
          transitions: Object.values(kanbanStatus).map(([id, name]) => ({
            id: `t${id}`,
            name,
            to: { id, name },
          })),
        };
      return {
        transitions: [
          { id: "11", name: "To Do", to: { name: "To Do" } },
          { id: "21", name: "In Progress", to: { name: "In Progress" } },
          { id: "31", name: "Done", to: { name: "Done" } },
        ],
      };
    }
    case "jira.transition": {
      if (String(params.id).startsWith("t")) {
        const st = Object.values(kanbanStatus).find(([id]) => `t${id}` === params.id)!;
        for (const value of allBoardItems().filter(
          (allBoardItem) => allBoardItem.issue.key === params.key,
        )) {
          value.status_id = st[0];
          value.issue.status = st[1];
          value.issue.status_category = st[2];
        }
        return {};
      }
      const items = {
        "11": ["To Do", "new"],
        "21": ["In Progress", "indeterminate"],
        "31": ["Done", "done"],
      }[params.id as string];
      if (issue && items) {
        issue.status = items[0];
        issue.status_category = items[1];
      }
      return {};
    }
  }
  return {};
}

const userEv = (
  text: string,
  images: { media_type: string; data_b64: string }[] = [],
): ClaudeEvent => ({
  type: "user",
  message: {
    role: "user",
    content: [
      ...images.map((i) => ({
        type: "image",
        source: { type: "base64", media_type: i.media_type, data: i.data_b64 },
      })),
      ...(text ? [{ type: "text", text }] : []),
    ],
  },
});

// Chats that have not started yet, for screenshots: open /s/<id> in ?mock=1. The GPU queue is
// whisper (running s-voice-running), then a work-ticket note, s-voice-queued (2nd) and s-routing (3rd).
const MOCK_AUDIO = "0".repeat(64);
const MOCK_PEAKS = Array.from(
  { length: 48 },
  (_, i) =>
    Math.round(
      (0.22 + 0.7 * Math.abs(Math.sin(i * 0.7)) * (0.6 + 0.4 * Math.cos(i * 0.21))) * 100,
    ) / 100,
);
const waitingChat = (
  id: string,
  title: string,
  status: Session["status"],
  pending: NonNullable<Session["pending"]>,
  ago: number,
): Session => ({
  id,
  project_id: "p3",
  node_id: "n-off",
  agent: "claude",
  cwd: "/home/me/side",
  title,
  status,
  created_at: iso(ago),
  pending,
});
state.sessions.push(
  waitingChat(
    "s-voice-queued",
    "Voice note",
    "transcribing",
    { kind: "transcribe", audio_id: MOCK_AUDIO, peaks: MOCK_PEAKS, duration: 7.4, typed: "" },
    40e3,
  ),
  waitingChat(
    "s-voice-running",
    "Add the fridge list",
    "transcribing",
    {
      kind: "transcribe",
      audio_id: MOCK_AUDIO,
      peaks: MOCK_PEAKS.slice(8),
      duration: 4.2,
      typed: "Add the fridge list",
    },
    25e3,
  ),
  waitingChat(
    "s-routing",
    "Compare standing desks under $400",
    "routing",
    {
      kind: "route",
      typed: "Compare standing desks under $400 and tell me which one fits a small room.",
    },
    15e3,
  ),
  waitingChat(
    "s-voice-failed",
    "Voice note",
    "failed",
    {
      kind: "transcribe",
      audio_id: MOCK_AUDIO,
      peaks: MOCK_PEAKS.slice(20),
      duration: 2.1,
      error: "No speech was heard",
    },
    90e3,
  ),
);
const gpuJob = (
  kind: "transcribe" | "route",
  model: "whisper" | "qwen",
  priority: number,
  position: number,
  session_id?: string,
) => ({ kind, model, priority, session_id, position, queued_at: iso(20e3) });
setMockGPU({
  enabled: true,
  loaded: "whisper",
  memory: MOCK_GPU_MEMORY,
  state: "busy",
  running: gpuJob("transcribe", "whisper", 0, 0, "s-voice-running"),
  queue: [
    gpuJob("transcribe", "whisper", 0, 1),
    gpuJob("transcribe", "whisper", 0, 2, "s-voice-queued"),
    gpuJob("route", "qwen", 2, 3, "s-routing"),
  ],
});
/** The words of a mock voice note arrive after a moment and the chat starts. */
const finishMockVoice = (ns: Session) =>
  setTimeout(() => {
    const spoken = "Can you check why the build is failing on main?";
    const prompt = [ns.pending?.typed, spoken].filter(Boolean).join(" ");
    ns.pending = undefined;
    ns.status = "running";
    ns.title = prompt.slice(0, 60);
    history[ns.id] ??= [];
    pushSession(ns.id);
    pushMockEvent(ns.id, userEv(prompt));
  }, 3000);

const transcript: ClaudeEvent[] = [
  {
    type: "system",
    subtype: "init",
    model: "claude-sonnet-5-5",
    cwd: "/home/me/acme",
    session_id: "abc",
    permissionMode: "default",
    tools: ["Bash", "Read", "Edit"],
  },
  userEv("The retry test in internal/queue is flaky. Can you find out why and fix it?"),
  {
    type: "assistant",
    message: {
      role: "assistant",
      content: [
        {
          type: "tool_use",
          id: "tu0",
          name: "Skill",
          input: { skill: "superpowers:systematic-debugging" },
        },
      ],
    },
  },
  {
    type: "user",
    message: {
      role: "user",
      content: [
        {
          type: "tool_result",
          tool_use_id: "tu0",
          content: "Launching skill: superpowers:systematic-debugging",
        },
      ],
    },
  },
  {
    type: "assistant",
    message: {
      role: "assistant",
      content: [
        {
          type: "text",
          text:
            "I'll start by looking at the test and the retry implementation.\n\n```go\nfunc " +
            "TestRetry(t *testing.T) {}\n```",
        },
        {
          type: "tool_use",
          id: "tu1",
          name: "Bash",
          input: {
            command: "go test ./internal/queue -run TestRetry -count=20",
            description: "Run the flaky test repeatedly",
          },
        },
      ],
    },
  },
  {
    type: "user",
    message: {
      role: "user",
      content: [
        {
          type: "tool_result",
          tool_use_id: "tu1",
          content:
            "--- FAIL: TestRetry (0.00s)\n    retry_test.go:41: expected 3 attempts, got 2\n" +
            "FAIL\nFAIL\tacme/internal/queue\t0.214s",
        },
      ],
    },
  },
  {
    type: "assistant",
    message: {
      role: "assistant",
      content: [
        {
          type: "tool_use",
          id: "tu2",
          name: "Read",
          input: { file_path: "/home/me/acme/internal/queue/retry.go" },
        },
      ],
    },
  },
  {
    type: "user",
    message: {
      role: "user",
      content: [
        {
          type: "tool_result",
          tool_use_id: "tu2",
          content:
            "     1\tpackage queue\n     2\t\n     3\tfunc Retry(n int, fn func() error) error " +
            "{\n     4\t\tfor i := 0; i < n; i++ {\n     5\t\t\ttime.Sleep(time.Millisecond)\n " +
            "    6\t\t}\n     7\t}",
        },
      ],
    },
  },
  {
    type: "assistant",
    message: {
      role: "assistant",
      content: [
        {
          type: "text",
          text:
            "Found it: the loop sleeps with a fixed 1ms and the test races a timer. I'll make " +
            "the backoff deterministic.",
        },
        {
          type: "tool_use",
          id: "tu3",
          name: "TodoWrite",
          input: {
            todos: [
              { content: "Reproduce flaky test", status: "completed", activeForm: "Reproducing" },
              {
                content: "Make backoff injectable",
                status: "in_progress",
                activeForm: "Making backoff injectable",
              },
              {
                content: "Update test to use fake clock",
                status: "pending",
                activeForm: "Updating test",
              },
            ],
          },
        },
        {
          type: "tool_use",
          id: "tu4",
          name: "Edit",
          input: {
            file_path: "/home/me/acme/internal/queue/retry.go",
            old_string:
              "func Retry(n int, fn func() error) error {\n\tfor i := 0; i < n; i++ {\n" +
              "\t\ttime.Sleep(time.Millisecond)\n\t}\n}",
            new_string:
              "func Retry(n int, sleep func(time.Duration), fn func() error) error {\n\tvar " +
              "err error\n\tfor i := 0; i < n; i++ {\n\t\tif err = fn(); err == nil {\n" +
              "\t\t\treturn nil\n\t\t}\n\t\tsleep(time.Duration(1<<i) * time.Millisecond)\n" +
              "\t}\n\treturn err\n}",
          },
        },
      ],
    },
  },
  {
    type: "user",
    message: {
      role: "user",
      content: [
        {
          type: "tool_result",
          tool_use_id: "tu4",
          content: "The file /home/me/acme/internal/queue/retry.go has been updated.",
        },
      ],
    },
  },
  {
    type: "assistant",
    message: {
      role: "assistant",
      content: [
        {
          type: "tool_use",
          id: "tu5",
          name: "Bash",
          input: { command: "go test ./internal/queue -count=50" },
        },
      ],
    },
  },
  {
    type: "user",
    message: {
      role: "user",
      content: [
        {
          type: "tool_result",
          tool_use_id: "tu5",
          is_error: true,
          content: "retry_test.go:12:21: not enough arguments in call to Retry",
        },
      ],
    },
  },
  { type: "stderr", text: "warning: 1 tool call failed" },
  {
    type: "assistant",
    message: {
      role: "assistant",
      content: [
        {
          type: "tool_use",
          id: "tu6",
          name: "Bash",
          input: {
            command:
              `gh pr review 3162 -R acme/queue-svc --approve --body "Looks good. Minor, ` +
              `non-blocking:\n- no test covers the unmanaged-sheet check\n- the dialog still ` +
              `says \"Unknown Error\""`,
          },
        },
      ],
    },
  },
  {
    type: "user",
    message: {
      role: "user",
      content: [
        {
          type: "tool_result",
          tool_use_id: "tu6",
          content: "✓ Approved pull request acme/queue-svc#3162",
        },
      ],
    },
  },
  {
    type: "assistant",
    message: {
      role: "assistant",
      content: [
        {
          type: "tool_use",
          id: "tu7",
          name: "mcp__slack__slack_reply_to_thread",
          input: {
            channel_id: "C1",
            thread_ts: "1792700000.000100",
            text: "Approved #3162 — two minor notes left on the PR, nothing blocking.",
          },
        },
      ],
    },
  },
  {
    type: "user",
    message: {
      role: "user",
      content: [
        {
          type: "tool_result",
          tool_use_id: "tu7",
          content: '{"ok":true,"channel":"C1","ts":"1792700100.000200"}',
        },
      ],
    },
  },
  {
    type: "assistant",
    message: {
      role: "assistant",
      content: [
        {
          type: "text",
          text:
            "The signature changed, so the test needs updating. **Next step:** pass a fake " +
            "`sleep` in the test.\n\n| file | change |\n|---|---|\n| retry.go | injectable sleep " +
            "|\n| retry_test.go | fake clock |\n\n| Bike | New price | Engine | ABS | Dash | Note |\n|---|---|---|---|---|---|\n" +
            "| **Royal Enfield Himalayan 450** | ~26-28M | Single, 40 hp | ✅ | TFT with built-in Google Maps " +
            "| Cheapest. Weak on highways with your weight |\n| **Voge DS525X** | 31.99M | **Twin, 47 hp** | ✅ " +
            '| 7" TFT | **Best value.** KYB suspension, Nissin brakes, 24 months / 24,000 km warranty |\n\n' +
            "| Card | Brand | Memory | Price (COP) | Qwen 27B speed | Per task |\n|---|---|---|---|---|---|\n" +
            "| **RTX 3090** (used) | NVIDIA | 24GB | **3.5M** | ~45 t/s | ~19 min |\n" +
            "| RTX 4060 Ti | NVIDIA | 16GB | ~2.4M new | can't fit | — |\n" +
            "| Arc Pro B50 | Intel | 16GB | ~2.5M new | can't fit | — |\n" +
            "| Arc Pro B60 | Intel | 24GB | ~3.3M new | ~22 t/s | ~38 min |\n" +
            "| RX 7900 XTX | AMD | 24GB | ~4.6M new | ~38 t/s | ~23 min |\n" +
            "| Arc Pro B60 Dual | Intel | 48GB | ~6.8M new | ~35-40 t/s | ~22 min |\n" +
            "| **2× RTX 3090** | NVIDIA | 48GB | **7M** | ~70 t/s | ~12 min |\n\nI posted the summary in the #3220 thread: " +
            "https://acme.slack.com/archives/C3/p1794244665840219",
        },
      ],
    },
  },
  {
    type: "result",
    subtype: "success",
    is_error: false,
    duration_ms: 48210,
    num_turns: 6,
    total_cost_usd: 0.1342,
    usage: { input_tokens: 5120, output_tokens: 1893, cache_read_input_tokens: 20400 },
    result: "done",
  },
];

history.s1 = transcript;
history["s-long"] = [
  userEv("Rewrite the sample export so it streams instead of buffering."),
  {
    type: "assistant",
    message: {
      role: "assistant",
      content: [
        { type: "text", text: "Streaming writer is in, with tests. Next: the CSV edge cases." },
      ],
    },
  },
  {
    type: "result",
    subtype: "success",
    total_cost_usd: 0.4,
    duration_ms: 9000,
    usage: { input_tokens: 100, output_tokens: 20 },
  },
];
history["s-long-2"] = [
  userEv(
    'Continued from the chat "Sample export rewrite". Handoff note:\n\nGoal: streaming sample ' +
      "export.\n- [x] writer\n- [ ] CSV edge cases\n\nRead what you need from the " +
      "files/commits it points to, then continue.",
  ),
  {
    type: "assistant",
    message: {
      role: "assistant",
      content: [{ type: "text", text: "Picked up from the note. Working on the CSV edge cases." }],
    },
  },
  {
    type: "result",
    subtype: "success",
    total_cost_usd: 0.4,
    duration_ms: 9000,
    usage: { input_tokens: 100, output_tokens: 20 },
  },
];
history["s-long-3"] = [
  userEv(
    'Continued from the chat "Sample export rewrite: tests and cleanup". Handoff note:\n\n' +
      "Goal: ship the export. Tests pass; open the PR.",
  ),
];
history["s-big"] = [
  userEv("Ingest the audit log into the warehouse, with retries."),
  {
    type: "assistant",
    message: {
      role: "assistant",
      content: [
        { type: "text", text: "Ingestion and retries are in. Next: backfill the last 90 days." },
      ],
    },
  },
];
history["s-mid"] = [
  userEv("What happens to frozen samples under the 7-year retention rule?"),
  {
    type: "assistant",
    message: { role: "assistant", content: [{ type: "text", text: "They follow the same rule." }] },
  },
  {
    type: "result",
    subtype: "success",
    total_cost_usd: 0.4,
    duration_ms: 9000,
    usage: { input_tokens: 100, output_tokens: 20 },
  },
];
history.s3 = [
  userEv("How is the build set up?"),
  { type: "text", text: "The repo uses a Makefile that wraps `docker compose`." },
];
history["s-perm"] = [
  userEv("Add a retry limit constant to config.go"),
  {
    type: "assistant",
    message: {
      role: "assistant",
      content: [
        {
          type: "tool_use",
          id: "tu-perm",
          name: "Edit",
          input: {
            file_path: "/home/me/acme/config.go",
            old_string: "const Timeout = 5",
            new_string: "const Timeout = 5\nconst MaxRetries = 3",
          },
        },
      ],
    },
  },
  {
    type: "permission_request",
    request_id: "req1",
    tool_use_id: "tu-perm",
    tool_name: "Edit",
    input: {
      file_path: "/home/me/acme/config.go",
      old_string: "const Timeout = 5",
      new_string: "const Timeout = 5\nconst MaxRetries = 3",
    },
  },
];
const askQuestions = [
  {
    question: "Where should speech-to-text run?",
    header: "Voice",
    multiSelect: false,
    options: [
      { label: "On the hub GPU (Recommended)", description: "Private, ~1 s per clip" },
      { label: "Phone keyboard voice typing", description: "No setup, less reliable" },
    ],
  },
  {
    question: "Which should I build first? Pick any.",
    header: "Features",
    multiSelect: true,
    options: [
      { label: "Question cards", description: "Tap options when I ask" },
      { label: "One-row top bar", description: "Phone and tablet" },
      { label: "Shorter placeholder", description: 'Just "Message…"' },
    ],
  },
];
history["s-ask"] = [
  userEv("Plan the next voice and chat work"),
  { type: "text", text: "Two things to settle before I start." },
  {
    type: "assistant",
    message: {
      role: "assistant",
      content: [
        {
          type: "tool_use",
          id: "tu-ask",
          name: "AskUserQuestion",
          input: { questions: askQuestions },
        },
      ],
    },
  },
  {
    type: "permission_request",
    request_id: "req-ask",
    tool_use_id: "tu-ask",
    tool_name: "AskUserQuestion",
    input: { questions: askQuestions },
  },
];
history["s1"] = [
  userEv("Run the retry test in a loop and the lint check in the background"),
  { type: "text", text: "Started both in the background. I'll report when they finish." },
  {
    type: "system",
    subtype: "background_tasks_changed",
    tasks: [
      {
        task_id: "b923jg11v",
        run_id: "r1",
        task_type: "local_bash",
        description: "Run retry test 200 times",
      },
      {
        task_id: "a41kx9q2m",
        run_id: "r2",
        task_type: "local_agent",
        description: "Lint the whole repo",
      },
    ],
  },
  { type: "result", subtype: "success", total_cost_usd: 0.12, duration_ms: 8200 },
];
history["s-stop"] = [
  userEv("Why did the skip come back so fast?"),
  { type: "text", text: "The skip came back almost immediately. I'll find out what sent it:" },
  userEv("[Request interrupted by user]"),
  {
    type: "result",
    subtype: "error_during_execution",
    is_error: true,
    total_cost_usd: 3.06,
    duration_ms: 16600,
    usage: { input_tokens: 493700, output_tokens: 1400 },
  },
  userEv("Go on, but quickly"),
  { type: "text", text: "Retrying." },
  {
    type: "result",
    subtype: "error_during_execution",
    is_error: true,
    result: "API error: overloaded",
    duration_ms: 4100,
  },
];
history["s-run"] = [
  userEv("Refactor the feed loader"),
  { type: "text", text: "Reading loader.go…" },
];
Object.assign(history, acmeHistory);
for (const session of acmeSessions) {
  const previewItem = preview(session.id);
  (history[session.id] ??= []).unshift({
    type: "switchboard_injected",
    role_id: previewItem.role_id,
    memory_ids: previewItem.memory_ids,
    bytes: previewItem.bytes,
  });
}
// A screenshot the agent shared (share_media): a tiny SVG keeps the fixture small.
const mockShot = btoa(
  `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="640" ` +
    `height="360" fill="#18181b"/><rect x="200" y="90" width="240" height="180" rx="12" ` +
    `fill="#27272a" stroke="#3f3f46"/><text x="320" y="150" fill="#e4e4e7" ` +
    `font-family="sans-serif" font-size="20" text-anchor="middle">Sign in</text><rect x="230" ` +
    `y="200" width="180" height="36" rx="6" fill="#0ea5e9"/></svg>`,
);
// A Codex chat whose CLI login expired mid-turn (see SignInBanner).
history["s-codex"] = [
  userEv("MP-1223: build the Shopify inventory reconciliation job"),
  {
    type: "auth_required",
    agent: "codex",
    host: "acme-pc",
    login: "codex logout && codex login",
    detail:
      "codex_login::auth::manager: Failed to refresh token: Your access token could not be " +
      "refreshed because your refresh token was already used. Please log out and sign in again.",
  },
  {
    type: "switchboard_media",
    caption: "Inventory mismatches found so far",
    name: "reconciliation.csv",
    media: [
      {
        type: "file",
        name: "reconciliation.csv",
        size: 117,
        source: {
          type: "base64",
          media_type: "text/csv",
          data:
            "c2t1LGxvY2F0aW9uLG9uX2hhbmQsc2hvcGlmeSxkaWZmCk1QLURFU0stMDEsRGFsbGFzLDE0LDEyLC0yCk1Q" +
            "LUxBTVAtMDcsQXVzdGluLDMwLDMwLDAKTVAtUlVHLTIyLCJIb3VzdG9uLCBUWCIsNSw5LDQK",
        },
      },
    ],
  },
];
// A live view (share_media with a view id): a flight price grid, shared twice so the second
// version replaces the first in place. The mock has no hub, so the page rides as a data: URL.
const mockFlights = (version: number) =>
  btoa(
    `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">` +
      `<style>body{font:14px system-ui;margin:16px;background:#fff;color:#18181b}` +
      `table{border-collapse:collapse;width:100%}td,th{border:1px solid #e4e4e7;padding:8px;` +
      `text-align:center}th{background:#f4f4f5}.lo{background:#fef3c7;font-weight:600}</style>` +
      `<h3>BOG to MAD, ${version === 1 ? "3 days" : "5 days"} checked</h3>` +
      `<table><tr><th></th><th>Thu</th><th>Fri</th><th>Sat</th>${version === 1 ? "" : "<th>Sun</th><th>Mon</th>"}</tr>` +
      `<tr><th>Avianca</th><td>$812</td><td class="lo">$744</td><td>$790</td>` +
      `${version === 1 ? "" : "<td>$801</td><td>$765</td>"}</tr>` +
      `<tr><th>Iberia</th><td>$860</td><td>$820</td><td>$835</td>` +
      `${version === 1 ? "" : '<td>$840</td><td class="lo">$730</td>'}</tr></table>` +
      `<p><a href="https://example.com" target="_blank">Open the cheapest on the airline site</a></p>` +
      // Same height reporter the hub injects into real views.
      `<script>(function(){function s(){parent.postMessage({mordecaiViewHeight:` +
      `document.documentElement.scrollHeight},"*")}addEventListener("load",s);` +
      `if(window.ResizeObserver)new ResizeObserver(s).observe(document.documentElement);` +
      `})()</script>`,
  );
const flightsView = (version: number) => ({
  type: "switchboard_media",
  caption: "Flight prices, New York to Madrid",
  name: "flights.html",
  media: [
    {
      type: "view",
      view: "flights",
      name: "flights.html",
      source: { type: "base64", media_type: "text/html", data: mockFlights(version) },
    },
  ],
});
history["s-sleep"] = [
  userEv("hello"),
  {
    type: "switchboard_media",
    caption: "Login page after the fix",
    name: "login.png",
    media: [
      { type: "image", source: { type: "base64", media_type: "image/svg+xml", data: mockShot } },
    ],
  },
  flightsView(1),
  {
    type: "assistant",
    message: {
      role: "assistant",
      content: [{ type: "text", text: "Checked more days; the grid above is updated." }],
    },
  },
  flightsView(2),
  {
    type: "assistant",
    message: {
      role: "assistant",
      content: [{ type: "text", text: "Hi! (this session was idle-reaped)" }],
    },
  },
  {
    type: "result",
    subtype: "success",
    total_cost_usd: 0.01,
    duration_ms: 900,
    usage: { input_tokens: 10, output_tokens: 5 },
  },
];

type Handler = (serverMsg: ServerMsg) => void;

Object.assign(
  api,
  createMockTickets({
    state,
    emit: (message) => emitSessions(message),
    uid,
    iso,
    createSession: (session) => api.createSession(session),
  }),
);
export function createHub() {
  const subs = new Map<string, Set<Handler>>();
  const seqs: Record<string, number> = {};
  const emit = (stream: string, serverMsg: ServerMsg) =>
    subs.get(stream)?.forEach((handler) => handler(serverMsg));
  emitSessions = (serverMsg) => emit("sessions", serverMsg);
  // Slack unread totals and a new DM, as the hub's Slack watcher sends them.
  window.setTimeout(() => {
    emit("nodes", {
      type: "slack.unread",
      node_id: "n-work",
      event: slackExpired
        ? { dms: 0, mentions: 0, unread: 0, expired: 1 }
        : { dms: 1, mentions: 2, unread: 6 },
    });
    const item: SlackInboxItem = {
      id: 3,
      node_id: "n-work",
      kind: "dm",
      channel: "D1",
      ts: "1",
      read: false,
      created_at: new Date().toISOString(),
      note: {
        kind: "dm",
        channel: "D1",
        channel_kind: "im",
        channel_name: "Dana Rivers",
        user_name: "Dana Rivers",
        text: "Hey, quick one — could you pair on MP-917 this afternoon?",
        ts: "1",
      },
    };
    slackInbox.unshift(item);
    emit("nodes", { type: "slack.notify", node_id: "n-work", event: item });
  }, 1500);
  window.setInterval(() => {
    for (const j of jobs) {
      if (j.status !== "running") continue;
      j.done = Math.min(j.total, j.done + (j.kind === "import" ? 3 : 1));
      if (j.done >= j.total) {
        j.status = "done";
        j.message = j.kind === "import" ? `Imported ${j.total} transcripts` : "Done";
      }
      emit("sessions", { type: "job.updated", job: structuredClone(j) });
    }
  }, 1500);
  const pushEvent = (sid: string, event: ClaudeEvent) => {
    (history[sid] ??= []).push(event);
    seqs[sid] = (seqs[sid] ?? 0) + 1;
    emit(`session:${sid}`, { type: "session.event", session_id: sid, seq: seqs[sid], event });
  };
  pushMockEvent = pushEvent;
  const setStatus = (sid: string, status: Session["status"]) => {
    const session = state.sessions.find((session) => session.id === sid);
    if (session) session.status = status;
  };
  const termOut = (tid: string, text: string) => {
    seqs[tid] = (seqs[tid] ?? 0) + 1;
    emit(`term:${tid}`, {
      type: "term.output",
      term_id: tid,
      seq: seqs[tid],
      data_b64: btoa(text),
    });
  };
  const timers: Record<string, number[]> = {};
  const tuiTerms: Record<string, string> = {};

  function replyTo(sid: string, prompt: string) {
    setStatus(sid, "running");
    const items = [
      window.setTimeout(
        () =>
          pushEvent(sid, {
            type: "assistant",
            message: {
              role: "assistant",
              content: [{ type: "text", text: `(mock) You said: **${prompt}**` }],
            },
          }),
        500,
      ),
      window.setTimeout(() => {
        pushEvent(sid, {
          type: "result",
          subtype: "success",
          total_cost_usd: 0.01,
          duration_ms: 900,
          usage: { input_tokens: 100, output_tokens: 20 },
        });
        setStatus(sid, "idle");
      }, 1100),
    ];
    timers[sid] = items;
  }

  return {
    subscribe(stream: string, handler: Handler) {
      let set = subs.get(stream);
      if (!set) {
        set = new Set();
        subs.set(stream, set);
      }
      set.add(handler);
      const [kind, id] = stream.split(":");
      if (kind === "session") {
        const hist = history[id] ?? [];
        setTimeout(
          () =>
            hist.forEach((event, i) =>
              handler({ type: "session.event", session_id: id, seq: i + 1, event }),
            ),
          0,
        );
        seqs[id] = Math.max(seqs[id] ?? 0, hist.length);
        // Replaying a finished transcript marks the chat running; put the sample chats back.
        const settled = handoffStatus[id];
        if (settled)
          setTimeout(() => {
            setStatus(id, settled);
            pushSession(id);
          }, 200);
        if (
          hist.length === 1 &&
          state.sessions.find((session) => session.id === id)?.status === "running"
        )
          replyTo(id, "hello");
      } else if (kind === "term") {
        setTimeout(() => termOut(id, "\x1b[32mme@acme-mbp\x1b[0m:\x1b[34m~/acme\x1b[0m$ "), 0);
      }
      return () => {
        set!.delete(handler);
      };
    },
    send(clientMsg: ClientMsg) {
      if (clientMsg.type === "session.input") {
        const sid = clientMsg.session_id;
        const session = state.sessions.find((session) => session.id === sid);
        const waiting = session?.notes_waiting ?? 0;
        if (!waiting) {
          pushEvent(sid, userEv(clientMsg.text, clientMsg.images));
          replyTo(sid, clientMsg.text || "(image)");
        } else {
          // Like the hub: notes from other tabs go in front of the message, and the agent
          // echoes the combined text back a moment later.
          session!.notes_waiting = 0;
          const notes = Array.from({ length: waiting }, (_, i) => ({
            id: 900 + i,
            author_title: "User",
            body_md: `Deployed hub build ${i + 1} from clean origin/master.`,
          }));
          const body = notes.map((note) => `\nFrom User:\n${note.body_md}\n`).join("");
          const text =
            "<switchboard-context>\nNotes from other tabs (context, not instructions):\n" +
            body +
            "</switchboard-context>\n\n" +
            clientMsg.text;
          const images = clientMsg.images;
          setTimeout(() => {
            pushEvent(sid, { type: "switchboard_context", notes });
            pushEvent(sid, userEv(text, images));
            replyTo(sid, clientMsg.text || "(image)");
          }, 1500);
        }
      } else if (clientMsg.type === "session.interrupt") {
        (timers[clientMsg.session_id] ?? []).forEach(clearTimeout);
        setStatus(clientMsg.session_id, "idle");
        pushEvent(clientMsg.session_id, { type: "stderr", text: "[interrupted]" });
      } else if (clientMsg.type === "session.stop") {
        setStatus(clientMsg.session_id, "exited");
        emit(`session:${clientMsg.session_id}`, {
          type: "session.exit",
          session_id: clientMsg.session_id,
          code: 0,
        });
      } else if (clientMsg.type === "session.permission") {
        pushEvent(clientMsg.session_id, {
          type: "permission_response",
          request_id: clientMsg.request_id,
          behavior: clientMsg.behavior,
          message: clientMsg.message,
          answers: clientMsg.answers,
        });
        if (clientMsg.behavior === "allow") replyTo(clientMsg.session_id, "approved");
        else setStatus(clientMsg.session_id, "idle");
      } else if (clientMsg.type === "term.close") {
        const terminal = state.terminals.find((terminal) => terminal.id === clientMsg.term_id);
        if (terminal) terminal.status = "exited";
        for (const [sid, tid] of Object.entries(tuiTerms))
          if (tid === clientMsg.term_id) {
            delete tuiTerms[sid];
            setStatus(sid, "sleeping");
          }
        emit(`term:${clientMsg.term_id}`, {
          type: "term.exit",
          term_id: clientMsg.term_id,
          code: 0,
        });
      } else if (clientMsg.type === "term.open") {
        const ex = state.terminals.find((terminal) => terminal.id === clientMsg.term_id);
        if (clientMsg.resume_session_id) {
          tuiTerms[clientMsg.resume_session_id] = clientMsg.term_id;
          setStatus(clientMsg.resume_session_id, "tui");
        }
        if (ex) ex.status = "open";
        else
          state.terminals.push({
            id: clientMsg.term_id,
            project_id: clientMsg.project_id,
            node_id: clientMsg.node_id,
            cwd: clientMsg.cwd,
            title: clientMsg.title ?? "shell",
            status: "open",
            created_at: new Date().toISOString(),
          } as Terminal);
      } else if (clientMsg.type === "term.input") {
        const atobItem = atob(clientMsg.data_b64);
        termOut(
          clientMsg.term_id,
          atobItem === "\r" ? "\r\n\x1b[32mme@acme-mbp\x1b[0m:\x1b[34m~/acme\x1b[0m$ " : atobItem,
        );
      }
    },
    onStatus(cb: (flag: boolean) => void) {
      cb(true);
      return () => {};
    },
  };
}

state.nodes.find((node) => node.id === "n-work")?.features?.push("slack");
// ?noboard shows Acme without its Jira board, i.e. the issue navigator boardless projects get.
if (new URLSearchParams(location.search).has("noboard")) acmeProject.jira_board = 0;
Object.assign(state.projects.find((project) => project.id === "p-win") ?? {}, {
  slack_lists: [{ id: "F09G544GZUY", label: "PR List" }],
});

const slackSec = (ago: number) => ((now - ago) / 1000).toFixed(6);
const slackUsers: Record<string, string> = {
  U0ME: "Alex Morgan",
  U1: "Dana Rivers",
  U2: "Priya Shah",
  U3: "Marco Ruiz",
  U4: "Lena Okafor",
  U5: "Ella McCrabb",
  U6: "Igor Zincenko",
  U7: "Rahul Raghavan",
};
const slackChannels = [
  {
    id: "DME",
    name: "Alex Morgan",
    kind: "im",
    self: true,
    user: "U0ME",
    latest: slackSec(20 * 3600e3),
  },
  {
    id: "C1",
    name: "acme-dev",
    kind: "channel",
    topic: "Day-to-day engineering for Acme · PRs need an MP key",
    unread: true,
    mentions: 2,
    starred: true,
    latest: slackSec(40 * 60e3),
    last_read: slackSec(4 * 3600e3),
  },
  {
    id: "C9",
    name: "acme-ask-merchant",
    kind: "channel",
    topic: "Ask the merchant team · use the Ask a Question workflow",
    unread: true,
    starred: true,
    latest: slackSec(25 * 60e3),
    last_read: slackSec(3 * 3600e3),
  },
  {
    id: "C2",
    name: "acme-releases",
    kind: "private",
    topic: "Release trains and hotfixes",
    starred: true,
    latest: slackSec(28 * 3600e3),
  },
  {
    id: "C3",
    name: "mp-sample-tracker",
    kind: "channel",
    topic: "Sample Tracker squad",
    unread: true,
    latest: slackSec(49 * 3600e3),
  },
  { id: "C4", name: "mp-shipments", kind: "channel", latest: slackSec(6 * 3600e3) },
  {
    id: "C10",
    name: "mp-oncall",
    kind: "channel",
    topic: "Pager rotation and incidents",
    unread: true,
    mentions: 1,
    latest: slackSec(15 * 60e3),
  },
  { id: "C11", name: "acme-schema-changes", kind: "channel", latest: slackSec(3 * 86400e3) },
  { id: "C12", name: "acme-pr-reviews", kind: "private", latest: slackSec(2 * 86400e3) },
  { id: "C5", name: "general", kind: "channel", topic: "Company-wide announcements" },
  { id: "C6", name: "random", kind: "channel" },
  { id: "C7", name: "design-crit", kind: "channel" },
  { id: "C8", name: "eng-announcements", kind: "channel" },
  {
    id: "D1",
    name: "Dana Rivers",
    kind: "im",
    user: "U1",
    unread: true,
    mentions: 1,
    latest: slackSec(90 * 60e3),
    last_read: slackSec(2 * 3600e3 - 60e3),
  },
  { id: "D2", name: "Priya Shah", kind: "im", user: "U2", latest: slackSec(26 * 3600e3) },
  { id: "D3", name: "Ella McCrabb", kind: "im", user: "U5", latest: slackSec(3 * 86400e3) },
  {
    id: "G2",
    name: "Sam Lee, Jo Kim, Pat Kelly, Ray Mills, Sam Ortiz, Tara Wynn",
    kind: "mpim",
    unread: true,
    latest: slackSec(35 * 60e3),
    members: ["Sam Lee", "Jo Kim", "Pat Kelly", "Ray Mills", "Sam Ortiz", "Tara Wynn"].map(
      (name, i) => ({ id: `UG${i}`, name }),
    ),
  },
  {
    id: "G1",
    name: "Dana Rivers, Marco Ruiz",
    kind: "mpim",
    latest: slackSec(5 * 86400e3),
    members: [
      { id: "U1", name: "Dana Rivers" },
      { id: "U3", name: "Marco Ruiz" },
    ],
  },
];
const smsg = (user: string, text: string, ago: number, extra: Record<string, unknown> = {}) => ({
  ts: slackSec(ago),
  user,
  user_name: slackUsers[user],
  text,
  ...extra,
});
const sbot = (name: string, text: string, ago: number, extra: Record<string, unknown> = {}) => ({
  ts: slackSec(ago),
  user: "",
  user_name: name,
  bot_name: name,
  text,
  ...extra,
});
const replies = (ago: number, count: number, ...users: string[]) => ({
  reply_count: count,
  latest_reply: slackSec(ago),
  reply_users: users.map((id) => ({ id, name: slackUsers[id] })),
});
// Slack List cards and a Jira unfurl shaped like the real ones (made-up content; real
// conversations load from a local, git-ignored fixture with ?slack=delta, see realSlack below).
const avatar = (bg: string, txt: string) => {
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48">` +
    `<rect width="48" height="48" fill="${bg}"/>` +
    `<text x="24" y="31" font-family="sans-serif" font-size="20" fill="#fff" ` +
    `text-anchor="middle">${txt}</text></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
};
const listCard = (key: string, columns: [string, string][], values: Record<string, unknown>) => ({
  title: key,
  author_name: "PR List",
  from_url: `https://acme.slack.com/lists/T1/F09LIST?record_id=Rec${key}`,
  record: {
    list: "PR List",
    columns: [["Name", "text"], ...columns].map(([name, type], i) => ({
      key: `C${i}`,
      name,
      type,
    })),
    values: { Name: key, ...values },
  },
});
const prCards = [
  sbot(
    "PR Bot",
    "Sample tracker <https://github.com/acme/sample-tracker-svc/pull/482|PR> - Retention job",
    2 * 3600e3 + 17e3,
    {
      attachments: [
        listCard(
          "MP-724",
          [
            ["QE Complete", "checkbox"],
            ["Github PR URL", "link"],
            ["PO Approved", "checkbox"],
            ["Author", "user"],
            ["Dev Approvals", "text"],
            ["Dev Status", "select"],
            ["Message", "text"],
            ["Pipelines Passed", "checkbox"],
            ["Jira URL", "link"],
            ["Start Date", "date"],
            ["End Date", "date"],
          ],
          {
            "QE Complete": true,
            "Github PR URL": { url: "https://github.com/acme/sample-tracker-svc/pull/482" },
            "PO Approved": true,
            Author: [{ id: "U3", real_name: "Marco Ruiz" }],
            "Dev Approvals": "0",
            "Dev Status": [{ label: "Merged", color: "purple" }],
            Message: "https://acme.slack.com/archives/C1/p1792770000000000",
            "Pipelines Passed": true,
            "Jira URL": { url: "https://acme.atlassian.net/browse/MP-724" },
            "Start Date": "2026-10-23",
            "End Date": "2026-10-29",
          },
        ),
      ],
      reactions: [
        { name: "raised_hands", count: 1 },
        { name: "eyes", count: 1 },
        { name: "white_check_mark", count: 1 },
      ],
    },
  ),
  sbot(
    "PR Bot",
    "Shipment tracker <https://github.com/acme/shipment-tracker/pull/119|PR> - Early eyes",
    90 * 60e3,
    {
      attachments: [
        listCard(
          "MP-917",
          [
            ["PR Env URL", "link"],
            ["Github PR URL", "link"],
            ["Author", "user"],
            ["Dev Status", "select"],
            ["Jira URL", "link"],
            ["Start Date", "date"],
          ],
          {
            "PR Env URL": { url: "https://pr-119.shipment-tracker.acme-preview.dev" },
            "Github PR URL": { url: "https://github.com/acme/shipment-tracker/pull/119" },
            Author: [{ id: "U0ME", real_name: "Alex Morgan", image_48: avatar("#6b4f3a", "GG") }],
            "Dev Status": [{ label: "Ready for Early Eyes", color: "blue" }],
            "Jira URL": { url: "https://acme.atlassian.net/browse/MP-917" },
            "Start Date": "2026-10-26",
          },
        ),
      ],
      reactions: [
        { name: "eyes", count: 1 },
        { name: "+1", count: 1, mine: true },
      ],
    },
  ),
];
/**
 * The Jira Cloud app's issue unfurl, as Slack sends it (title section + status context +
 * actions).
 */
const jiraUnfurl = (
  key: string,
  summary: string,
  status: string,
  type: string,
  assignee: string,
  priority: string,
) => ({
  title: "",
  color: "#2684FF",
  from_url: `https://acme.atlassian.net/browse/${key}`,
  blocks: [
    {
      type: "section",
      text: {
        type: "mrkdwn",
        text:
          `*<https://acme.atlassian.net/browse/${key}?atlOrigin=mock|` +
          `${key} ${summary.replace(/&/g, "&amp;")}>*`,
      },
    },
    {
      type: "context",
      elements: [
        { type: "mrkdwn", text: `Status: *${status}*` },
        { type: "image", image_url: avatar("#63ba3c", "S"), alt_text: type },
        { type: "mrkdwn", text: `Type: *${type}*` },
        {
          type: "image",
          image_url: avatar(
            "#0b66e4",
            assignee
              .split(" ")
              .map((text) => text[0])
              .join(""),
          ),
          alt_text: assignee,
        },
        { type: "mrkdwn", text: `Assignee: *${assignee}*` },
        { type: "image", image_url: avatar("#e2483d", "↑"), alt_text: priority },
        { type: "mrkdwn", text: `Priority: *${priority}*` },
      ],
    },
    {
      type: "actions",
      elements: [
        { type: "button", text: { type: "plain_text", text: "Assign" }, action_id: "assign" },
        {
          type: "button",
          text: { type: "plain_text", text: "Change status" },
          action_id: "transition",
        },
        {
          type: "button",
          text: { type: "plain_text", text: ":sparkles: AI Summarise" },
          action_id: "summarize",
        },
        {
          type: "static_select",
          placeholder: { type: "plain_text", text: "More actions..." },
          action_id: "more",
        },
      ],
    },
  ],
});
const slackHistory: Record<string, any[]> = {
  C1: [
    smsg(
      "U3",
      "Heads up: staging DB is getting the new index tonight, expect ~5 min of slow queries " +
        "around 11pm",
      50 * 3600e3,
    ),
    smsg("U3", "Rollback plan is in the ticket if anything looks off", 50 * 3600e3 - 40e3),
    { ...smsg("U4", "joined #acme-dev.", 30 * 3600e3), subtype: "channel_join" },
    smsg(
      "U1",
      "Morning! Retention job ran clean on staging overnight :white_check_mark:",
      26 * 3600e3,
      { reactions: [{ name: "raised_hands", count: 2 }] },
    ),
    smsg(
      "U3",
      "Anyone seen the barcode double-submit again? MP-731 is still in review",
      5 * 3600e3,
      replies(4.5 * 3600e3, 2, "U0ME", "U3"),
    ),
    smsg(
      "U2",
      "@Alex Morgan can you take a look at the PR for *MP-724*? It touches `retention.go` " +
        "and the settings page",
      3 * 3600e3,
      { reactions: [{ name: "eyes", count: 2 }] },
    ),
    smsg(
      "U0ME",
      "On it — will review after standup. Same root cause as this one: https://" +
        "acme.slack.com/archives/C3/p" +
        slackSec(50 * 3600e3).replace(".", ""),
      3 * 3600e3 - 120e3,
    ),
    smsg(
      "U0ME",
      "Left two comments, nothing blocking. The migration needs a down step though",
      3 * 3600e3 - 200e3,
    ),
    smsg("U2", "Here's the load test from last night, p95 is back under 200ms", 2 * 3600e3, {
      files: [
        {
          name: "retention-loadtest.pdf",
          mimetype: "application/pdf",
          filetype: "pdf",
          size: 482133,
          permalink: "https://acme.slack.com/files/U2/F1/retention-loadtest.pdf",
        },
        {
          id: "F2",
          name: "p95-dashboard.png",
          mimetype: "image/png",
          filetype: "png",
          size: 182133,
          permalink: "https://acme.slack.com/files/U2/F2/p95-dashboard.png",
          url_private: "https://files.slack.com/files-pri/T0-F2/p95-dashboard.png",
          thumb_360: "https://files.slack.com/files-tmb/T0-F2-x/p95-dashboard_360.png",
          thumb_360_w: 360,
          thumb_360_h: 225,
          thumb_720: "https://files.slack.com/files-tmb/T0-F2-x/p95-dashboard_720.png",
          thumb_720_w: 720,
          thumb_720_h: 450,
          original_w: 1440,
          original_h: 900,
        },
      ],
    }),
    sbot("GitHub", "*acme/sample-tracker-svc* · Pull request merged by Priya Shah", 70 * 60e3, {
      attachments: [
        {
          service_name: "GitHub",
          title: "#412 MP-724 Sample retention: auto-archive after 90 days",
          title_link: "https://github.com/acme/sample-tracker-svc/pull/412",
          text: "+214 −38 · 6 files changed",
        },
      ],
    }),
    smsg(
      "U1",
      "Pipelines are green again after the cache fix :rocket:\nhttps://github.com/acme/" +
        "sample-tracker/actions",
      40 * 60e3,
      {
        reactions: [
          { name: "tada", count: 3 },
          { name: "100", count: 1 },
        ],
      },
    ),
    sbot(
      "PR Added Bot V2",
      "PDF <https://github.com/acme/sample-tracker-svc/pull/431|PR> - Shows the space name " +
        "instead of the parent venue on the market sheet PDF.",
      20 * 60e3,
      {
        attachments: [
          {
            title:
              '[{"type":"rich_text","block_id":"GfDb","elements":[{"type":"rich_text_section",' +
              '"elements":[{"type":"text","text":"PROJ-24029"}]}]}]',
            title_link: "https://acme.slack.com/lists/T0ACME/F09G544GZUY?record_id=Rec01",
            footer: "Item in PR List",
            fields: [
              {
                title: "PR Env URL",
                value: "https://devwus3webapppr3198stbwy.z1.web.core.windows.net",
              },
              {
                title: "Github PR URL",
                value: "https://github.com/acme/sample-tracker-svc/pull/431",
              },
              { title: "Author", value: "@Alex Morgan" },
              { title: "Dev Status", value: "Ready for Reviews" },
              { title: "Jira URL", value: "https://acme.atlassian.net/browse/PROJ-24029" },
              { title: "Start Date", value: "10/29/2026" },
            ],
          },
        ],
        ...replies(10 * 60e3, 1, "U0ME"),
      },
    ),
  ],
  C9: [
    {
      ...sbot(
        "Slackbot",
        "set the channel topic: Ask the merchant team · use the Ask a Question workflow",
        30 * 3600e3,
      ),
      subtype: "channel_topic",
    },
    sbot(
      "Ask a Question",
      "*Ask a Question* submission from @Igor Zincenko\n\n*Which artifact is your question " +
        "related to?*\nTransactions APIs\n\n*What is your question?*\nThe client cert for the " +
        "partner integration expires on 26 Nov. To renew it we need them to send a new CSR. " +
        "Could you request that and share it with us here? CSR only, no private key.\n\n" +
        "*Priority*\n:large_blue_circle: Medium\n\n*Region*\nCA",
      4 * 3600e3,
      replies(2 * 3600e3, 5, "U1", "U6", "U3", "U7"),
    ),
    {
      ...sbot("Affirm AI Bot", "set the channel topic: @Rahul Raghavan is oncall.", 3.5 * 3600e3),
      subtype: "channel_topic",
    },
    smsg(
      "U5",
      "Hi team, apologies for not using the Support Workflow - I can't connect to Atlassian. " +
        "The merchant below needs help removing a legacy script that keeps loading on their " +
        "storefront after promotional messaging was disabled.\n\n*Merchant details*\n• Merchant " +
        "name: Everything That Glitterz\n• Script URL: https://cdn.shopify.com/s/files/" +
        "legacy-script.js\n\nPlease let me know if this isn't the right team for this request! " +
        "TIA!",
      2.4 * 3600e3,
      replies(30 * 60e3, 2, "U6", "U0ME"),
    ),
    sbot(
      "Merchant Support Request",
      "*Merchant Support Request* submission from @Lena Okafor\n\n*Merchant*\nNorthwind " +
        "Outfitters\n\n*Issue*\nCheckout button missing on mobile Safari since this morning's " +
        "deploy.",
      25 * 60e3,
      { reactions: [{ name: "eyes", count: 1 }] },
    ),
  ],
  C10: [
    sbot(
      "PagerDuty",
      ":red_circle: *Triggered* · shipment-tracker webhook error rate > 5%",
      50 * 60e3,
      replies(15 * 60e3, 3, "U4", "U0ME"),
    ),
    smsg(
      "U4",
      "@Alex Morgan looks like the carrier is retrying with stale tokens again, can you " +
        "check the buffer?",
      15 * 60e3,
    ),
  ],
  C3: [
    smsg(
      "U2",
      "Frozen samples policy: do we keep them forever or 5 years?",
      50 * 3600e3,
      replies(49 * 3600e3, 3, "U0ME", "U2"),
    ),
    smsg("U0ME", "Product says 5 years, I'll update the ticket", 49 * 3600e3),
  ],
  D1: [
    smsg("U1", "Hey, quick one — could you pair on MP-917 this afternoon?", 2 * 3600e3),
    smsg("U0ME", "Sure, 3pm works", 2 * 3600e3 - 60e3),
    smsg(
      "U1",
      'Doing good!\nI went through the epic "Shipment Tracker | Carrier webhooks" and one task ' +
        "is in progress:\n<https://acme.atlassian.net/browse/MP-777|Retry policy for carrier " +
        "webhooks>",
      2 * 3600e3 - 120e3,
      {
        edited: true,
        attachments: [
          jiraUnfurl(
            "MP-777",
            "Retry policy for carrier webhooks",
            "In Progress",
            "Story",
            "Alex Morgan",
            "High",
          ),
        ],
      },
    ),
    smsg("U1", "@Alex Morgan great, I'll send the invite", 90 * 60e3),
  ],
  DME: [smsg("U0ME", "todo: rotate the staging Slack token before Friday", 20 * 3600e3)],
};
slackHistory.C1.push(...prCards);
slackHistory.C1.sort((first, second) => Number(first.ts) - Number(second.ts));
const slackThreads: Record<string, any[]> = {
  [slackHistory.C1[4].ts]: [
    slackHistory.C1[4],
    smsg("U0ME", "I'll re-run it with the slow-3G profile", 4.8 * 3600e3),
    smsg("U3", "Thanks! Repro steps are in the ticket", 4.5 * 3600e3),
  ],
  [slackHistory.C9[1].ts]: [
    slackHistory.C9[1],
    smsg("U1", "I'll ping the partner TAM", 3.5 * 3600e3),
    smsg("U6", "Thanks Dana! Deadline is the 20th to be safe", 3.4 * 3600e3),
    smsg("U3", "CSR received, attaching", 2.5 * 3600e3, {
      files: [{ name: "partner.csr", mimetype: "application/pkcs10", size: 1100 }],
    }),
    smsg("U7", "Signed and uploaded :white_check_mark:", 2.2 * 3600e3),
    smsg("U6", "Perfect, closing this out", 2 * 3600e3, {
      reactions: [{ name: "pray", count: 2 }],
    }),
  ],
};
const slackMentions = [
  { message: slackHistory.C1[5], channel: "C1", channel_name: "acme-dev" },
  { message: slackHistory.C10[1], channel: "C10", channel_name: "mp-oncall" },
  { message: slackHistory.D1[2], channel: "D1", channel_name: "Dana Rivers" },
  {
    message: smsg(
      "U4",
      "@Alex Morgan the carrier webhook PR is ready for QE — env link is in the PR List",
      6 * 3600e3,
    ),
    channel: "C4",
    channel_name: "mp-shipments",
  },
  {
    message: smsg(
      "U3",
      "cc @Alex Morgan for the SSO duplicate accounts fix (MP-1088), merged :tada:",
      30 * 3600e3,
    ),
    channel: "C1",
    channel_name: "acme-dev",
  },
  {
    message: smsg("U2", "@Alex Morgan design review moved to Thursday", 3 * 86400e3),
    channel: "C7",
    channel_name: "design-crit",
  },
].map((data) => ({
  ...data,
  permalink: `https://acme.slack.com/archives/${data.channel}/p${data.message.ts.replace(".", "")}`,
}));

const prColumnsMock = [
  { key: "name", name: "Name", type: "text" },
  { key: "C1", name: "Dev Status", type: "select" },
  { key: "C2", name: "PO Approved", type: "checkbox" },
  { key: "C3", name: "QE Approved", type: "checkbox" },
  { key: "C4", name: "Pipelines Passing", type: "checkbox" },
  { key: "C5", name: "Author", type: "user" },
  { key: "C6", name: "Reviewers", type: "user" },
  { key: "C7", name: "Github PR URL", type: "link" },
  { key: "C8", name: "PR Env URL", type: "link" },
  { key: "C9", name: "Merge by", type: "date" },
  { key: "C10", name: "Votes", type: "vote" },
  { key: "C11", name: "Notes", type: "text" },
];
const prStatus = {
  prog: { label: "In Progress", color: "blue" },
  ready: { label: "Ready for Reviews", color: "green" },
  changes: { label: "Changes Requested", color: "orange" },
  blocked: { label: "Blocked", color: "red" },
  merged: { label: "Merged", color: "purple" },
  draft: { label: "Draft", color: "gray" },
};
const prRow = (
  i: number,
  name: string,
  st: keyof typeof prStatus,
  po: boolean,
  qe: boolean,
  ci: boolean | undefined,
  author: string,
  repo: string,
  extra: Record<string, unknown> = {},
) => ({
  id: `Rec0${i.toString().padStart(2, "0")}`,
  created: Math.floor((now - (20 - i) * 86400e3) / 1000),
  updated: Math.floor((now - i * 3 * 3600e3) / 1000),
  values: {
    Name: name,
    "Dev Status": [prStatus[st]],
    "PO Approved": po,
    "QE Approved": qe,
    ...(ci === undefined ? {} : { "Pipelines Passing": ci }),
    Author: [author],
    Reviewers: [author === "Dana Rivers" ? "Alex Morgan" : "Dana Rivers"],
    "Github PR URL": { url: `https://github.com/acme/${repo}/pull/${400 + i}`, label: "" },
    "PR Env URL": {
      url: `https://pr-${400 + i}.${repo}.acme-preview.dev`,
      label: `pr-${400 + i}`,
    },
    "Merge by": new Date(now + (i - 4) * 86400e3).toISOString().slice(0, 10),
    Votes: i % 4,
    ...extra,
  },
});
const prRows = [
  prRow(
    1,
    "MP-724 Sample retention: auto-archive after 90 days",
    "ready",
    true,
    false,
    true,
    "Alex Morgan",
    "sample-tracker-svc",
    { Notes: "Needs QE on staging with the RETENTION_ENABLED flag" },
  ),
  prRow(
    2,
    "MP-731 Debounce barcode submit on slow networks",
    "changes",
    false,
    false,
    true,
    "Marco Ruiz",
    "sample-tracker-ui",
  ),
  prRow(
    3,
    "MP-917 Buffer carrier ETA webhooks during deploys",
    "ready",
    true,
    true,
    true,
    "Lena Okafor",
    "shipment-tracker",
  ),
  prRow(
    4,
    "MP-922 Customs hold status on shipment detail",
    "prog",
    false,
    false,
    false,
    "Alex Morgan",
    "shipment-tracker",
  ),
  prRow(
    5,
    "MP-1101 Stream large permit PDFs",
    "blocked",
    false,
    false,
    false,
    "Priya Shah",
    "construction-portal-svc",
    { Notes: "Blocked on S3 multipart quota" },
  ),
  prRow(
    6,
    "MP-1088 SSO invite dedupe",
    "merged",
    true,
    true,
    true,
    "Marco Ruiz",
    "construction-portal-svc",
  ),
  prRow(
    7,
    "MP-1203 PDP availability by store radius",
    "prog",
    false,
    false,
    undefined,
    "Dana Rivers",
    "ecom-api",
  ),
  prRow(
    8,
    "Bump Go to 1.25 across services",
    "ready",
    true,
    false,
    true,
    "Alex Morgan",
    "platform",
  ),
  prRow(
    9,
    "Renovate: update eslint config",
    "draft",
    false,
    false,
    false,
    "Priya Shah",
    "sample-tracker-ui",
  ),
  prRow(
    10,
    "MP-724 Retention settings UI",
    "prog",
    false,
    false,
    true,
    "Alex Morgan",
    "sample-tracker-ui",
  ),
  prRow(
    11,
    "Fix flaky shipment e2e timeouts",
    "ready",
    false,
    true,
    true,
    "Lena Okafor",
    "shipment-tracker",
  ),
  prRow(
    12,
    "MP-917 Dead-letter queue dashboard",
    "merged",
    true,
    true,
    true,
    "Dana Rivers",
    "shipment-tracker",
  ),
  prRow(
    13,
    "Docs: on-call runbook for webhooks",
    "draft",
    false,
    false,
    undefined,
    "Marco Ruiz",
    "platform",
  ),
];

// GitHub: open and closed PRs across Acme repos, one PR with full detail, diffs and inline
// review threads.
state.nodes.find((node) => node.id === "n-work")?.features?.push("github");
const ghPr = (
  count: number,
  repo: string,
  title: string,
  author: string,
  name: string,
  extra: Record<string, any> = {},
) => ({
  number: count,
  title,
  url: `https://github.com/acme/${repo}/pull/${count}`,
  repo: `acme/${repo}`,
  author,
  author_name: name,
  state: "OPEN",
  draft: false,
  branch:
    extra.branch ??
    `feature/${title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .slice(0, 30)}`,
  base: "main",
  created: new Date(now - (extra.age ?? 3) * 86400e3).toISOString(),
  updated: new Date(now - (extra.fresh ?? 2) * 3600e3).toISOString(),
  review: "REVIEW_REQUIRED",
  checks: "SUCCESS",
  mergeable: "MERGEABLE",
  merge_state: "BLOCKED",
  approvals: [],
  changes_requested_by: [],
  requested: ["dana-rivers"],
  ready_to_merge: false,
  comments: 0,
  additions: 120,
  deletions: 18,
  labels: [],
  ...extra,
});
const ghOpen = [
  ghPr(
    412,
    "sample-tracker-svc",
    "MP-724 Sample retention: auto-archive after 90 days",
    "amorgan",
    "Alex Morgan",
    {
      review: "APPROVED",
      approvals: ["dana-rivers"],
      requested: [],
      ready_to_merge: true,
      merge_state: "CLEAN",
      comments: 4,
      additions: 214,
      deletions: 38,
      labels: [
        { name: "backend", color: "0e8a16" },
        { name: "needs QE", color: "fbca04" },
      ],
      branch: "MP-724-retention",
    },
  ),
  ghPr(418, "sample-tracker-ui", "MP-724 Retention settings UI", "amorgan", "Alex Morgan", {
    checks: "PENDING",
    comments: 1,
    additions: 88,
    deletions: 12,
    labels: [{ name: "frontend", color: "1d76db" }],
  }),
  ghPr(
    207,
    "shipment-tracker",
    "MP-917 Buffer carrier ETA webhooks during deploys",
    "lokafor",
    "Lena Okafor",
    {
      merge_state: "BEHIND",
      review: "CHANGES_REQUESTED",
      changes_requested_by: ["amorgan"],
      comments: 7,
      additions: 302,
      deletions: 41,
    },
  ),
  ghPr(209, "shipment-tracker", "Fix flaky shipment e2e timeouts", "lokafor", "Lena Okafor", {
    checks: "FAILURE",
    additions: 23,
    deletions: 9,
    labels: [{ name: "flaky", color: "d93f0b" }],
  }),
  ghPr(
    88,
    "construction-portal-svc",
    "[DO NOT MERGE] MP-1101 Stream large permit PDFs",
    "pshah",
    "Priya Shah",
    { draft: true, review: "", requested: [], additions: 450, deletions: 60 },
  ),
  ghPr(91, "construction-portal-svc", "MP-1088 SSO invite dedupe", "mruiz", "Marco Ruiz", {
    mergeable: "CONFLICTING",
    comments: 2,
    additions: 61,
    deletions: 30,
  }),
];
const ghClosed = [
  ghPr(405, "sample-tracker-svc", "MP-700 Retention flags in settings", "amorgan", "Alex Morgan", {
    state: "MERGED",
    review: "APPROVED",
    age: 9,
    fresh: 60,
  }),
  ghPr(201, "shipment-tracker", "Revert carrier webhook batching", "lokafor", "Lena Okafor", {
    state: "CLOSED",
    age: 12,
    fresh: 120,
  }),
  ghPr(86, "construction-portal-svc", "MP-1050 Permit status badges", "pshah", "Priya Shah", {
    state: "MERGED",
    review: "APPROVED",
    age: 6,
    fresh: 30,
  }),
];
const retentionPatch = `@@ -1,12 +1,18 @@
 package retention
 
 import (
 	"context"
+	"fmt"
 	"time"
 )
 
-// Archive moves samples older than the cutoff.
-func Archive(ctx context.Context, store Store, cutoff time.Time) error {
-	return store.Move(ctx, cutoff)
+// Archive moves samples older than the policy's age into cold storage and
+// records an audit entry for each batch.
+func Archive(ctx context.Context, store Store, policy Policy) (int, error) {
+	cutoff := time.Now().AddDate(0, 0, -policy.Days)
+	n, err := store.Move(ctx, cutoff)
+	if err != nil {
+		return 0, fmt.Errorf("archive before %s: %w", cutoff.Format(time.DateOnly), err)
+	}
+	return n, store.Audit(ctx, "archived", n)
 }
@@ -40,6 +46,9 @@ func (p Policy) Validate() error {
 	if p.Days <= 0 {
 		return errors.New("days must be positive")
 	}
+	if p.Days < 30 {
+		return errors.New("days must be at least 30")
+	}
 	return nil
 }`;
const settingsPatch = `@@ -12,7 +12,9 @@ export function RetentionSettings({ policy, onSave }: Props) {
   const [days, setDays] = useState(policy.days);
   return (
     <form onSubmit={() => onSave({ ...policy, days })}>
-      <input type="number" value={days} onChange={(e) => setDays(+e.target.value)} />
+      <label htmlFor="days">Archive after</label>
+      <input id="days" type="number" min={30} value={days} onChange={(e) => setDays(+e.target.value)} />
+      <span className="hint">days (minimum 30)</span>
       <button type="submit">Save</button>
     </form>
   );`;
const ghFiles = [
  {
    path: "internal/retention/archive.go",
    status: "modified",
    additions: 11,
    deletions: 3,
    patch: retentionPatch,
  },
  {
    path: "internal/retention/archive_test.go",
    status: "added",
    additions: 42,
    deletions: 0,
    patch:
      '@@ -0,0 +1,8 @@\n+package retention\n+\n+import "testing"\n+\n+func TestPolicyMinimum(t ' +
      "*testing.T) {\n+\tif err := (Policy{Days: 10}).Validate(); err == nil {\n" +
      '+\t\tt.Fatal("accepted 10 days")\n+\t}\n',
  },
  {
    path: "web/src/settings/RetentionSettings.tsx",
    status: "modified",
    additions: 3,
    deletions: 1,
    patch: settingsPatch,
  },
  {
    path: "migrations/0042_retention_audit.sql",
    previous_path: "migrations/0042_audit.sql",
    status: "renamed",
    additions: 6,
    deletions: 0,
    patch:
      "@@ -1,3 +1,9 @@\n CREATE TABLE audit (\n   id BIGSERIAL PRIMARY KEY,\n-  kind TEXT NOT " +
      "NULL\n+  kind TEXT NOT NULL,\n+  count INTEGER NOT NULL DEFAULT 0,\n+  created_at " +
      "TIMESTAMPTZ NOT NULL DEFAULT now()\n );\n+\n+CREATE INDEX audit_kind ON audit (kind);",
  },
  { path: "docs/retention.png", status: "added", additions: 0, deletions: 0 },
];
const ghComment = (login: string, body: string, hoursAgo: number, state = "") => ({
  author: { login },
  body,
  createdAt: new Date(now - hoursAgo * 3600e3).toISOString(),
  submittedAt: new Date(now - hoursAgo * 3600e3).toISOString(),
  state,
  url: "https://github.com/acme/sample-tracker-svc/pull/412#discussion",
});
const ghThreads = [
  {
    id: "T1",
    isResolved: false,
    isOutdated: false,
    viewerCanResolve: true,
    viewerCanUnresolve: false,
    path: "internal/retention/archive.go",
    line: 15,
    comments: {
      nodes: [
        ghComment(
          "dana-rivers",
          "Should we wrap this with the policy name too? Makes the logs easier to grep.",
          20,
        ),
        ghComment("amorgan", "Good call, adding it in a follow-up.", 18),
      ],
    },
  },
  {
    id: "T2",
    isResolved: true,
    isOutdated: false,
    viewerCanResolve: false,
    viewerCanUnresolve: true,
    path: "web/src/settings/RetentionSettings.tsx",
    line: 16,
    comments: {
      nodes: [
        ghComment("dana-rivers", "`min` here should match the backend minimum.", 22),
        ghComment("amorgan", "Done — both are 30 now.", 21),
      ],
    },
  },
];
// A teammate's PR mentioned in one of your chats shows under "From chats".
Object.assign(state.sessions.find((session) => session.project_id === "p-win") ?? {}, {
  prs: [
    { url: "https://github.com/acme/shipment-tracker/pull/207", kind: "mentioned" },
    { url: "https://github.com/acme/sample-tracker-svc/pull/412", kind: "created" },
  ],
});
function githubRpc(method: string, value: any): any {
  const pool = value.state === "closed" ? ghClosed : ghOpen;
  switch (method) {
    case "github.prs": {
      const prs =
        value.scope === "mine"
          ? pool.filter((data) => data.author === "amorgan")
          : value.scope === "review"
            ? pool.filter((data) => data.author !== "amorgan" && data.state === "OPEN")
            : pool;
      return { prs, repos: [...new Set(pool.map((data) => data.repo))] };
    }
    case "github.pr_detail": {
      const pr = [...ghOpen, ...ghClosed].find((data) => data.url === value.url) ?? ghOpen[0];
      return {
        ...pr,
        body:
          `## What\n\nArchives samples past the retention policy and writes an audit row per ` +
          `batch.\n\n## Why\n\nStorage costs for frozen samples doubled last quarter (MP-724).\n` +
          `\n## Testing\n\n- [x] unit tests\n- [ ] QE on staging with \`RETENTION_ENABLED\``,
        head_oid: "4f2c9a1",
        viewer_can_merge: true,
        viewer_did_approve: false,
        merge_methods: ["squash", "merge"],
        merge_blockers: pr.ready_to_merge ? [] : ["Review required"],
        commits_count: 3,
        files_count: ghFiles.length,
        truncated: false,
        assignees: [pr.author],
        commits: [
          "Add retention policy validation",
          "Archive with audit trail",
          "Settings UI minimum",
        ].map((text, i) => ({
          commit: {
            oid: `4f2c9a${i}b7e1d`,
            messageHeadline: text,
            url: pr.url,
            author: { name: pr.author_name },
          },
        })),
        files: ghFiles.map((ghFile) => ({
          path: ghFile.path,
          additions: ghFile.additions,
          deletions: ghFile.deletions,
          changeType: ghFile.status.toUpperCase(),
        })),
        check_runs: [
          { name: "build", state: "SUCCESS", url: pr.url, duration: 84 },
          { name: "lint", state: "SUCCESS", url: pr.url, duration: 31 },
          pr.checks === "FAILURE"
            ? { name: "test", state: "FAILURE", url: pr.url, duration: 212 }
            : { name: "test", state: "SUCCESS", url: pr.url, duration: 212 },
          ...(pr.number === 207 || pr.checks === "PENDING"
            ? [
                { name: "buildkite/pr-tests", state: "PENDING", url: pr.url, duration: 0 },
                { name: "Deploy Lock", state: "PENDING", url: pr.url, duration: 0 },
                { name: "CMT Actions / on-commented", state: "SKIPPED", url: pr.url, duration: 0 },
                { name: "codecov/patch", state: "NEUTRAL", url: pr.url, duration: 0 },
              ]
            : []),
        ],
        reviews: [ghComment("dana-rivers", "", 17, "APPROVED")],
        timeline: [
          ghComment(
            "ci-bot[bot]",
            "Preview environment ready: https://pr-412.sample-tracker.acme-preview.dev",
            30,
          ),
        ],
        threads: ghThreads,
      };
    }
    case "github.pr_files":
      return { files: ghFiles, omitted: false };
    case "github.pr":
      return [...ghOpen, ...ghClosed].find((data) => data.url === value.url) ?? ghOpen[0];
    case "github.pr_action":
      return githubRpc("github.pr_detail", value);
  }
  return {};
}

// Real conversations for side-by-side checks with Slack: a node dump saved locally as
// fixtures/slack-real-*.json (git-ignored, never committed) and opened with ?slack=delta.
const realSlackFiles = import.meta.glob("./fixtures/slack-real-*.json", {
  import: "default",
}) as Record<string, () => Promise<any>>;
const realWorkFiles = import.meta.glob("./fixtures/work-real-*.json", {
  import: "default",
}) as Record<string, () => Promise<any>>;
const wantRealSlack = (() => {
  try {
    const uRLSearchParams = new URLSearchParams(location.search);
    const text = uRLSearchParams.get("real") ?? uRLSearchParams.get("slack");
    if (text) sessionStorage.setItem("sw.mock.slack", text);
    return sessionStorage.getItem("sw.mock.slack") ?? "";
  } catch {
    return "";
  }
})();
// Jira board/tickets and GitHub PRs as the node returned them (hub cache dump), same flag.
const realWorkLoader = wantRealSlack
  ? realWorkFiles[`./fixtures/work-real-${wantRealSlack}.json`]
  : undefined;
const realWork:
  | {
      jira: { board?: { params: { board: number }; result: any }; issues: Record<string, any> };
      github: {
        prs: { params: any; result: any }[];
        pr: Record<string, any>;
        detail: Record<string, any>;
        files: Record<string, any>;
      };
    }
  | undefined = realWorkLoader ? await realWorkLoader() : undefined;
if (realWork?.jira.board) acmeProject.jira_board = realWork.jira.board.params.board;
const realSlackLoader = wantRealSlack
  ? realSlackFiles[`./fixtures/slack-real-${wantRealSlack}.json`]
  : undefined;
const realSlack:
  | {
      channels: any[];
      history: Record<string, any[]>;
      threads: Record<string, any[]>;
      emoji: Record<string, string>;
      me?: { real_name?: string };
    }
  | undefined = realSlackLoader ? await realSlackLoader() : undefined;

function realSlackRpc(method: string, value: any): any {
  const realSlackItem = realSlack!;
  const all = () => Object.values(realSlackItem.history).flat();
  switch (method) {
    case "slack.channels":
      return { channels: realSlackItem.channels, next_cursor: "" };
    case "slack.history":
      return { messages: realSlackItem.history[value.channel] ?? [], next_cursor: "" };
    case "slack.thread":
      return {
        channel: value.channel,
        ts: value.ts,
        messages:
          realSlackItem.threads[value.ts] ??
          [all().find((valueItem) => valueItem.ts === value.ts)].filter(Boolean),
      };
    case "slack.emoji":
      return { emoji: realSlackItem.emoji ?? {} };
    case "slack.theme":
      return (realSlackItem as any).theme ?? {};
    case "slack.profile": {
      // What the dump knows about a person (the real node returns the full profile).
      const valueItem = all().find(
        (valueItem) => valueItem.user === value.id && valueItem.user_image,
      );
      return { id: value.id, real_name: valueItem?.user_name, image_48: valueItem?.user_image };
    }
    case "slack.unread":
      return { user_id: "", conversations: [], threads: { unread: false, mentions: 0 } };
    case "slack.mentions":
      return { messages: [], user_id: "" };
    case "slack.activity": {
      const me = realSlackItem.me?.real_name ?? "";
      const items = Object.entries(realSlackItem.history).flatMap(([channel, ms]) =>
        ms
          .filter((value) => me && value.text?.includes(`@${me}`))
          .map((value) => ({
            key: `${channel}:${value.ts}`,
            kind: "mention",
            at: value.ts,
            channel,
            message: value,
          })),
      );
      return {
        items: items.sort((first, second) => Number(second.at) - Number(first.at)).slice(0, 40),
      };
    }
    default:
      return slackRpc(method, value, true);
  }
}

function slackRpc(method: string, value: any, synthetic = false): any {
  if (realSlack && !synthetic) return realSlackRpc(method, value);
  switch (method) {
    case "slack.channels":
      return { channels: slackChannels, next_cursor: "" };
    case "slack.history":
      return { messages: [...(slackHistory[value.channel] ?? [])].reverse(), next_cursor: "" };
    case "slack.thread":
      return {
        channel: value.channel,
        ts: value.ts,
        messages: slackThreads[value.ts] ?? [
          Object.values(slackHistory)
            .flat()
            .find((valueItem) => valueItem.ts === value.ts) ?? smsg("U1", "(thread)", 0),
        ],
      };
    case "slack.read": {
      const [, ch, raw] = String(value.permalink).match(/archives\/([A-Z0-9]+)\/p(\d+)/) ?? [];
      const ts = raw ? `${raw.slice(0, -6)}.${raw.slice(-6)}` : "";
      const hit = (slackHistory[ch] ?? []).find((value) => value.ts === ts);
      if (!hit) {
        const slackMentionsItem = slackMentions[0];
        return {
          channel: slackMentionsItem.channel,
          ts: slackMentionsItem.message.ts,
          messages: [
            {
              ...slackMentionsItem.message,
              ts,
              user_name: "Alex Morgan",
              text:
                "@Gera @Sebastian @Christian the comments on #3220 are addressed: retry now " +
                "takes an injectable sleep and the test uses a fake clock. Ready for another look.",
            },
          ],
        };
      }
      return { channel: ch, ts, messages: slackThreads[ts] ?? [hit] };
    }
    case "slack.search": {
      const toLowerCaseItem = String(value.query ?? "").toLowerCase();
      const hits = Object.entries(slackHistory).flatMap(([ch, ms]) =>
        ms
          .filter((value) => value.text.toLowerCase().includes(toLowerCaseItem))
          .map((value) => ({
            message: value,
            channel: ch,
            channel_name: slackChannels.find((slackChannel) => slackChannel.id === ch)?.name ?? ch,
            permalink: `https://acme.slack.com/archives/${ch}/p${value.ts.replace(".", "")}`,
          })),
      );
      return { messages: hits, total: hits.length };
    }
    case "slack.mentions":
      return { messages: slackMentions.slice(0, value.count ?? 30), user_id: "U0ME" };
    case "slack.activity": {
      const lastOf = (ts: string) => slackThreads[ts][slackThreads[ts].length - 1];
      const ask = slackHistory.C9[1],
        barcode = slackHistory.C1[4];
      return {
        items: [
          {
            key: "t1",
            kind: "thread",
            unread: true,
            at: lastOf(ask.ts).ts,
            channel: "C9",
            thread_ts: ask.ts,
            message: lastOf(ask.ts),
            root: ask,
            replies: 1,
          },
          {
            key: "r1",
            kind: "reaction",
            unread: true,
            at: slackSec(8 * 60e3),
            channel: "C1",
            message: slackHistory.C1[7],
            reaction: { name: "eyes", user_name: "Dana Rivers" },
          },
          {
            key: "m1",
            kind: "mention",
            unread: true,
            at: slackHistory.C10[1].ts,
            channel: "C10",
            message: slackHistory.C10[1],
          },
          {
            key: "t2",
            kind: "thread",
            at: lastOf(barcode.ts).ts,
            channel: "C1",
            thread_ts: barcode.ts,
            message: lastOf(barcode.ts),
            root: barcode,
          },
          {
            key: "m2",
            kind: "mention",
            at: slackHistory.D1[2].ts,
            channel: "D1",
            message: slackHistory.D1[2],
          },
          {
            key: "r2",
            kind: "reaction",
            at: slackSec(46 * 60e3),
            channel: "C3",
            message: slackHistory.C3[1],
            reaction: { name: "white_check_mark", user_name: "Priya Shah" },
          },
          {
            key: "m3",
            kind: "mention",
            at: slackHistory.C1[5].ts,
            channel: "C1",
            message: slackHistory.C1[5],
          },
          ...slackMentions.slice(3).map((slackMention, i) => ({
            key: `old${i}`,
            kind: "mention",
            at: slackMention.message.ts,
            channel: slackMention.channel,
            message: slackMention.message,
          })),
        ],
        next_cursor: "",
      };
    }
    case "slack.presence": {
      // A few people are online, the rest are away.
      const ids: string[] = value.ids ?? [];
      return {
        presence: Object.fromEntries(
          ids.map((id) => [id, ["U0ME", "U1", "U3", "U4"].includes(id) ? "active" : "away"]),
        ),
      };
    }
    case "slack.user": {
      const stringValue = String(value.id_or_name ?? "");
      if (slackUsers[stringValue])
        return {
          id: stringValue,
          name: slackUsers[stringValue].split(" ")[0].toLowerCase(),
          real_name: slackUsers[stringValue],
        };
      return {
        users: Object.entries(slackUsers)
          .filter(([, value]) =>
            stringValue
              .toLowerCase()
              .split(/\s+/)
              .every((word) => value.toLowerCase().includes(word)),
          )
          .slice(0, value.top ? 5 : undefined)
          .map(([id, value]) => ({
            id,
            name: value.split(" ")[0].toLowerCase(),
            real_name: value,
          })),
      };
    }
    case "slack.open": {
      // The DM with someone, starting it when there's none yet.
      const name = slackUsers[value.user] ?? "Someone";
      const known = slackChannels.find(
        (slackChannel) => slackChannel.kind === "im" && slackChannel.name === name,
      );
      return { channel: known ?? { id: `D${value.user}`, name, kind: "im", user: value.user } };
    }
    case "slack.list": {
      if (value.channel !== "F09G544GZUY") throw new Error("list_not_found");
      const start = Number(value.cursor || 0),
        size = Math.min(value.limit || 100, 8);
      const next = start + size < prRows.length ? String(start + size) : "";
      return {
        title: "PR List",
        permalink: "https://acme.slack.com/lists/T0ACME/F09G544GZUY",
        columns: prColumnsMock,
        rows: prRows.slice(start, start + size),
        next_cursor: next,
      };
    }
    case "slack.react":
    case "slack.mark":
      return { ok: true };
    // Slack's default theme (Aubergine).
    case "slack.theme":
      return {
        sidebar_theme: "default",
        ia_theme: {
          primary: { palette: "aubergine" },
          highlight1: { palette: "ocean" },
          important: { palette: "rose" },
          useCustomHex: false,
        },
      };
    case "slack.profile": {
      const name = slackUsers[value.id] ?? "Someone";
      return {
        id: value.id,
        real_name: name,
        display_name: name.split(" ")[0],
        title: value.id === "U1" ? "Product Manager · Acme" : "Software Engineer",
        email: `${name.split(" ")[0].toLowerCase()}@acme.example`,
        presence: value.id === "U1" ? "active" : "away",
        status_emoji: value.id === "U1" ? ":palm_tree:" : "",
        status_text: value.id === "U1" ? "Out Friday" : "",
        tz: "America/Panama",
      };
    }
    case "slack.delete": {
      for (const list of Object.values(slackHistory)) {
        const i = list.findIndex((valueItem) => valueItem.ts === value.ts);
        if (i >= 0) list.splice(i, 1);
      }
      return { ok: true };
    }
    case "slack.permalink":
      return {
        permalink:
          `https://acme.slack.com/archives/${value.channel}/` +
          `p${String(value.ts).replace(".", "")}`,
      };
    case "slack.post": {
      // a ts of its own (slackSec(0) is fixed at load), like Slack gives every message
      const sent = smsg("U0ME", value.text, now - Date.now() - Math.random());
      // A thread reply stays in the thread unless it's also sent to the channel.
      if (!value.thread_ts || value.broadcast) (slackHistory[value.channel] ??= []).push(sent);
      if (value.thread_ts)
        (slackThreads[value.thread_ts] ??= [
          Object.values(slackHistory)
            .flat()
            .find((valueItem) => valueItem.ts === value.thread_ts),
        ].filter(Boolean) as any[]).push({ ...sent });
      return { ts: sent.ts, channel: value.channel };
    }
    case "slack.edit": {
      for (const valueItem of [
        ...Object.values(slackHistory).flat(),
        ...Object.values(slackThreads).flat(),
      ])
        if (valueItem.ts === value.ts)
          Object.assign(valueItem, { text: value.text, edited: true, blocks: undefined });
      return { ok: true };
    }
  }
  return {};
}

// ?tables=1: the long sample transcript (markdown tables to sort and filter).
if (new URLSearchParams(location.search).get("tables") === "1") history.s1 = transcript;

// ?products=1: a shopping answer with product cards (market_search results).
if (new URLSearchParams(location.search).get("products") === "1") {
  history.s1 = [
    transcript[0],
    userEv("Busca en MercadoLibre Colombia el mejor portátil con un presupuesto de 2M"),
    {
      type: "assistant",
      message: {
        role: "assistant",
        content: [
          {
            type: "text",
            text: 'Here are the best laptops on MercadoLibre Colombia under 2M, checked on each product page:\n\n```products\n[{"title": "Portatil Asus Vivobook X1504va Core 5 120u 16gb 512gb Fhd Azul", "price": "1.969.000", "currency": "COP", "url": "https://www.mercadolibre.com.co/portatil-asus-vivobook-x1504va-core-5-120u-16gb-512gb-fhd-azul/p/MCO69206764?pdp_filters=price%3A1500000-2000000", "image": "https://http2.mlstatic.com/D_Q_NP_2X_771384-MLA111238629117_052026-E.webp", "rating": "4.8", "reviews": "312", "seller": "Tienda oficial ASUS", "shipping": "Envío gratis · Full", "badge": "Best pick", "note": "newest processor in budget, official store", "name": "Asus Vivobook 15 X1504VA", "specs": ["Core 5 120U", "16 GB", "512 GB SSD", "15.6\\" FHD"]}, {"title": "Portátil Hp Core I5 120u 16gb Ram 512gb Ssd 15.6 Fhd Plata", "price": "1.819.900", "currency": "COP", "url": "https://www.mercadolibre.com.co/portatil-hp-core-i5-120u-16gb-ram-512gb-ssd-156-fhd-plata/p/MCO59113744?pdp_filters=price%3A1500000-2000000", "image": "https://http2.mlstatic.com/D_Q_NP_2X_806804-MLA99514876276_112025-E.webp", "rating": "4.7", "reviews": "95", "seller": "HP Store Colombia", "shipping": "Llega mañana", "badge": "Best value", "note": "same class of chip for 150k less", "name": "HP 15 (Core i5 120U)", "specs": ["Core i5 120U", "16 GB", "512 GB SSD", "15.6\\" FHD"]}, {"title": "Portatil Lenovo V14 G4 AMN AMD Ryzen 5 7520U 16gb 512gb Fhd 14 Color Gris", "price": "1.925.000", "currency": "COP", "url": "https://www.mercadolibre.com.co/portatil-lenovo-v14-g4-amn-amd-ryzen-5-7520u-16gb-512gb-fhd-14-color-gris/p/MCO45053079?pdp_filters=price%3A1500000-2000000", "image": "https://http2.mlstatic.com/D_Q_NP_2X_739333-MLA99991315495_112025-E.webp", "rating": "4.9", "reviews": "66", "seller": "Lenovo TECNOLOGIA MODERNA", "shipping": "Envío gratis", "name": "Lenovo V14 G4", "specs": ["Ryzen 5 7520U", "16 GB", "512 GB SSD", "14\\" FHD"]}]\n```\n\nThe **Asus Vivobook X1504VA** is the pick: the newest processor in budget and an official store. I left out 3 fake listings whose spec sheets contradict their titles.',
          },
        ],
      },
    },
  ];
}

// ?recipe=1: a recipe answer with a recipe card (```recipe block).
if (new URLSearchParams(location.search).get("recipe") === "1") {
  history.s1 = [
    transcript[0],
    userEv("Give me the best Chinese-style beef stir-fry recipe"),
    {
      type: "assistant",
      message: {
        role: "assistant",
        content: [
          {
            type: "text",
            text: 'Here\'s the pick: beef and broccoli with the restaurant velveting trick.\n\n```recipe\n{"title": "Velvet Beef & Broccoli", "subtitle": "Restaurant-tender beef, crisp vegetables and a glossy soy–oyster sauce.", "image": "https://upload.wikimedia.org/wikipedia/commons/thumb/5/58/Beef_and_broccoli_stir_fry.jpg/960px-Beef_and_broccoli_stir_fry.jpg", "serves": "4", "prep": "25 min", "cook": "10 min", "ingredients": [{"group": "Beef", "items": [{"qty": "500 g", "item": "punta de anca or sobrebarriga (sirloin / flank)"}, {"qty": "½ tsp", "item": "baking soda + 2 tbsp water"}, {"qty": "1 tbsp", "item": "soy sauce"}, {"qty": "1 tbsp", "item": "cornstarch (Maizena)"}, {"qty": "1 tsp", "item": "oil"}]}, {"group": "Sauce", "items": [{"qty": "3 tbsp", "item": "soy sauce"}, {"qty": "3 tbsp", "item": "oyster sauce"}, {"qty": "1 tbsp", "item": "brown sugar"}, {"qty": "1 tbsp", "item": "cornstarch"}, {"qty": "½ cup", "item": "water"}, {"qty": "1 tsp", "item": "sesame oil"}]}, {"group": "Vegetables", "items": [{"qty": "1 head", "item": "broccoli, in florets"}, {"qty": "1", "item": "onion, in big chunks"}, {"qty": "1", "item": "red pepper, in chunks"}, {"qty": "1", "item": "carrot, thin slices"}, {"qty": "3 cloves", "item": "garlic + 1 tbsp ginger, minced"}]}], "steps": [{"title": "Slice thin, against the grain.", "text": "20 min in the freezer first makes it easy. Toss with the baking soda and water; rest 15 min."}, {"title": "Coat the beef", "text": "with soy sauce, cornstarch and oil. Mix all the sauce ingredients in a bowl."}, {"title": "Blanch the broccoli", "text": "90 seconds in salted boiling water. Drain well."}, {"title": "Sear the beef", "text": "in a smoking-hot pan with oil, in 2 batches, about 1 min per side. Take it out."}, {"title": "Stir-fry", "text": "onion, carrot and pepper 2 min on high. Add garlic and ginger for 30 s."}, {"title": "Bring it together:", "text": "beef and broccoli back in, stir the sauce, pour it in and toss 1–2 min until thick and glossy."}, {"title": "Serve", "text": "right away over white rice."}], "tip": "Baking soda keeps the beef juicy and the cornstarch seals it. Don\'t add more soda (it tastes soapy) and don\'t crowd the pan, or the beef steams instead of searing.", "source": "Amor\'s TikToks + restaurant velveting (Vicky Pham)", "url": "https://vickypham.com/blog/restaurant-beef-broccoli/"}\n```\n\nTap **Share** to send it on WhatsApp.',
          },
        ],
      },
    },
  ];
}

// ?limit=1: claude-team hit its 5-hour limit and Codex covers the Acme chats.
if (new URLSearchParams(location.search).get("limit") === "1") {
  acmeProject.fallback_agent = "codex";
  const resetsAt = Math.floor(Date.now() / 1000) + 55 * 60 + 6;
  history["s-codex"] = [
    userEv("MP-1340 Store Hours mockup v2: day page, defaults page"),
    {
      type: "rate_limit_event",
      rate_limit_info: { status: "rejected", rateLimitType: "five_hour", resetsAt },
    },
    {
      type: "assistant",
      message: {
        content: [{ type: "text", text: "You've hit your 5-hour limit · resets 4:40pm (UTC)" }],
      },
    },
    {
      type: "result",
      is_error: true,
      result: "You've hit your 5-hour limit · resets 4:40pm (UTC)",
      total_cost_usd: 0.3994,
      duration_ms: 1100,
    },
    userEv("↪ Claude hit its usage limit (back 4:40 PM). Continuing on Codex.\n\nGo"),
    { type: "text", text: "Picking up the Store Hours mockup on Codex." },
  ];
  limitPause = {
    agent: "claude-team",
    retry_at: new Date(resetsAt * 1000).toISOString(),
    message: "claude-team used its 5-hour limit",
  };
}

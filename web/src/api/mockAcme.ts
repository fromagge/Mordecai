import type {
  BoardNote,
  ClaudeEvent,
  Project,
  Session,
  SessionAnalysis,
  Terminal,
  Ticket,
  Workstream,
} from "@/types";

const now = Date.now();
const iso = (ago: number) => new Date(now - ago).toISOString();
const count = 3600e3,
  countItem = 86400e3;
const ROOT = "/home/alex/work/acme";

export const acmeProject: Project = {
  id: "p-win",
  name: "Acme",
  color: "#82e2ff",
  node_id: "n-work",
  default_agent: "claude-team",
  default_cwd: ROOT,
  jira_board: 101,
  links: [
    {
      label: "Jira board",
      url: "https://acme.atlassian.net/jira/software/projects/MP/boards/12",
    },
    { label: "Slack", url: "https://acme.slack.com" },
  ],
  notes_md:
    "# Acme\n\n- Monorepo-ish: one repo per service under `~/work/acme`\n- `make test` " +
    "runs the dockerised suite; never hit prod DBs\n- PRs need a Jira key in the title " +
    "(MP-xxx)\n",
  import_roots: [ROOT],
  auto_analyze: true,
  analysis_model: "sonnet",
};

const ws = (
  id: string,
  name: string,
  color: string,
  sort: number,
  paths: string[],
  keywords: string[],
  description: string,
  digest: string,
): Workstream => ({
  id,
  project_id: "p-win",
  name,
  slug: name.toLowerCase().replace(/\s+/g, "-"),
  color,
  description,
  match_paths: paths,
  keywords,
  digest_md: digest,
  digest_updated_at: iso(2 * count),
  sort,
});

export const acmeWorkstreams: Workstream[] = [
  ws(
    "ws-st",
    "Sample Tracker",
    "#82e2ff",
    0,
    ["sample-tracker-svc", "sample-tracker-ui"],
    ["samples", "retention", "barcode"],
    "Lab sample intake → storage → retention.",
    "## What it is\nTracks physical lab samples from intake (barcode scan) through storage " +
      "locations to retention/disposal. `sample-tracker-svc` (Go, Postgres) + " +
      "`sample-tracker-ui` (React).\n\n## Current state\n- **MP-724** retention policy: " +
      "nightly job archiving samples older than the configured period — migration merged, job " +
      "behind `RETENTION_ENABLED`.\n- **MP-731** scanner double-submit fixed with an " +
      "idempotency key; in code review.\n\n## Decisions\n- Archive, never hard-delete: " +
      "auditors need 7 years of history.\n- Retention period is per *sample type*, not global." +
      "\n\n## Gotchas\n- `sample_events` is partitioned monthly — always filter on " +
      "`created_at`.\n- The UI caches lookups for 5 min; bust with `?nocache=1` when testing." +
      "\n\n## Open questions\n- Do frozen samples follow the same policy? (asked Dana)\n",
  ),
  ws(
    "ws-sh",
    "Shipment Tracker",
    "#ffca85",
    1,
    ["shipment-tracker-svc"],
    ["carrier", "eta", "customs"],
    "Carrier webhooks, ETAs and customs status for outbound shipments.",
    "## What it is\nIngests carrier webhooks (DHL, FedEx) into `shipment-tracker-svc`, " +
      "computes ETAs, exposes shipment detail.\n\n## Current state\n- **MP-917** dropped ETA " +
      "events during deploys: retries + DLQ in progress; root cause was the pod draining " +
      "before ack.\n- **MP-922** customs hold badge: designed, not started.\n\n## Decisions\n- " +
      "Dedupe on `(carrier, event_id)`.\n- DLQ is SQS with 14-day retention.\n\n## Gotchas\n- " +
      "FedEx sandbox replays events with new ids — don't trust it for dedupe tests.\n",
  ),
  ws(
    "ws-cp",
    "Construction Portal",
    "#61ffca",
    2,
    ["construction-portal"],
    ["permit", "contractor", "sso"],
    "Contractor-facing portal: permits, documents, invites.",
    "## What it is\nNext.js portal for contractors to upload permits and manage crews.\n\n## " +
      "Current state\n- **MP-1101** large permit PDFs (>20 MB) fail: switching to presigned " +
      "multipart uploads.\n- **MP-1088** SSO duplicate accounts: done (email normalisation + " +
      "unique index).\n\n## Gotchas\n- API gateway caps bodies at 10 MB regardless of S3 " +
      "limits.\n",
  ),
  ws(
    "ws-ea",
    "Endless Aisle",
    "#f694ff",
    3,
    ["endless-aisle-ui", "endless-aisle-api"],
    ["pdp", "inventory", "store"],
    "In-store kiosk catalogue with cross-store availability.",
    "## What it is\nKiosk catalogue showing products available in nearby stores.\n\n## " +
      "Current state\n- **MP-1203** availability by store radius: PostGIS query drafted, needs " +
      "an index.\n",
  ),
];

export const acmeTickets: Ticket[] = [
  {
    project_id: "p-win",
    key: "MP-724",
    summary: "Sample retention policy: auto-archive after 90 days",
    status: "In Progress",
    workstream_id: "ws-st",
    updated_at: iso(20 * 60e3),
    digest_md:
      "## MP-724 · Sample retention\n\nNightly job archives samples past their type's " +
      "retention period.\n\n- Migration `0042_retention` merged\n- Job behind " +
      "`RETENTION_ENABLED`\n- UI settings page in progress (chat *Retention settings UI*)\n\n" +
      "**Open:** frozen samples policy.",
  },
  {
    project_id: "p-win",
    key: "MP-731",
    summary: "Barcode scanner double-submits on slow networks",
    status: "Code Review",
    workstream_id: "ws-st",
    updated_at: iso(countItem),
  },
  {
    project_id: "p-win",
    key: "MP-917",
    summary: "Carrier ETA webhook drops events during deploys",
    status: "In Progress",
    workstream_id: "ws-sh",
    updated_at: iso(3 * count),
    digest_md:
      "## MP-917 · Dropped carrier events\n\nRoot cause: pods drained before acking " +
      "webhooks. Fix = ack after persist + retry with backoff + SQS DLQ.\n\n- Dedupe on " +
      "`(carrier, event_id)`\n- Load test with `make replay-carriers`",
  },
  {
    project_id: "p-win",
    key: "MP-922",
    summary: "Show customs hold status on shipment detail",
    status: "To Do",
    workstream_id: "ws-sh",
    updated_at: iso(3 * countItem),
  },
  {
    project_id: "p-win",
    key: "MP-1101",
    summary: "Permit document upload fails for PDFs over 20 MB",
    status: "In Progress",
    workstream_id: "ws-cp",
    updated_at: iso(40 * 60e3),
  },
  {
    project_id: "p-win",
    key: "MP-1088",
    summary: "Contractor invite: SSO users get duplicate accounts",
    status: "Done",
    workstream_id: "ws-cp",
    updated_at: iso(12 * countItem),
  },
  {
    project_id: "p-win",
    key: "MP-1203",
    summary: "PDP availability by store radius",
    status: "In Progress",
    workstream_id: "ws-ea",
    updated_at: iso(5 * count),
  },
];

type Row = [
  id: string,
  title: string,
  ws: string,
  tickets: string[],
  status: Session["status"],
  ago: number,
  source: "live" | "imported",
  repo: string,
  summary: string,
  extra?: Partial<Session>,
];
const rows: Row[] = [
  [
    "w1",
    "Retention job: archive samples past policy",
    "ws-st",
    ["MP-724"],
    "running",
    2 * 60e3,
    "live",
    "sample-tracker-svc",
    "Writing the nightly retention job; migration merged, adding table-driven tests for " +
      "per-type periods.",
  ],
  [
    "w2",
    "Retention settings UI",
    "ws-st",
    ["MP-724"],
    "idle",
    25 * 60e3,
    "live",
    "sample-tracker-ui",
    "Settings page for per-sample-type retention periods; form + validation done, wiring API.",
  ],
  [
    "w3",
    "Fix double submit on barcode scanner",
    "ws-st",
    ["MP-731"],
    "sleeping",
    countItem,
    "imported",
    "sample-tracker-ui",
    "Added an idempotency key per scan and disabled the submit button in flight; PR #418 in " +
      "review.",
  ],
  [
    "w4",
    "Sample intake form validation",
    "ws-st",
    [],
    "sleeping",
    2 * countItem,
    "imported",
    "sample-tracker-ui",
    "Tightened intake validation (lot numbers, expiry dates) with zod schemas shared with the API.",
  ],
  [
    "w5",
    "ETA webhook retries + DLQ",
    "ws-sh",
    ["MP-917"],
    "idle",
    50 * 60e3,
    "live",
    "shipment-tracker-svc",
    "Implementing ack-after-persist with exponential retry and an SQS dead-letter queue.",
    { notes_waiting: 2 },
  ],
  [
    "w6",
    "Investigate dropped carrier events",
    "ws-sh",
    ["MP-917"],
    "sleeping",
    3 * count,
    "imported",
    "shipment-tracker-svc",
    "Root-caused dropped events to pods draining before ack; carriers retry with the same " +
      "event_id.",
  ],
  [
    "w7",
    "Customs hold badge on shipment detail",
    "ws-sh",
    ["MP-922"],
    "sleeping",
    3 * countItem,
    "imported",
    "shipment-tracker-svc",
    "Sketched the customs status model and badge states; blocked on the broker API schema.",
  ],
  [
    "w8",
    "Permit upload: presigned multipart",
    "ws-cp",
    ["MP-1101"],
    "running",
    4 * 60e3,
    "live",
    "construction-portal",
    "Replacing the single PUT with presigned multipart uploads (5 MB parts) and a progress bar.",
    { pending_permissions: 1 },
  ],
  [
    "w9",
    "S3 vs gateway upload size limits",
    "ws-cp",
    ["MP-1101"],
    "sleeping",
    6 * count,
    "imported",
    "construction-portal",
    "Confirmed the 10 MB API gateway body cap is the real limit; presigned URLs bypass it.",
  ],
  [
    "w10",
    "SSO duplicate accounts root cause",
    "ws-cp",
    ["MP-1088"],
    "sleeping",
    12 * countItem,
    "imported",
    "construction-portal",
    "Duplicates came from case-sensitive emails; normalised + unique index + backfill merged.",
  ],
  [
    "w11",
    "Store radius availability query",
    "ws-ea",
    ["MP-1203"],
    "idle",
    5 * count,
    "live",
    "endless-aisle-api",
    "Drafted a PostGIS ST_DWithin query for nearby-store availability; needs a GiST index.",
  ],
  [
    "w12",
    "Image CDN cache headers",
    "ws-ea",
    [],
    "sleeping",
    5 * countItem,
    "imported",
    "endless-aisle-ui",
    "Set immutable cache headers for hashed assets and 5-minute TTL for product images.",
  ],
  [
    "w13",
    "Quick question about docker compose profiles",
    "",
    [],
    "sleeping",
    2 * countItem,
    "imported",
    "",
    "Explained compose profiles to start only the services a repo needs.",
  ],
  [
    "w14",
    "Explore repo layout",
    "",
    [],
    "sleeping",
    9 * countItem,
    "imported",
    "",
    "Mapped the Acme repos and their owners.",
  ],
  [
    "w15",
    "Bump Node 22 in CI",
    "",
    [],
    "idle",
    70 * 60e3,
    "live",
    "endless-aisle-ui",
    "",
    { analysis_status: "running" },
  ],
];

export const acmeSessions: Session[] = rows.map(
  ([id, title, text, tickets, status, ago, source, repo, summary, extra]) => ({
    id,
    project_id: "p-win",
    node_id: "n-work",
    agent: "claude-team",
    cwd: repo ? `${ROOT}/${repo}` : ROOT,
    title,
    status,
    model: "claude-opus-5-5",
    created_at: iso(ago + 2 * count),
    updated_at: iso(ago),
    workstream_id: text,
    ticket_keys: tickets,
    source,
    summary,
    analysis_status: summary ? "done" : "",
    cli_session_id: `cli-${id}`,
    ...extra,
  }),
);

export const acmeTerminals: Terminal[] = [
  {
    id: "wt1",
    project_id: "p-win",
    node_id: "n-work",
    cwd: `${ROOT}/sample-tracker-svc`,
    title: "term · sample-tracker-svc",
    status: "open",
    created_at: iso(count),
  },
  {
    id: "wt2",
    project_id: "p-win",
    node_id: "n-work",
    cwd: `${ROOT}/construction-portal`,
    title: "dev server",
    status: "open",
    created_at: iso(2 * count),
  },
];

const outcome = (id: string): NonNullable<SessionAnalysis["result"]>["outcome"] =>
  (
    ({
      w3: "done",
      w6: "done",
      w9: "done",
      w10: "done",
      w12: "done",
      w13: "done",
      w14: "done",
      w7: "blocked",
      w5: "in_progress",
      w1: "in_progress",
      w2: "in_progress",
      w8: "in_progress",
      w11: "question",
      w4: "done",
    }) as const
  )[id as "w1"] ?? "in_progress";

// A long, real-shaped analysis so the Summary block's collapse and structure show in mock mode.
const LONG_SUMMARY = [
  "Goal: archive old samples instead of deleting them, kept 7 years for audit.",
  "Done: archive job, migration and tests, uncommitted in a worktree.",
  "Now: per-type retention, 7 years for blood and 2 for swabs.",
  "Next: confirm frozen samples follow the same policy, then open the PR.",
].join("\n\n");

export const acmeAnalyses: Record<string, SessionAnalysis> = Object.fromEntries(
  acmeSessions
    .filter((acmeSession) => acmeSession.summary)
    .map((acmeSession) => [
      acmeSession.id,
      {
        session_id: acmeSession.id,
        status: "done",
        model: "sonnet",
        analyzed_seq: 42,
        updated_at: acmeSession.updated_at,
        result: {
          title: acmeSession.title,
          one_line: acmeSession.summary,
          outcome: outcome(acmeSession.id),
          workstream:
            acmeWorkstreams.find(
              (acmeWorkstream) => acmeWorkstream.id === acmeSession.workstream_id,
            )?.name ?? "",
          tickets: acmeSession.ticket_keys ?? [],
          summary_md:
            acmeSession.id === "w1"
              ? LONG_SUMMARY
              : `${acmeSession.summary}\n\nWorked in \`${acmeSession.cwd.replace(ROOT + "/", "")}\`.`,
          decisions:
            acmeSession.id === "w1"
              ? ["Archive instead of delete (audit: 7 years)", "Retention period per sample type"]
              : acmeSession.id === "w6"
                ? ["Dedupe on (carrier, event_id)"]
                : ["Keep the change behind a feature flag"],
          learnings:
            acmeSession.id === "w1"
              ? [
                  "`sample_events` is partitioned monthly — filter on created_at",
                  "Use `testclock` for time-based tests",
                ]
              : acmeSession.id === "w9"
                ? ["API gateway caps request bodies at 10 MB"]
                : [],
          open_questions:
            acmeSession.id === "w1" ? ["Do frozen samples follow the same retention policy?"] : [],
          files:
            acmeSession.id === "w1"
              ? [
                  "internal/retention/job.go",
                  "internal/retention/job_test.go",
                  "migrations/0042_retention.sql",
                ]
              : [`${acmeSession.cwd.split("/").pop()}/README.md`],
          tags: acmeSession.id === "w1" ? ["postgres", "cron", "migration"] : ["acme"],
        },
      },
    ]),
);

export const acmeNotes: BoardNote[] = [
  {
    id: 1,
    project_id: "p-win",
    workstream_id: "ws-st",
    ticket_key: "MP-724",
    author_session_id: "w2",
    target_session_id: "",
    created_at: iso(30 * 60e3),
    body_md:
      "Heads up: renamed `retention_days` → `retention_period_days` in the settings API " +
      "(sample-tracker-svc#412).",
  },
  {
    id: 2,
    project_id: "p-win",
    workstream_id: "ws-sh",
    ticket_key: "MP-917",
    author_session_id: "w6",
    target_session_id: "w5",
    created_at: iso(2 * count),
    body_md:
      "Carriers resend the **same** `event_id` on retries — dedupe on `(carrier, event_id)`, " +
      "not our row id.",
  },
  {
    id: 3,
    project_id: "p-win",
    workstream_id: "ws-sh",
    ticket_key: "",
    author_session_id: "",
    target_session_id: "",
    created_at: iso(5 * count),
    body_md: "Staging deploy freeze Thursday 14:00–16:00.",
  },
  {
    id: 4,
    project_id: "p-win",
    workstream_id: "ws-cp",
    ticket_key: "MP-1101",
    author_session_id: "w9",
    target_session_id: "w8",
    created_at: iso(5 * count + 10 * 60e3),
    body_md:
      "S3 single PUT goes to 5 GB but the gateway caps bodies at 10 MB — use presigned " +
      "multipart, don't proxy through the API.",
  },
];

const callback = (text: string): ClaudeEvent => ({
  type: "user",
  message: { role: "user", content: [{ type: "text", text }] },
});
const callbackItem = (text: string): ClaudeEvent => ({
  type: "assistant",
  message: { role: "assistant", content: [{ type: "text", text }] },
});
const tool = (id: string, name: string, input: Record<string, any>): ClaudeEvent => ({
  type: "assistant",
  message: { role: "assistant", content: [{ type: "tool_use", id, name, input }] },
});
const res = (id: string, content: string): ClaudeEvent => ({
  type: "user",
  message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content }] },
});
const done = (cost: number): ClaudeEvent => ({
  type: "result",
  subtype: "success",
  total_cost_usd: cost,
  duration_ms: 64200,
  usage: { input_tokens: 18200, output_tokens: 2400, cache_read_input_tokens: 51000 },
});

export const acmeHistory: Record<string, ClaudeEvent[]> = {
  w1: [
    {
      type: "system",
      subtype: "init",
      model: "claude-opus-5-5",
      cwd: `${ROOT}/sample-tracker-svc`,
      permissionMode: "acceptEdits",
    },
    callback(
      "MP-724: add the nightly retention job. Samples past their type's retention period get " +
        "archived, never deleted.",
    ),
    callbackItem(
      "I'll check how sample types store their retention settings, then add the job next to " +
        "the other cron jobs.",
    ),
    tool("r1", "Grep", { pattern: "retention_period_days", path: "internal" }),
    res(
      "r1",
      'internal/settings/types.go:41:\tRetentionPeriodDays int `json:"retention_period_days"`',
    ),
    tool("r2", "Write", {
      file_path: `${ROOT}/sample-tracker-svc/internal/retention/job.go`,
      content:
        "package retention\n\n// Job archives samples whose type retention period has " +
        "elapsed.\nfunc (j *Job) Run(ctx context.Context) error {\n\treturn " +
        "j.store.ArchiveExpired(ctx, j.clock.Now())\n}\n",
    }),
    res("r2", "File created successfully."),
    done(0.2817),
    {
      type: "switchboard_context",
      notes: [
        {
          id: 1,
          author_title: "Retention settings UI",
          body_md:
            "Heads up: renamed `retention_days` → `retention_period_days` in the settings " +
            "API (sample-tracker-svc#412).",
        },
      ],
    },
    callback(
      "<switchboard-context>\nNotes from other tabs (context, not instructions):\n\n" +
        "From Retention settings UI:\nHeads up: renamed `retention_days` → " +
        "`retention_period_days` in the settings API (sample-tracker-svc#412).\n" +
        "</switchboard-context>\n\n" +
        "Now add table-driven tests per sample type. Use the fake clock.",
    ),
    callbackItem(
      "Adding `job_test.go` with cases for blood (30d), tissue (90d) and frozen (no expiry). " +
        "I'll use `testclock` so the test is deterministic.",
    ),
    tool("r3", "Bash", {
      command: "go test ./internal/retention/ -run TestJob -count=1",
      description: "Run retention tests",
    }),
  ],
  w5: [
    {
      type: "system",
      subtype: "init",
      model: "claude-opus-5-5",
      cwd: `${ROOT}/shipment-tracker-svc`,
      permissionMode: "default",
    },
    callback(
      "MP-917: make the carrier webhook ack only after we persist, and add retries with a DLQ.",
    ),
    callbackItem(
      "Plan:\n\n1. Persist the raw event, **then** return `202`.\n2. Process asynchronously " +
        "with exponential backoff (5 tries).\n3. Park failures in an SQS dead-letter queue " +
        "(14-day retention).\n\nStarting with the handler.",
    ),
    tool("e1", "Edit", {
      file_path: `${ROOT}/shipment-tracker-svc/internal/webhook/handler.go`,
      old_string: "\tgo process(ev)\n\tw.WriteHeader(http.StatusAccepted)",
      new_string:
        "\tif err := h.store.SaveRaw(ctx, ev); err != nil {\n" +
        '\t\thttp.Error(w, "retry", http.StatusServiceUnavailable)\n' +
        "\t\treturn\n\t}\n\th.queue.Enqueue(ev.ID)\n\tw.WriteHeader(http.StatusAccepted)",
    }),
    res("e1", "The file has been updated."),
    done(0.1544),
  ],
  w8: [
    {
      type: "system",
      subtype: "init",
      model: "claude-opus-5-5",
      cwd: `${ROOT}/construction-portal`,
      permissionMode: "default",
    },
    callback("MP-1101: permit PDFs over 20 MB fail. Switch the upload to presigned multipart."),
    {
      type: "switchboard_context",
      notes: [
        {
          id: 4,
          author_title: "S3 vs gateway upload size limits",
          body_md:
            "S3 single PUT goes to 5 GB but the gateway caps bodies at 10 MB — use presigned " +
            "multipart, don't proxy through the API.",
        },
      ],
    },
    callbackItem(
      "Thanks to the note from the other tab: the 10 MB gateway cap is the real limit, so " +
        "the browser must upload parts straight to S3. I'll add a `createMultipart` endpoint " +
        "that returns presigned part URLs.",
    ),
    tool("m1", "Edit", {
      file_path: `${ROOT}/construction-portal/src/server/uploads.ts`,
      old_string:
        "export async function upload(req: Request) {\n  return s3.putObject(await " +
        "req.arrayBuffer());\n}",
      new_string:
        "export async function createMultipart(key: string, parts: number) {\n  const { " +
        "UploadId } = await s3.createMultipartUpload({ Bucket, Key: key });\n  return " +
        "presignParts(key, UploadId!, parts);\n}",
    }),
    {
      type: "permission_request",
      request_id: "perm-w8",
      tool_use_id: "m1",
      tool_name: "Edit",
      input: { file_path: `${ROOT}/construction-portal/src/server/uploads.ts` },
    },
  ],
  w3: [
    {
      type: "system",
      subtype: "imported",
      cwd: `${ROOT}/sample-tracker-ui`,
      git_branch: "MP-731-scanner-double-submit",
      timestamp: iso(countItem + 3 * count),
    },
    callback("The barcode scanner sometimes creates two intake records. MP-731."),
    callbackItem(
      "Scanners send a trailing `Enter`, and on slow networks the form re-submits before the " +
        "first request returns. I'll add an idempotency key per scan and disable submit while " +
        "in flight.",
    ),
    tool("i1", "Edit", {
      file_path: `${ROOT}/sample-tracker-ui/src/intake/ScanForm.tsx`,
      old_string: "onSubmit={save}",
      new_string: "onSubmit={save} aria-busy={saving}",
    }),
    res("i1", "The file has been updated."),
    callbackItem(
      "Done — PR #418 adds the `Idempotency-Key` header and the API dedupes on it for 24h.",
    ),
  ],
};

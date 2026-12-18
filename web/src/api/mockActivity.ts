import type { ActivityEntry, DeletedChat, Session } from "@/types";

// ?mock=1 stand-in for GET /api/activity, GET /api/deleted and POST /api/deleted/:id/restore.

const HOUR = 3600e3;
const DAY = 24 * HOUR;
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

const phone = "admin · Android · Chrome · 192.168.10.23";
const mac = "admin · Mac · Safari · 192.168.10.8";
let nextId = 1000;
const row = (
  ms: number,
  actor_kind: ActivityEntry["actor_kind"],
  actor: string,
  action: string,
  target_kind: string,
  target_title: string,
  extra: Partial<ActivityEntry> = {},
): ActivityEntry => ({
  id: nextId--,
  at: ago(ms),
  actor_kind,
  actor,
  actor_id: "",
  action,
  target_kind,
  target_id: "",
  target_title,
  detail: {},
  ...extra,
});

const entries: ActivityEntry[] = [
  row(9 * 60e3, "user", phone, "delete", "chat", "Old spike: caching layer", {
    target_id: "gone-1",
  }),
  row(31 * 60e3, "agent", "Fix flaky retry test", "todo_add", "todo", "Backfill orders table", {
    actor_id: "s1",
  }),
  row(52 * 60e3, "system", "tidy", "delete", "chat", "Empty chat", {
    detail: { why: "empty chat" },
  }),
  row(HOUR + 5 * 60e3, "user", mac, "rename", "chat", "Review PR 482", {
    target_id: "s2",
    detail: { from: "Untitled", to: "Review PR 482" },
  }),
  row(2 * HOUR, "agent", "Review PR 482", "remember", "memory", "Run lint before pushing", {
    actor_id: "s2",
  }),
  row(3 * HOUR, "user", phone, "approve", "chat", "Fix flaky retry test", { target_id: "s1" }),
  row(5 * HOUR, "user", phone, "archive", "chat", "Explain build setup", {
    target_id: "s3",
    detail: { bulk: "archive", count: 3 },
  }),
  row(7 * HOUR, "user", mac, "settings_change", "settings", "chats", { target_id: "chats" }),
  row(DAY, "system", "deploy", "hub_version", "hub", "v1.42.0", {
    detail: { from: "v1.41.3", to: "v1.42.0" },
  }),
  row(DAY + 2 * HOUR, "user", mac, "tool_save", "tool", "csv-diff"),
  row(2 * DAY, "agent", "Refactor feed loader", "handoff", "chat", "Refactor feed loader (cont.)", {
    actor_id: "s-run",
  }),
  row(3 * DAY, "user", mac, "routine_add", "routine", "Morning PR sweep"),
  row(4 * DAY, "user", phone, "stop", "chat", "Sleeping chat", { target_id: "s-sleep" }),
  row(6 * DAY, "user", mac, "create", "project", "Acme"),
];

const deleted: (DeletedChat & { session: Session })[] = [
  {
    session_id: "gone-1",
    project_id: "p1",
    project: "Acme",
    title: "Old spike: caching layer",
    deleted_at: ago(9 * 60e3),
    one_line: "Tried an LRU in front of the price lookup; dropped it, too little gain.",
    event_count: 84,
    deleted_by: phone,
    deleted_by_kind: "user",
    session: {
      id: "gone-1",
      project_id: "p1",
      node_id: "n-work",
      agent: "claude",
      cwd: "/home/me/acme",
      title: "Old spike: caching layer",
      status: "sleeping",
      created_at: ago(3 * DAY),
    } as Session,
  },
  {
    session_id: "gone-2",
    project_id: "p1",
    project: "Acme",
    title: "Debug staging login loop",
    deleted_at: ago(2 * DAY),
    one_line: "Cookie domain was wrong on staging; fixed in config.",
    event_count: 212,
    deleted_by: "tidy",
    deleted_by_kind: "system",
    session: {
      id: "gone-2",
      project_id: "p1",
      node_id: "n-work",
      agent: "claude",
      cwd: "/home/me/acme",
      title: "Debug staging login loop",
      status: "sleeping",
      created_at: ago(5 * DAY),
    } as Session,
  },
  {
    session_id: "gone-3",
    project_id: "p2",
    project: "Affiliates",
    title: "Compare Postgres pooling options",
    deleted_at: ago(5 * DAY + 4 * HOUR),
    one_line: "",
    event_count: 31,
    deleted_by: "",
    deleted_by_kind: "",
    session: {
      id: "gone-3",
      project_id: "p2",
      node_id: "n-aff",
      agent: "copilot",
      cwd: "/home/me/aff",
      title: "Compare Postgres pooling options",
      status: "sleeping",
      created_at: ago(8 * DAY),
    } as Session,
  },
];

/** mock.ts calls this when a chat is deleted so it shows up under Recently deleted. */
export function recordMockDelete(session: Session) {
  deleted.unshift({
    session_id: session.id,
    project_id: session.project_id,
    project: "",
    title: session.title,
    deleted_at: new Date().toISOString(),
    one_line: "",
    event_count: 0,
    deleted_by: phone,
    deleted_by_kind: "user",
    session,
  });
  entries.unshift(
    row(0, "user", phone, "delete", "chat", session.title, { target_id: session.id }),
  );
}

/** mock.ts calls this to take a chat out of the list; it puts the chat back into its state. */
export function takeMockDeleted(id: string): Session | undefined {
  const at = deleted.findIndex((item) => item.session_id === id);
  if (at < 0) return undefined;
  const [item] = deleted.splice(at, 1);
  entries.unshift(
    row(0, "user", phone, "restore", "chat", item.title, { target_id: item.session_id }),
  );
  return item.session;
}

export const mockActivityApi = {
  activity: async (filter: {
    before?: number;
    limit?: number;
    q?: string;
    kind?: string;
    action?: string;
  }) => {
    const text = (filter.q ?? "").trim().toLowerCase();
    const rows = entries.filter(
      (item) =>
        (!filter.before || item.id < filter.before) &&
        (!filter.kind || item.actor_kind === filter.kind) &&
        (!filter.action || item.action === filter.action) &&
        (!text || `${item.actor} ${item.action} ${item.target_title}`.toLowerCase().includes(text)),
    );
    const limit = filter.limit ?? 100;
    return { entries: rows.slice(0, limit), more: rows.length > limit };
  },
  deletedChats: async () => ({
    chats: deleted.map(({ session: _session, ...chat }) => chat),
    keep_days: 7,
  }),
};

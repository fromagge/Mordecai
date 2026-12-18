import type { Session, Terminal, Ticket, Workstream } from "@/types";

export type TreeMode = "live" | "recent" | "all";
export interface TreeOpts {
  filter?: string;
  mode?: TreeMode;
  showArchived?: boolean;
  now?: number;
  recentDays?: number;
  tickets?: Map<string, Ticket>;
  pinned?: (session: Session) => boolean;
}
export interface TicketBucket {
  key: string;
  ticket?: Ticket;
  sessions: Session[];
  live: number;
  at: number;
}
export interface WsBucket {
  id: string;
  ws?: Workstream;
  tickets: TicketBucket[];
  sessions: Session[];
  count: number;
  live: number;
}
/** A chat continued from another one, shown under the chat it continues. */
export interface ChildChat {
  session: Session;
  /** 2 for a child, 3 for a grandchild, and so on. */
  part: number;
  /** A task of a split plan rather than a continued chat. */
  task: boolean;
}
export interface ProjectTree {
  /** Continued chats by the visible chat they hang under; not listed in the buckets. */
  children: Map<string, ChildChat[]>;
  workstreams: WsBucket[];
  unsorted: WsBucket;
  terminals: Terminal[];
  flat: boolean;
  total: number;
}

export const isLive = (pick: Pick<Session, "status">) =>
  pick.status === "running" || pick.status === "idle" || pick.status === "tui";
export function sessionTime(pick: Pick<Session, "updated_at" | "created_at">): number {
  const parseItem = Date.parse(pick.updated_at || pick.created_at || "");
  return Number.isNaN(parseItem) ? 0 : parseItem;
}
/** Sidebar order: when the chat was created, never its last activity. */
export function createdTime(pick: Pick<Session, "created_at">): number {
  const parseItem = Date.parse(pick.created_at || "");
  return Number.isNaN(parseItem) ? 0 : parseItem;
}
export const primaryTicket = (pick: Pick<Session, "ticket_keys">) =>
  (Array.isArray(pick.ticket_keys) && pick.ticket_keys[0]) || "";

export function matchesFilter(
  session: Session,
  text: string,
  tickets?: Map<string, Ticket>,
): boolean {
  if (!text) return true;
  const keys = Array.isArray(session.ticket_keys) ? session.ticket_keys : [];
  const hay = [
    session.title,
    session.summary ?? "",
    ...keys,
    ...keys.map((key) => tickets?.get(key)?.summary ?? ""),
  ]
    .join("\n")
    .toLowerCase();
  return text
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((text) => hay.includes(text));
}

export function visibleByMode(
  session: Session,
  mode: TreeMode,
  now: number,
  days: number,
  pinned?: (session: Session) => boolean,
): boolean {
  if (
    mode === "all" ||
    pinned?.(session) ||
    isLive(session) ||
    (session.pending_permissions ?? 0) > 0
  )
    return true;
  if (mode === "live") return false;
  return now - sessionTime(session) <= days * 86400e3;
}

const byTimeDesc = (session: Session, sessionItem: Session) =>
  createdTime(sessionItem) - createdTime(session);

export function buildProjectTree(
  projectId: string,
  sessions: Session[],
  terminals: Terminal[],
  workstreams: Workstream[],
  treeOpts: TreeOpts = {},
): ProjectTree {
  const trimItem = (treeOpts.filter ?? "").trim();
  const mode = treeOpts.mode ?? "recent";
  const now = treeOpts.now ?? Date.now();
  const days = treeOpts.recentDays ?? 7;
  const wss = workstreams
    .filter((workstream) => workstream.project_id === projectId)
    .sort(
      (first, second) =>
        (first.sort ?? 0) - (second.sort ?? 0) || first.name.localeCompare(second.name),
    );
  const wsIds = new Set(wss.map((workstream) => workstream.id));
  const shown = sessions
    .filter(
      (session) => session.project_id === projectId && (treeOpts.showArchived || !session.archived),
    )
    .filter((session) =>
      trimItem
        ? matchesFilter(session, trimItem, treeOpts.tickets)
        : visibleByMode(session, mode, now, days, treeOpts.pinned),
    )
    .sort(byTimeDesc);
  // A split plan's task chats always show under their planning chat when it shows, even when
  // they are older than the Recent window (outside a text filter, which picks rows on its own).
  const shownIds = new Set(shown.map((session) => session.id));
  const tasksOfShown = trimItem
    ? []
    : sessions.filter(
        (session) =>
          session.spawn === "task" &&
          !shownIds.has(session.id) &&
          !!session.parent_id &&
          shownIds.has(session.parent_id) &&
          (treeOpts.showArchived || !session.archived),
      );
  const visible = [...shown, ...tasksOfShown].sort(byTimeDesc);

  // Chains of continued chats hang under their topmost visible ancestor. A chat whose
  // ancestors are all hidden stays a normal top-level row.
  const byId = new Map(
    sessions.filter((session) => session.project_id === projectId).map((chat) => [chat.id, chat]),
  );
  const visibleIds = new Set(visible.map((session) => session.id));
  const children = new Map<string, ChildChat[]>();
  const nested = new Set<string>();
  for (const session of visible) {
    let host: Session | undefined;
    let depth = 0;
    let cur = session;
    const seen = new Set([session.id]);
    while (cur.parent_id) {
      const parent = byId.get(cur.parent_id);
      if (!parent || seen.has(parent.id)) break;
      seen.add(parent.id);
      if (visibleIds.has(parent.id)) host = parent;
      cur = parent;
      depth++;
    }
    if (!host) continue;
    nested.add(session.id);
    const list = children.get(host.id) ?? [];
    list.push({ session, part: depth + 1, task: session.spawn === "task" });
    children.set(host.id, list);
  }
  for (const list of children.values())
    list.sort(
      (first, second) =>
        first.part - second.part ||
        Date.parse(first.session.created_at) - Date.parse(second.session.created_at) ||
        first.session.id.localeCompare(second.session.id),
    );

  const bucket = (id: string, ws?: Workstream): WsBucket => ({
    id,
    ws,
    tickets: [],
    sessions: [],
    count: 0,
    live: 0,
  });
  const buckets = new Map<string, WsBucket>(
    wss.map((workstream) => [workstream.id, bucket(workstream.id, workstream)]),
  );
  const unsorted = bucket("");
  for (const session of visible) {
    if (nested.has(session.id)) continue;
    const kids = children.get(session.id) ?? [];
    const wsBucket =
      (session.workstream_id && wsIds.has(session.workstream_id)
        ? buckets.get(session.workstream_id)
        : undefined) ?? unsorted;
    wsBucket.count += 1 + kids.length;
    const live = [session, ...kids.map((kid) => kid.session)].filter(isLive).length;
    wsBucket.live += live;
    const key = primaryTicket(session);
    if (!key) {
      wsBucket.sessions.push(session);
      continue;
    }
    let tb = wsBucket.tickets.find((ticket) => ticket.key === key);
    if (!tb) {
      tb = { key, ticket: treeOpts.tickets?.get(key), sessions: [], live: 0, at: 0 };
      wsBucket.tickets.push(tb);
    }
    tb.sessions.push(session);
    tb.live += live;
    tb.at = Math.max(tb.at, createdTime(session));
  }
  for (const wsBucket of [...buckets.values(), unsorted])
    wsBucket.tickets.sort(
      (first, second) => second.at - first.at || first.key.localeCompare(second.key),
    );

  const keepEmpty = !trimItem && mode === "all";
  const ws = wss
    .map((workstream) => buckets.get(workstream.id)!)
    .filter((wsBucket) => wsBucket.count > 0 || keepEmpty);
  const terms = terminals
    .filter(
      (terminal) =>
        terminal.project_id === projectId &&
        (!trimItem || terminal.title.toLowerCase().includes(trimItem.toLowerCase())) &&
        (mode !== "live" || terminal.status === "open"),
    )
    .sort(
      (first, second) =>
        Number(second.status === "open") - Number(first.status === "open") ||
        Date.parse(second.created_at) - Date.parse(first.created_at),
    );
  return {
    children,
    workstreams: ws,
    unsorted,
    terminals: terms,
    flat: wss.length === 0,
    total: visible.length,
  };
}

export function shortAgo(ms: number, now = Date.now()): string {
  if (!ms) return "";
  const maxItem = Math.max(0, (now - ms) / 1000);
  if (maxItem < 60) return "now";
  if (maxItem < 3600) return `${Math.floor(maxItem / 60)}m`;
  if (maxItem < 86400) return `${Math.floor(maxItem / 3600)}h`;
  if (maxItem < 7 * 86400) return `${Math.floor(maxItem / 86400)}d`;
  return new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

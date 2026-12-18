import type { SlackInboxItem } from "@/types";
import { clockTime } from "@/lib/format/time";

/** Away at least this long and coming back shows what Slack brought meanwhile. */
export const AWAY_MS = 20 * 60_000;
const SEEN = "sw.seen";

/** When Mordecai was last on screen and connected (kept every 30 s and on leaving). */
export function lastSeen(): number | undefined {
  try {
    return Number(localStorage.getItem(SEEN)) || undefined;
  } catch {
    return undefined;
  }
}
export function markSeen(at = Date.now()) {
  try {
    localStorage.setItem(SEEN, String(at));
  } catch {}
}

const NAMES: Record<SlackInboxItem["kind"], [string, string]> = {
  dm: ["DM", "DMs"],
  mention: ["mention", "mentions"],
  thread: ["thread reply", "thread replies"],
  keyword: ["keyword", "keywords"],
  message: ["message", "messages"],
};
const ORDER: SlackInboxItem["kind"][] = ["dm", "mention", "thread", "keyword", "message"];

export interface AwayGroup {
  nodeId: string;
  count: number;
  text: string;
}

/**
 * Unread notes that came in after `since`, newest first, and a line per machine: "2 DMs, 1 thread
 * reply".
 */
export function awaySummary(items: SlackInboxItem[], since: number) {
  const fresh = items
    .filter((i) => !i.read && Date.parse(i.created_at) > since)
    .sort((first, second) => Date.parse(second.created_at) - Date.parse(first.created_at));
  const byNode = new Map<string, Map<SlackInboxItem["kind"], number>>();
  for (const i of fresh) {
    const kinds = byNode.get(i.node_id) ?? new Map();
    kinds.set(i.kind, (kinds.get(i.kind) ?? 0) + 1);
    byNode.set(i.node_id, kinds);
  }
  const groups: AwayGroup[] = [...byNode]
    .map(([nodeId, kinds]) => ({
      nodeId,
      count: [...kinds.values()].reduce((total, count) => total + count, 0),
      text: ORDER.filter((kind) => kinds.has(kind))
        .map((kind) => `${kinds.get(kind)} ${NAMES[kind][kinds.get(kind) === 1 ? 0 : 1]}`)
        .join(", "),
    }))
    .sort((first, second) => second.count - first.count);
  return { fresh, groups };
}

/** When the away stretch began, with the day when it is not today: "2:53 PM", "yesterday 2:53 PM". */
export function sinceLabel(since: number, now = Date.now()): string {
  const date = new Date(since);
  const midnight = (at: Date) => new Date(at.getFullYear(), at.getMonth(), at.getDate()).getTime();
  const days = Math.round((midnight(new Date(now)) - midnight(date)) / 86_400_000);
  const time = clockTime(date);
  if (days <= 0) return time;
  if (days === 1) return `yesterday ${time}`;
  if (days < 7) return `${date.toLocaleDateString([], { weekday: "short" })} ${time}`;
  return `${date.toLocaleDateString([], { month: "short", day: "numeric" })}, ${time}`;
}

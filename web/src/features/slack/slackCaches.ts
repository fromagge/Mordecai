import { useEffect, useState } from "react";
import { api } from "@/api/client";
import { type SlackChannel, type SlackPerson, type SlackMessage } from "@/types/slackConversation";
import { SLACK_LINK } from "@/features/slack/slackContext";

// Kept while Mordecai is open so going back to Slack, a channel or a thread shows
// what was there instantly; each still refreshes in the background.
export const channelCache = new Map<string, SlackChannel[]>();
// DMs opened from a people search, kept in the sidebar until the node lists them itself.
export const openedDMs = new Map<string, SlackChannel[]>();
/** People whose name matches query, and whether the lookup is still running (or the node is still
 * reading the workspace's people and will have more shortly). */
export function usePeopleLookup(
  nodeId: string,
  query: string,
  minChars = 2,
  /** An empty query asks for the people the user tags most (the composer's bare "@"). */
  top = false,
) {
  const trimItem = query.trim();
  const enabled = trimItem ? trimItem.length >= minChars && !SLACK_LINK.test(trimItem) : top;
  const [found, setFound] = useState<{ key: string; people: SlackPerson[]; more: boolean }>({
    key: "",
    people: [],
    more: false,
  });
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!enabled) {
      setFound({ key: "", people: [], more: false });
      return;
    }
    let live = true;
    let again = 0;
    const timer = window.setTimeout(() => {
      api
        .rpc<{ users?: SlackPerson[]; partial?: boolean }>(
          nodeId,
          "slack.user",
          trimItem ? { id_or_name: trimItem } : { top: true },
        )
        .then(
          (data) => {
            if (!live) return;
            setFound({ key: trimItem, people: data.users ?? [], more: !!data.partial });
            if (data.partial) again = window.setTimeout(() => setRetry((n) => n + 1), 2000);
          },
          (error) => {
            if (!live) return;
            const more = error instanceof Error && /still loading/i.test(error.message);
            setFound({ key: trimItem, people: [], more });
            if (more) again = window.setTimeout(() => setRetry((n) => n + 1), 2000);
          },
        );
    }, 250);
    return () => {
      live = false;
      clearTimeout(timer);
      clearTimeout(again);
    };
  }, [nodeId, trimItem, enabled, retry]);
  // While the next lookup runs, the one it extends ("Sebastian" -> "Sebastian M") stays on screen.
  const extendsFound = found.key !== "" && trimItem.startsWith(found.key);
  const people = enabled && (found.key === trimItem || extendsFound) ? found.people : [];
  return { people, loading: enabled && (found.key !== trimItem || found.more) };
}
/** People in the workspace whose name matches query (minChars+ characters), looked up as you type. */
export function usePeople(nodeId: string, query: string, minChars = 2) {
  return usePeopleLookup(nodeId, query, minChars).people;
}
// "active" or "away" per `${nodeId}:${userId}`, shared by every dot on screen.
const presenceCache = new Map<string, string>();
/** Who is online among ids ("active" / "away"), refreshed every minute while mounted. */
export function usePresence(nodeId: string, ids: string[]) {
  const [, bump] = useState(0);
  const key = [...new Set(ids.filter(Boolean))].sort().slice(0, 50).join(",");
  useEffect(() => {
    if (!key) return;
    let live = true;
    const load = () =>
      api
        .rpc<{ presence?: Record<string, string> }>(nodeId, "slack.presence", {
          ids: key.split(","),
        })
        .then(
          (data) => {
            if (!live) return;
            for (const [id, state] of Object.entries(data.presence ?? {}))
              presenceCache.set(`${nodeId}:${id}`, state);
            bump((count) => count + 1);
          },
          () => {},
        );
    load();
    const timer = window.setInterval(load, 60_000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [nodeId, key]);
  const out: Record<string, string> = {};
  for (const id of key ? key.split(",") : []) {
    const state = presenceCache.get(`${nodeId}:${id}`);
    if (state) out[id] = state;
  }
  return out;
}
export const historyCache = boundedMap<string, SlackMessage[]>(40);
export const threadCache = boundedMap<string, SlackMessage[]>(60);
/** A Map that forgets its oldest entries past max (recently set ones stay). */
function boundedMap<K, V>(max: number): Map<K, V> {
  const lookup = new Map<K, V>();
  const set = lookup.set.bind(lookup);
  lookup.set = (nonNullable: K, nonNullableItem: V) => {
    lookup.delete(nonNullable);
    set(nonNullable, nonNullableItem);
    while (lookup.size > max) lookup.delete(lookup.keys().next().value as K);
    return lookup;
  };
  return lookup;
}
export const mergeMessages = (...pages: SlackMessage[][]) =>
  [...new Map(pages.flat().map((page) => [page.ts, page])).values()].sort(
    (first, second) => Number(first.ts) - Number(second.ts),
  );

import { useEffect, useSyncExternalStore } from "react";
import type { Block, SharedMedia } from "@/types/trace";

// Which view versions this tab has seen, so "Updated" shows only when a newer version arrives
// while the app is open (not on first load or reload).
const seen = new Map<string, number>();
const updatedAt = new Map<string, number>();
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((fn) => fn());

/** The newest share of each view id in a transcript. */
export function latestViews(blocks: Block[]): Map<string, SharedMedia> {
  const out = new Map<string, SharedMedia>();
  for (const block of blocks)
    if (block.kind === "media")
      for (const item of block.items)
        if (item.kind === "view" && item.view) out.set(item.view, item);
  return out;
}

/** Call from the chat: notes newer versions of its views as they arrive. */
export function useTrackViews(sessionId: string, blocks: Block[]) {
  useEffect(() => {
    let changed = false;
    for (const [view, item] of latestViews(blocks)) {
      const key = `${sessionId}/${view}`;
      const version = item.version ?? 1;
      const prev = seen.get(key);
      seen.set(key, version);
      if (prev !== undefined && version > prev) {
        updatedAt.set(key, Date.now());
        changed = true;
      }
    }
    if (changed) emit();
  }, [sessionId, blocks]);
}

/** When a newer version of this view last arrived live, if one did. */
export function useViewUpdatedAt(sessionId: string, view?: string): number | undefined {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => (view ? updatedAt.get(`${sessionId}/${view}`) : undefined),
  );
}

/** Forget the "updated" mark once the user has looked at the view. */
export function clearViewUpdated(sessionId: string, view: string) {
  if (updatedAt.delete(`${sessionId}/${view}`)) emit();
}

export type ChatView = { id: string; title: string; version: number };

/** Each view in a transcript, newest version, titled by its share caption. */
export function chatViews(blocks: Block[]): ChatView[] {
  const out = new Map<string, ChatView>();
  for (const block of blocks)
    if (block.kind === "media")
      for (const item of block.items)
        if (item.kind === "view" && item.view)
          out.set(item.view, {
            id: item.view,
            title: block.caption ?? item.name ?? item.view,
            version: item.version ?? 1,
          });
  return [...out.values()];
}

// The open chat's views, for the mobile title menu (it lives outside the chat).
let active: { sessionId: string; views: ChatView[] } | undefined;
const activeListeners = new Set<() => void>();

/** Call from the chat: publishes its views while it is shown. */
export function usePublishViews(sessionId: string, views: ChatView[]) {
  const sig = views.map((v) => `${v.id}:${v.version}:${v.title}`).join("|");
  useEffect(() => {
    active = views.length ? { sessionId, views } : undefined;
    activeListeners.forEach((fn) => fn());
    return () => {
      if (active?.sessionId !== sessionId) return;
      active = undefined;
      activeListeners.forEach((fn) => fn());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId, sig]);
}

export function useActiveViews() {
  return useSyncExternalStore(
    (fn) => {
      activeListeners.add(fn);
      return () => activeListeners.delete(fn);
    },
    () => active,
  );
}

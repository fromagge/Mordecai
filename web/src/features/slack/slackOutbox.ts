import { useContext, useEffect, useMemo, useSyncExternalStore } from "react";
import type { SlackMessage } from "@/types";
import { SlackCtx } from "@/features/slack/slackContext";

// Messages sent from the composer, shown in the conversation straight away (like Slack does)
// while slack.post is in flight. Each one drops out once a history/replies fetch brings back
// the real message (matched by the ts slack.post returns).
export interface Outgoing {
  id: string;
  channel: string;
  threadTs?: string;
  text: string;
  broadcast?: boolean;
  status: "sending" | "failed";
  error?: string;
  // Slack's ts once the post lands, so the pending copy hides when the real one shows up.
  ts?: string;
  // when it was queued, as a Slack ts, so it sorts and shows a time like a real message
  at: string;
}

let items: Outgoing[] = [];
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((listener) => listener());
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export const outbox = {
  add(item: Omit<Outgoing, "id" | "status" | "at">) {
    const id = `out-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const at = (Date.now() / 1000).toFixed(6);
    items = [...items, { ...item, id, at, status: "sending" }];
    emit();
    return id;
  },
  update(id: string, patch: Partial<Outgoing>) {
    items = items.map((item) => (item.id === id ? { ...item, ...patch } : item));
    emit();
  },
  remove(ids: string[]) {
    if (!ids.length) return;
    items = items.filter((item) => !ids.includes(item.id));
    emit();
  },
  get: (id: string) => items.find((item) => item.id === id),
};

// The pending messages for one conversation (threadTs undefined = the channel itself), as
// SlackMessages to append to `loaded`. One whose real message has arrived in `loaded` is dropped.
export function useOutbox(
  channel: string,
  threadTs: string | undefined,
  loaded: SlackMessage[] | null,
) {
  const { self, me } = useContext(SlackCtx);
  const all = useSyncExternalStore(subscribe, () => items);
  const { messages, landed } = useMemo(() => {
    const have = new Set((loaded ?? []).map((message) => message.ts));
    const mine = all.filter((item) => item.channel === channel && item.threadTs === threadTs);
    const landed = mine.filter((item) => item.ts && have.has(item.ts)).map((item) => item.id);
    const messages: SlackMessage[] = mine
      .filter((item) => !landed.includes(item.id))
      .map((item) => ({
        ts: item.at,
        user: self?.user,
        user_name: self?.name ?? me,
        user_image: self?.image,
        text: item.text,
        thread_ts: item.threadTs,
        pending: { id: item.id, status: item.status, error: item.error },
      }));
    return { messages, landed };
  }, [all, channel, threadTs, loaded, self?.user, self?.name, self?.image, me]);
  useEffect(() => outbox.remove(landed), [landed]);
  return messages;
}

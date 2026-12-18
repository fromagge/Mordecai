import { createContext, useContext, useEffect, useState } from "react";
import { api } from "@/api/client";
import { toast } from "@/components/ui/Dialogs";
import { type SlackMessage, type ProfileRef } from "@/types/slackConversation";
import { emojiChar } from "./emoji";

// Like Slack's default, the sidebar lists the 20 most recent DMs; unread ones and the open one
// always show.
export const RECENT_DMS = 20;
export const emoji = emojiChar;
export const SLACK_LINK = /^https?:\/\/[^/\s]+\.slack\.com\/archives\//;
export const SYSTEM = new Set([
  "channel_join",
  "channel_leave",
  "channel_topic",
  "channel_purpose",
  "channel_name",
  "channel_archive",
  "group_join",
  "group_leave",
  "group_topic",
  "group_purpose",
  "pinned_item",
  "bot_add",
  "bot_remove",
]);
// Shared by every message on the page: who "me" is (for @-mention highlighting) and
// links Mordecai can open itself instead of sending you to the Slack app.
export const SlackCtx = createContext<{
  me?: string;
  openLink?: (url: string) => boolean;
  summarise?: (key: string, url: string) => void;
  addTodo?: (channel: string, slackMessage: SlackMessage) => void;
  openProfile?: (who: ProfileRef) => void;
  // my Slack user, for drawing messages I've sent before Slack confirms them
  self?: { user?: string; name?: string; image?: string };
  // send a failed message (see slackOutbox) again
  resend?: (id: string) => void;
}>({});
/** Where the messages below live, so they can be reacted to. */
export const ReactCtx = createContext<{ nodeId: string; channel: string } | null>(null);
/** A message's reactions with mine toggled optimistically, like clicking them in Slack. */
export function useReactions(slackMessage: SlackMessage) {
  const where = useContext(ReactCtx);
  const [reactions, setReactions] = useState(slackMessage.reactions ?? []);
  useEffect(() => setReactions(slackMessage.reactions ?? []), [slackMessage.reactions]);
  const toggle = (name: string) => {
    if (!where) return;
    const before = reactions;
    const remove = !!before.find((data) => data.name === name)?.mine;
    setReactions(
      remove
        ? before.flatMap((data) =>
            data.name !== name
              ? [data]
              : data.count > 1
                ? [{ ...data, count: data.count - 1, mine: false }]
                : [],
          )
        : before.some((data) => data.name === name)
          ? before.map((data) =>
              data.name === name ? { ...data, count: data.count + 1, mine: true } : data,
            )
          : [...before, { name, count: 1, mine: true }],
    );
    api
      .rpc(where.nodeId, "slack.react", {
        channel: where.channel,
        ts: slackMessage.ts,
        name,
        remove,
      })
      .catch((value) => {
        setReactions(before);
        toast(String(value?.message ?? value), "error");
      });
  };
  return { reactions, toggle: where ? toggle : undefined };
}

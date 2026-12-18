import { type SlackFileData } from "@/features/slack/SlackFiles";
import { type SlackAttachmentData } from "@/features/slack/Rich";

export interface SlackChannel {
  id: string;
  name: string;
  kind: "channel" | "private" | "mpim" | "im";
  topic?: string;
  image?: string;
  members?: { id: string; name: string; image_48?: string }[];
  unread?: boolean;
  mentions?: number;
  latest?: string;
  starred?: boolean;
  last_read?: string;
  self?: boolean;
  user?: string;
}
/** Someone in the workspace directory (slack.user search). */
export interface SlackPerson {
  id: string;
  name: string;
  real_name?: string;
  image_48?: string;
}
export interface SlackMessage {
  ts: string;
  user?: string;
  user_name?: string;
  text: string;
  raw_text?: string;
  thread_ts?: string;
  reply_count?: number;
  subtype?: string;
  bot_name?: string;
  user_image?: string;
  edited?: boolean;
  latest_reply?: string;
  reply_users?: { id: string; name: string; image_48?: string }[];
  attachments?: SlackAttachmentData[];
  blocks?: unknown;
  reactions?: { name: string; count: number; mine?: boolean }[];
  root?: { text: string; user_name?: string };
  files?: SlackFileData[];
  // UI only: a message sent from the composer that Slack hasn't confirmed yet
  pending?: { id: string; status: "sending" | "failed"; error?: string };
}
export interface SlackSearchHit {
  message: SlackMessage;
  channel: string;
  channel_name: string;
  permalink: string;
}
export interface ActivityItem {
  key: string;
  kind: "mention" | "thread" | "reaction" | "dm";
  unread?: boolean;
  at: string;
  channel: string;
  thread_ts?: string;
  message?: SlackMessage;
  root?: SlackMessage;
  reaction?: { name: string; user_name: string; user_image?: string };
  replies?: number;
}
export interface SlackProfile {
  id: string;
  real_name?: string;
  display_name?: string;
  name?: string;
  title?: string;
  pronouns?: string;
  email?: string;
  phone?: string;
  image_48?: string;
  image_512?: string;
  status_text?: string;
  status_emoji?: string;
  presence?: "active" | "away";
  tz?: string;
  tz_label?: string;
  org?: string;
  external?: boolean;
}
export type ProfileRef = { id?: string; name: string; image?: string };
export interface HistoryPage {
  messages: SlackMessage[];
  next_cursor?: string;
  has_more?: boolean;
}

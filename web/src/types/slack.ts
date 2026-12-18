/** Slack unread totals for one node, polled by the hub (slack_watch.go). */
export interface SlackBadge {
  dms: number;
  mentions: number;
  unread: number;
  /** 1 while the node's Slack login has expired (hub slack_watch.go). */
  expired?: number;
}

/** A saved Slack notification (the hub keeps the newest 200 per machine). */
export interface SlackInboxItem {
  id: number;
  node_id: string;
  kind: SlackNote["kind"];
  channel: string;
  ts: string;
  note: SlackNote;
  read: boolean;
  created_at: string;
}

/**
 * A Slack notification. quiet: it came in during Slack's do not disturb, so it is listed without an
 * alert.
 */
export interface SlackNote {
  kind: "dm" | "mention" | "thread" | "keyword" | "message";
  quiet?: boolean;
  channel: string;
  channel_name?: string;
  channel_kind?: string;
  ts?: string;
  user_name?: string;
  user_image?: string;
  text?: string;
  thread_ts?: string;
  in_thread?: boolean;
}

/** One row of Settings → Activity: who did what, from GET /api/activity. */
export interface ActivityEntry {
  id: number;
  at: string;
  actor_kind: "user" | "agent" | "system";
  /** A person: "login · Android · Chrome · 192.168.10.2"; an agent: its chat title; the hub: a job name. */
  actor: string;
  /** For an agent, the chat it ran in. */
  actor_id: string;
  action: string;
  target_kind: string;
  target_id: string;
  target_title: string;
  detail: Record<string, unknown>;
}

/** A chat deleted in the last 7 days, from GET /api/deleted. */
export interface DeletedChat {
  session_id: string;
  project_id: string;
  project: string;
  title: string;
  deleted_at: string;
  one_line: string;
  event_count: number;
  deleted_by: string;
  deleted_by_kind: "" | "user" | "agent" | "system";
}

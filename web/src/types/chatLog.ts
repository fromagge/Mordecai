/** One step in a chat's role history (Settings → Chat log). */
export interface ChatLogRole {
  role_id: string;
  role_name: string;
  at: string;
  by: string;
}

/** What is kept after a chat is deleted or incinerated. Incinerated rows have no summary. */
export interface ChatLogEntry {
  session_id: string;
  project_id: string;
  title: string;
  created_at: string;
  ended_at: string;
  end_kind: "delete" | "incinerate";
  agent: string;
  model: string;
  role_history: ChatLogRole[];
  workstream_id: string;
  workstream_name: string;
  ticket_keys: string[];
  one_line: string;
  summary_md: string;
  outcome: string;
  tags: string[];
  files: string[];
  cost_usd: number;
  user_turns: number;
  first_message: string;
  routing: Record<string, unknown>;
}

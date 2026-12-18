import type { AgentInfo, AgentLimits } from "./agent";

export interface Link {
  label: string;
  url: string;
}

export interface Project {
  id: string;
  name: string;
  color: string;
  node_id: string;
  default_agent: string;
  default_cwd: string;
  default_model?: string;
  default_permission_mode?: string;
  links: Link[];
  notes_md: string;
  import_roots?: string[];
  auto_analyze?: boolean;
  auto_approve?: boolean;
  powers?: boolean;
  analysis_model?: string;
  workstream_naming?: "product" | "repo" | string;
  slack_lists?: { id: string; label: string }[];
  fallback_agent?: string;
  jira_board?: number;
  github_team?: string[];
  logo?: string;
}

// One agent profile on a project's node (GET /projects/{id}/agents).
export interface ProjectAgent {
  name: string;
  kind: AgentInfo["kind"] | "unknown";
  version?: string;
  bin?: string;
  default: boolean;
  fallback: boolean;
  running: number;
  idle: number;
  limits?: AgentLimits;
  limits_at?: number;
  pause?: { retry_at: string; message: string };
  hold?: { retry_at: string; message: string };
  // Copilot: the account's premium requests this month, as GitHub reports them.
  premium_month?: {
    used: number;
    allowance: number;
    unlimited?: boolean;
    overage_permitted?: boolean;
    resets_at: number;
  };
  usage: {
    chats: number;
    turns: number;
    active_minutes: number;
    cost: number;
    tokens: number;
    premium_requests: number;
    limit_hits: number;
    fallbacks: number;
    background_calls: number;
    background_cost: number;
    background_premium: number;
  };
}

export interface Workstream {
  aliases?: string[];
  id: string;
  project_id: string;
  name: string;
  slug: string;
  color: string;
  description: string;
  match_paths: string[];
  keywords: string[];
  digest_md?: string;
  digest_updated_at?: string | null;
  sort: number;
  session_count?: number;
  live_count?: number;
}

export interface Ticket {
  project_id: string;
  key: string;
  summary: string;
  status: string;
  workstream_id: string;
  digest_md?: string;
  digest_updated_at?: string | null;
  updated_at?: string;
  session_ids?: string[];
}

export interface Knowledge {
  workstreams: Workstream[];
  tickets: Ticket[];
  unsorted_count: number;
}

export interface BoardNote {
  id: number;
  project_id: string;
  workstream_id: string;
  ticket_key: string;
  author_session_id: string;
  target_session_id: string;
  body_md: string;
  created_at: string;
}

export interface NewBoardNote {
  body_md: string;
  workstream_id?: string;
  ticket_key?: string;
  target_session_id?: string;
  author_session_id?: string;
}

export interface Todo {
  id: number;
  project_id: string;
  session_id: string;
  workstream_id: string;
  ticket_key: string;
  title: string;
  body_md: string;
  status: "open" | "done";
  created_at: string;
  done_at: string;
}

export type TicketColumn = "backlog" | "ready" | "in_progress" | "done";
export type TicketType = "bug" | "feature" | "task" | "chore";
export type TicketPriority = "low" | "medium" | "high" | "urgent";

export interface WorkTicketInput {
  id: string;
  ticket_id: string;
  kind: "audio" | "image" | "text";
  blob_id: string;
  media_type: string;
  duration: number;
  transcript: string;
  transcript_status: "" | "pending" | "done" | "edited" | "unavailable" | "failed";
  transcript_error: string;
  text: string;
  created_at: string;
}

export interface WorkTicket {
  id: string;
  project_id: string;
  key: string;
  title: string;
  type: TicketType;
  priority: TicketPriority;
  labels: string[];
  column: TicketColumn;
  position: number;
  body_md: string;
  status: "processing" | "ready" | "failed";
  error: string;
  session_id: string;
  created_at: string;
  updated_at: string;
  audio_count: number;
  audio_seconds: number;
  image_count: number;
  inputs?: WorkTicketInput[];
}

export interface TicketPatch {
  title?: string;
  type?: TicketType;
  priority?: TicketPriority;
  labels?: string[];
  column?: TicketColumn;
  position?: number;
  body_md?: string;
}

export interface RoutineSchedule {
  kind: "manual" | "daily" | "weekdays" | "interval";
  /** HH:MM in tz, for daily and weekdays. */
  time?: string;
  hours?: number;
  tz?: string;
}

export interface Routine {
  id: number;
  project_id: string;
  title: string;
  instructions_md: string;
  learnings_md: string;
  schedule: RoutineSchedule;
  agent: string;
  enabled: boolean;
  runs: number;
  last_run_at: string;
  last_session_id: string;
  next_run_at: string;
  created_at: string;
}

export interface RoutineRun {
  session_id: string;
  trigger: string;
  started_at: string;
  title: string;
  status: string;
}

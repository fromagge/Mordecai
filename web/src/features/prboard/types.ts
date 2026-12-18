export type Health = "bad" | "blocked" | "waiting" | "running" | "good" | "done" | "neutral";
export type StepStatus = "passed" | "failed" | "running" | "pending" | "blocked" | "skipped";

export interface Step {
  key: string;
  label: string;
  status: StepStatus;
}
export interface Reviewer {
  login: string;
  state: string;
  at?: string;
}
export interface Check {
  status?: string;
  url?: string;
}
export interface BoardNode {
  id: string;
  kind: "pr" | "ticket" | "unknown" | string;
  repo?: string;
  repo_label?: string;
  number?: number;
  ticket?: string;
  title?: string;
  short_title?: string;
  url?: string;
  author?: string;
  is_mine?: boolean;
  state?: "open" | "merged" | "closed" | string;
  is_draft?: boolean;
  review?: {
    decision?: string;
    approvals?: number;
    changes_requested_by?: string[];
    reviewers?: Reviewer[];
    requested?: string[];
  };
  checks?: {
    overall?: string;
    build?: Check;
    unit_tests?: Check;
    pr_env_deploy?: Check;
    smoke_tests?: Check;
  };
  do_not_merge_commits?: { sha: string; message: string }[];
  last_comment?: { author: string; at: string; url?: string } | null;
  steps?: Step[];
  stage?: string;
  stage_label?: string;
  health?: Health;
  next_action?: string;
  depends_on?: string[];
  blocks?: string[];
  unmet_dependencies?: string[];
  layout?: { column?: number; group?: number; row?: number };
}
export interface BoardEdge {
  from: string;
  to: string;
  type: "stacked_on" | "routed_to" | "depends_on" | string;
  satisfied: boolean;
  evidence?: { source: string; text: string }[];
}
export interface BoardEvent {
  at: string;
  id: string;
  type: string;
  text?: string;
  from?: string;
  to?: string;
  url?: string;
}
export interface BoardSnapshot {
  schema_version?: number;
  generated_at: string;
  viewer?: string;
  org?: string;
  refresh_interval_seconds?: number;
  summary?: {
    my_open?: number;
    my_ready_to_merge?: number;
    my_waiting_on_dependency?: number;
    my_recently_merged?: number;
    by_stage?: Record<string, number>;
  };
  nodes: BoardNode[];
  edges?: BoardEdge[];
  groups?: { index: number; nodes: string[] }[];
  events?: BoardEvent[];
  errors?: unknown[];
  refreshing?: boolean;
  last_error?: string | null;
  last_attempt?: string | null;
}

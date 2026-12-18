export interface Job {
  created_at?: string;
  finished_at?: string;
  retry_at?: string;
  agent?: string;
  id: string;
  kind: "import" | "analyze" | "digest" | "memory" | "memory_import";
  project_id: string;
  status: "running" | "paused" | "done" | "error";
  done: number;
  total: number;
  message?: string;
  error?: string;
}

export interface MemoryRoot {
  agent: string;
  config_dir: string;
}

export type MemoryKind =
  "rule" | "preference" | "gotcha" | "procedure" | "environment" | "reference" | "fact" | "person";

export interface Memory {
  id: string;
  project_id: string;
  workstream_id: string;
  session_id: string;
  scope: "project" | "workstream" | "chat";
  kind: MemoryKind;
  title: string;
  body_md: string;
  source: "cli" | "generated" | "tool" | "user";
  source_session_ids: string[];
  source_path: string;
  pinned: boolean;
  enabled: boolean;
  confidence: number;
  created_at: string;
  updated_at: string;
  user_edited?: boolean;
  updated_upstream?: boolean;
  cli_name?: string;
  use_count?: number;
  last_used_at?: string;
  similar_ids?: string[];
  conflict_ids?: string[];
}

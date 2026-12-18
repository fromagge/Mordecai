import type { Terminal } from "./agent";
import type { AIHealth, GPUState } from "./app";
import type { Job } from "./memory";
import type { BoardNote, Routine, Todo, WorkTicket } from "./project";
import type { SlackBadge, SlackInboxItem } from "./slack";

export type RunStatus =
  | "running"
  | "idle"
  | "sleeping"
  | "exited"
  | "tui"
  /** A voice chat whose note is being transcribed, a Personal chat waiting for routing, or one
   * of them that failed before its first turn (see Session.pending). */
  | "transcribing"
  | "routing"
  | "failed";

/** A chat that has not started yet; the agent is not launched until the words and routing are in. */
export interface PendingChat {
  /** transcribe: waiting for the words; route: waiting for the router; start: launching. */
  kind: "transcribe" | "route" | "start";
  /** Why it failed (capitalized), with the Retry button. */
  error?: string;
  /** The uploaded voice note, kept for a retry. */
  audio_id?: string;
  audio_type?: string;
  peaks?: number[];
  duration?: number;
  /** What was typed with the note (the prompt so far). */
  typed?: string;
}

export interface Session {
  attention_seq?: number;
  read_seq?: number;
  role_id?: string;
  memory_off?: boolean;
  auto_approve?: boolean;
  prs?: { url: string; kind: "created" | "mentioned" }[];
  id: string;
  project_id: string;
  node_id: string;
  agent: string;
  cwd: string;
  title: string;
  model?: string;
  status: RunStatus;
  archived?: boolean;
  /** Kept aside to come back to: listed under Starred, apart from Active and Stale. */
  starred?: boolean;
  created_at: string;
  updated_at?: string;
  last_cost_usd?: number;
  pending_permissions?: number;
  cli_session_id?: string | null;
  workstream_id?: string;
  ticket_keys?: string[] | null;
  source?: "live" | "imported";
  summary?: string;
  analysis_status?: AnalysisStatus | "" | null;
  title_locked?: boolean;
  classification_locked?: boolean;
  notes_waiting?: number;
  background_tasks?: number;
  /** Latest context size of a Claude chat: input + cached input tokens of its last call. */
  context_tokens?: number;
  /** The chat this one was continued from ("Continue in a fresh chat"). */
  parent_id?: string;
  /** How this chat started from its parent: a handoff (one fresh chat) or a task of a split plan. */
  spawn?: "handoff" | "task";
  /** Task chats this one waits for before it starts (split plans). */
  depends_on?: string[];
  /** A task chat's progress in its split plan. */
  task_state?: "queued" | "working" | "done" | "blocked" | "continued";
  /** A planning chat's split: running until every task reported, then reported. */
  plan_state?: "running" | "reported";
  /** Compress: queued waits for the chat and its sub-chats to be idle; asked is writing the brief. */
  compress_state?: "queued" | "asked" | "done";
  /** The replacement chat once the brief is written. */
  compress_into?: string;
  /** Every token this chat has used so far (input, cached input and output). */
  tokens_total?: number;
  /** Set while the chat waits to start (transcribing, routing) or failed doing so. */
  pending?: PendingChat;
}

export type AnalysisStatus = "pending" | "running" | "paused" | "done" | "error";

export type Outcome = "done" | "in_progress" | "blocked" | "abandoned" | "question";

export interface AnalysisResult {
  title?: string;
  summary_md?: string;
  one_line?: string;
  workstream?: string;
  tickets?: string[];
  outcome?: Outcome;
  decisions?: string[];
  files?: string[];
  learnings?: string[];
  open_questions?: string[];
  tags?: string[];
}

export interface SessionAnalysis {
  retry_at?: string;
  session_id: string;
  status: AnalysisStatus;
  model?: string;
  analyzed_seq?: number;
  result?: AnalysisResult | null;
  error?: string;
  updated_at?: string;
}

export type BulkAction = "delete" | "incinerate" | "archive" | "unarchive" | "move" | "analyze";

export interface BulkResult {
  ok: number;
  failed: { id: string; error: string }[];
}

export interface NewSession {
  role_id?: string;
  memory_off?: boolean;
  project_id: string;
  agent?: string;
  cwd?: string;
  prompt: string;
  model?: string;
  permission_mode?: string;
  inject_notes?: boolean;
  images?: ImageAttachment[];
  files?: FileAttachment[];
  workstream_id?: string;
  ticket_keys?: string[];
  /** A voice note uploaded with api.upload: the chat is created at once and transcribed. */
  audio_id?: string;
  audio_type?: string;
  /** Bar heights (0 to 1) and length in seconds, to draw the note while it waits. */
  audio_peaks?: number[];
  audio_duration?: number;
}

export interface ImageAttachment {
  media_type: "image/png" | "image/jpeg" | "image/gif" | "image/webp";
  data_b64: string;
}

/** A file the browser uploaded first (id), or a small one sent inline (data_b64). */
export interface FileAttachment {
  name: string;
  media_type?: string;
  data_b64?: string;
  id?: string;
}

export interface StoredEvent {
  seq: number;
  event: ClaudeEvent;
}

export interface ClaudeEvent {
  type: string;
  subtype?: string;
  [text: string]: any;
}

export type ServerMsg =
  | { type: "memory.updated" | "roles.updated"; project_id: string }
  | { type: "session.event"; session_id: string; seq: number; event: ClaudeEvent }
  | {
      type: "session.exit";
      session_id: string;
      seq?: number;
      code: number;
      error?: string;
      reason?: string;
    }
  | { type: "session.history_truncated"; session_id: string; first_seq: number }
  | { type: "term.output"; term_id: string; seq: number; data_b64: string }
  | { type: "term.exit"; term_id: string; code: number }
  | { type: "session.updated"; session: Session }
  | { type: "terminal.updated"; terminal: Terminal }
  | { type: "node.status"; node_id: string; online: boolean; [text: string]: any }
  | { type: "slack.unread"; node_id: string; event: SlackBadge }
  /** The machine's Slack live connection came up or went down. */
  | { type: "slack.live"; node_id: string; event: { connected: boolean } }
  /** Slack said something changed in a conversation (no content: refresh to see it). */
  | {
      type: "slack.change";
      node_id: string;
      event: { kind: string; channel: string; ts: string; thread_ts: string };
    }
  | { type: "slack.notify"; node_id: string; event: SlackInboxItem }
  | { type: "slack.read"; event: { ids: number[] } }
  | { type: "session.deleted"; id: string; reason?: string; text?: string }
  | { type: "terminal.deleted"; id: string }
  | { type: "job.updated"; job: Job }
  | { type: "ai_health.updated"; ai_health: AIHealth[]; gpu?: GPUState }
  | { type: "board.note"; note: BoardNote }
  | { type: "todo.updated"; todo: Todo }
  | { type: "todo.deleted"; id: string }
  | { type: "work_ticket.updated"; work_ticket: WorkTicket }
  | { type: "work_ticket.deleted"; id: string }
  | { type: "routine.updated"; routine: Routine }
  | { type: "routine.deleted"; id: string };

export type ClientMsg =
  | { type: "sub" | "unsub"; stream: string; seq?: number; hist_limit?: number }
  | { type: "ping"; id: string }
  | { type: "visible"; ok: boolean }
  | {
      type: "session.input";
      session_id: string;
      text: string;
      images?: ImageAttachment[];
      files?: FileAttachment[];
    }
  | { type: "session.interrupt" | "session.stop"; session_id: string }
  | {
      type: "session.permission";
      session_id: string;
      request_id: string;
      behavior: "allow" | "deny";
      message?: string;
      always?: boolean;
      answers?: Record<string, string>;
    }
  | {
      type: "term.open";
      term_id: string;
      project_id: string;
      node_id: string;
      cwd: string;
      cols: number;
      rows: number;
      title?: string;
      cmd?: string | string[];
      agent?: string;
      resume_session_id?: string;
    }
  | { type: "term.input"; term_id: string; data_b64: string }
  | { type: "term.resize"; term_id: string; cols: number; rows: number }
  | { type: "term.close"; term_id: string };

export interface SearchHit {
  session_id: string;
  project_id: string;
  title: string;
  snippet: string;
  seq: number;
}

export interface Role {
  id: string;
  project_id: string;
  name: string;
  description: string;
  instructions_md: string;
  workstream_ids: string[];
  is_project_default: boolean;
  source: "generated" | "user";
  enabled: boolean;
  created_at: string;
  updated_at: string;
}

export interface YouMemory {
  id: string;
  kind: string;
  title: string;
  body_md: string;
  status: "active" | "suggested" | "dismissed";
  source: "user" | "tool" | "generated" | "promoted" | "setup";
  source_ids: string[];
  seen_in: string[];
  hash: string;
  enabled: boolean;
  created_at: string;
  updated_at: string;
}

export interface YouRepeat {
  key: string;
  title: string;
  body_md: string;
  kind: string;
  seen_in: string[];
  copies: number;
  member_ids: string[];
}

export interface YouState {
  memories: YouMemory[];
  suggestions: YouMemory[];
  repeats: YouRepeat[];
}

export interface RoleMove {
  text: string;
  to: "you" | "project";
}

export interface RoleProposal {
  id: string;
  project_id: string;
  role_id: string;
  name: string;
  description: string;
  current_md: string;
  instructions_md: string;
  workstream_ids: string[];
  moved: RoleMove[];
  created_at: string;
}

export interface InjectionScope {
  scope: "you" | "project" | "workstream" | "chat";
  name: string;
  included: number;
  omitted: number;
  omitted_ids: string[];
}

export interface InjectedPreview {
  scopes?: InjectionScope[];
  role_id: string;
  memory_ids: string[];
  bytes: number;
  text: string;
  system_append: string;
}

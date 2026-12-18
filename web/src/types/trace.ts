export interface ToolResult {
  text: string;
  isError: boolean;
}
export interface ToolDisplay {
  service: string;
  title: string;
  detail?: string;
  server?: string;
  muted?: boolean;
}
export interface ToolCall {
  kind: "tool";
  id: string;
  name: string;
  input: Record<string, any>;
  display?: ToolDisplay;
  startedAt?: number;
  endedAt?: number;
  result?: ToolResult;
  liveOutput?: string;
  children: Block[];
  permission?: PermissionBlock;
}
export interface PermissionBlock {
  kind: "permission";
  requestId: string;
  toolName: string;
  input: Record<string, any>;
  toolUseId?: string;
  response?: { behavior: string; message?: string; answers?: Record<string, string> };
}
export type Block =
  | { kind: "init"; model?: string; cwd?: string; permissionMode?: string }
  | { kind: "user"; text: string; images?: string[]; files?: AttachedFile[]; pending?: boolean }
  | { kind: "assistant"; text: string }
  | { kind: "thinking"; text: string; durationMs?: number }
  | ToolCall
  | PermissionBlock
  | {
      kind: "result";
      isError: boolean;
      /** The user pressed Stop; not a real failure. */
      stopped?: boolean;
      costUsd?: number;
      durationMs?: number;
      inputTokens?: number;
      outputTokens?: number;
      text?: string;
      premiumRequests?: number;
    }
  | { kind: "note"; icon: "agent" | "skill" | "stall"; text: string; detail?: string }
  | { kind: "plain"; text: string; level: "stderr" | "text" }
  | { kind: "context"; notes: ContextNote[]; injecting?: number }
  | { kind: "imported"; cwd?: string; branch?: string; timestamp?: string }
  | { kind: "injected"; roleId: string; memoryIds: string[]; bytes: number }
  | { kind: "media"; caption?: string; name?: string; items: SharedMedia[] }
  | { kind: "raw"; label: string; json: string };
/** A file the user attached; href downloads it (missing while pending). */
export interface AttachedFile {
  name: string;
  size?: number;
  mediaType?: string;
  href?: string;
}
// A screenshot, video or file the agent shared with share_media.
export interface SharedMedia {
  kind: "image" | "video" | "audio" | "file" | "model" | "view";
  src: string;
  /** A live view: its id, which version of it this event is, and whether it is the newest. */
  view?: string;
  version?: number;
  versions?: number;
  latest?: boolean;
  mediaType?: string;
  name?: string;
  size?: number;
}
export interface ContextNote {
  id?: number | string;
  author_title?: string;
  body_md: string;
}
export interface Header {
  model?: string;
  cwd?: string;
  permissionMode?: string;
}
export interface RateLimit {
  status: string;
  window?: string;
  resetsAt?: number;
}
// The node's watchdog saw no output from the agent for a while (see runner.go).
export interface Stall {
  seconds: number;
  waitingOn: string[];
  host?: string;
  killAfter?: number;
}
// The agent CLI's own login expired (see signin.go); cleared once the agent answers again.
export interface SignIn {
  agent: string;
  host?: string;
  login: string;
  detail?: string;
}
export interface Trace {
  blocks: Block[];
  header: Header;
  warning?: RateLimit;
  stall?: Stall;
  signIn?: SignIn;
  pendingPermissions: string[];
  // Oldest unanswered AskUserQuestion; shown in place of the composer.
  pendingQuestion?: PermissionBlock;
  seqs: Map<Block, number>;
  streaming?: string;
  streamingId?: string;
}
export interface PendingMsg {
  text: string;
  images?: string[];
  files?: AttachedFile[];
  // Notes from other tabs waiting when this was sent; they ride along with it.
  notes?: number;
}
export type Item =
  | { kind: "block"; key: string; block: Block }
  | { kind: "group"; key: string; tools: ToolCall[]; blocks: Block[] };

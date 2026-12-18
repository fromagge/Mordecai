export type ToolPlatform = "linux" | "macos";
export type ToolScope = "shared" | "project";

export interface ToolChatRef {
  chat_id: string;
  title: string;
  at: string;
  deleted?: boolean;
}

/** One row of GET /api/tools. */
export interface ToolSummary {
  /** Kebab-case, unique across the toolbox; the key in every /api/tools/:name URL. */
  name: string;
  summary: string;
  scope: ToolScope;
  /** Set when scope is "project", empty when shared. */
  project_id: string;
  platforms: ToolPlatform[];
  version: number;
  uses_30d: number;
  updated_at: string;
  /** The chat that wrote the latest version. */
  updated_by: { chat_id: string; title: string };
}

export interface ToolVersion {
  version: number;
  /** One line, like a commit subject. */
  note: string;
  /** Longer explanation shown when the version is opened. */
  detail: string;
  chat_id: string;
  chat_title: string;
  at: string;
}

export interface ToolFile {
  name: string;
  size: number;
}

/** GET /api/tools/:name. File contents come from GET /api/tools/:name/files/:file. */
export interface Tool extends ToolSummary {
  tool_md: string;
  /** The command that runs it, as agents are told to call it. */
  run: string;
  files: ToolFile[];
  versions: ToolVersion[];
  used_by: ToolChatRef[];
}

/** POST /api/tools. PATCH /api/tools/:name takes any of these (scope changes send scope + project_id). */
export interface ToolInput {
  name: string;
  summary: string;
  scope: ToolScope;
  project_id: string;
  platforms: ToolPlatform[];
  tool_md: string;
}

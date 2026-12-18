export interface AgentInfo {
  name: string;
  kind: "claude" | "copilot" | "codex";
  version?: string;
  bin?: string;
}

export interface LimitWindow {
  utilization?: number;
  resetsAt?: number;
}

export interface AgentLimits {
  status?: string;
  rateLimitType?: string;
  resetsAt?: number;
  overageStatus?: string;
  unifiedWindows?: Record<string, LimitWindow | undefined>;
}

type Hold = { retry_at: string; message: string };

/** One agent on one node, for the limits indicator (GET /limits). */
export interface LimitAgent {
  node_id: string;
  agent: string;
  kind: string;
  limits?: AgentLimits;
  limits_at?: number;
  pause?: Hold;
  hold?: Hold;
  projects: string[];
}

export interface LimitsOverview {
  reserve: number;
  agents: LimitAgent[];
}

export interface NodeSkill {
  name: string;
  description: string;
  /** The plugin it comes from, or "user". */
  source: string;
}

export interface NodeInfo {
  id: string;
  hostname: string;
  os: string;
  arch: string;
  version: string;
  update_waiting?: boolean;
  online: boolean;
  agents: AgentInfo[];
  features?: string[];
  /** Skills found under the node's Claude config dir. Older nodes report none. */
  skills?: NodeSkill[];
  /** The hub can start this node when it is off. */
  wakeable?: boolean;
}

export interface Terminal {
  id: string;
  project_id: string;
  node_id: string;
  cwd: string;
  title: string;
  status: "open" | "exited";
  created_at: string;
}

export interface FsEntry {
  name: string;
  is_dir: boolean;
  size?: number;
}

/** A node's live snapshot for the project Node tab (RPC system.stats). */
export interface NodeStats {
  at: string;
  hostname: string;
  os: string;
  arch: string;
  version: string;
  cpus: number;
  load?: number[];
  mem_total?: number;
  mem_available?: number;
  uptime_seconds?: number;
  node_memory: number;
  disk: { free: number; total: number; freed: number; low: boolean; at?: string };
  running_chats: number;
  open_terminals: number;
  agents: AgentInfo[];
  tools: { name: string; path?: string }[];
}

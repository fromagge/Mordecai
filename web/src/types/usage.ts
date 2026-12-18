import type { NodeInfo } from "./agent";
import type { GPUModelName } from "./app";

export interface MetricDay {
  day: string;
  project_id: string;
  agent: string;
  chats: number;
  turns: number;
  active_minutes: number;
  cost: number;
  tokens: number;
  limits: number;
  prs: number;
  fallbacks: number;
}

// What background LLM work (digest, analysis, memory) spent in a project on a day.
export interface MetricBackground {
  day: string;
  project_id: string;
  kind: string;
  calls: number;
  cost: number;
  premium_requests: number;
}

/** One model's GPU time on one day: loaded seconds, and the part of it spent running jobs. */
export interface MetricGPUDay {
  day: string;
  model: GPUModelName;
  loaded_sec: number;
  busy_sec: number;
  /** Cloud cost avoided that day minus the electricity used. */
  saved_usd: number;
}

/** One model's GPU use over the selected range. */
export interface MetricGPUModel {
  model: GPUModelName;
  loads: number;
  jobs: number;
  jobs_by_kind: Partial<Record<"transcribe" | "route" | "background", number>>;
  busy_sec: number;
  loaded_sec: number;
  avg_load_ms: number;
  avg_wait_ms: number;
  /** Typical VRAM the model takes, in bytes; 0 when it could not be read. */
  vram_bytes: number;
  /** Share of all models' loaded time, 0-100. */
  share_pct: number;
  /** The cloud units its jobs would have billed: audio minutes (Whisper) or tokens (routers). */
  audio_minutes: number;
  in_tokens: number;
  out_tokens: number;
  /** What the cloud API would have charged, the extra electricity, and the difference. */
  cloud_usd: number;
  power_usd: number;
  saved_usd: number;
  kwh: number;
}

/** The prices the hub used, from [gpu.prices]. */
export interface GPUPrices {
  whisper_per_minute_usd: number;
  route_input_per_mtok_usd: number;
  route_output_per_mtok_usd: number;
  kwh_usd: number;
}

export interface MetricGPU {
  daily: MetricGPUDay[];
  models: MetricGPUModel[];
  totals: { cloud_usd: number; power_usd: number; saved_usd: number; kwh: number };
  prices: GPUPrices;
}

export interface OverviewMetrics {
  /** The hub's today (YYYY-MM-DD) in the user's zone; days in `daily` follow it. */
  today?: string;
  daily: MetricDay[];
  background?: MetricBackground[];
  groups: { project_id: string; kind: string; name: string; chats: number }[];
  agents: { project_id: string; agent: string; kind: string; running: number; idle: number }[];
  nodes: NodeInfo[];
  job_errors_24h: number;
  cache_hit_rate: number | null;
  gpu?: MetricGPU;
}

export type UsageKind = "view" | "action" | "key" | "call" | "error";

/**
 * One step of the usage trail (lib/usage.ts): a view's visit and its time on screen, a control
 * used, a shortcut or a node call.
 */
export interface UsageEvent {
  at: number;
  device: "phone" | "tablet" | "desktop";
  kind: UsageKind;
  view: string;
  name: string;
  ms: number;
}

export interface UsageRow {
  kind: UsageKind;
  view: string;
  name: string;
  count: number;
  ms: number;
  last: number;
}

export interface UsageSummary {
  since: string;
  rows: UsageRow[];
  days: { day: string; views: number; actions: number; ms: number }[];
  devices: Record<string, number>;
}

import type { NodeInfo, Terminal } from "./agent";
import type { Project, Routine, Todo, WorkTicket, Workstream } from "./project";
import type { Session } from "./session";

/** Health of a local AI service, from the hub's passive monitor. */
export interface AIHealth {
  service: "jeff" | "whisper";
  status: "ok" | "slow" | "down" | "off";
  median_ms: number;
  error?: string;
  /** When the current status began (not set while ok). */
  since?: string;
  /** When the last call finished. */
  last_at?: string;
  /** The model on the GPU; absent when the GPU queue is not in use. */
  state?: "off" | "loading" | "busy" | "idle" | "queued";
  /** How many of this service's jobs wait for the GPU. */
  queued?: number;
}

/** A running or queued GPU job. */
export interface GPUJob {
  kind: "transcribe" | "route" | "background";
  model: "whisper" | "jeff" | "qwen";
  /** 0 voice, 1 work routing, 2 personal routing, 3 background. */
  priority: number;
  session_id?: string;
  /** 1-based place in the queue; 0 for the running job. */
  position: number;
  queued_at: string;
}

/** The card's live memory and load, read from the hub's sysfs; absent when it has no GPU. */
export interface GPUMemory {
  vram_used: number;
  vram_total: number;
  busy_percent: number;
  /** Each model's last known VRAM use in bytes. */
  model_vram?: Partial<Record<GPUModelName, number>>;
}

export type GPUModelName = "whisper" | "jeff" | "qwen";

/** The hub's GPU scheduler: one model loaded at a time. */
export interface GPUState {
  enabled: boolean;
  loaded: "" | "whisper" | "jeff" | "qwen";
  state: "off" | "loading" | "busy" | "idle";
  running?: GPUJob;
  queue: GPUJob[];
  /** Last load error per model. */
  errors?: Record<string, string>;
  memory?: GPUMemory;
}

export interface AppState {
  projects: Project[];
  nodes: NodeInfo[];
  sessions: Session[];
  terminals: Terminal[];
  workstreams: Workstream[];
  todos: Todo[];
  work_tickets: WorkTicket[];
  routines: Routine[];
  /** Voice notes are on and set up; the composer hides the mic when false. */
  transcribe_enabled?: boolean;
  ai_health?: AIHealth[];
  gpu?: GPUState;
}

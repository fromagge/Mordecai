import type { AIHealth } from "./app";
export interface TranscribeSettings {
  enabled: boolean;
  mode: "url" | "cmd";
  url: string;
  model: string;
  timeout: string;
  cmd: string[];
}

export interface JeffSettings {
  enabled: boolean;
  url: string;
  timeout: string;
  pick_workstream: boolean;
  pick_role: boolean;
  pick_skill: boolean;
}

export interface ChatsSettings {
  early_titles: boolean;
  title_model: string;
  chat_log: boolean;
  /** 0 keeps log rows forever. */
  chat_log_days: number;
  generalist: boolean;
  qwen_routing: boolean;
}

export interface SkillsSettings {
  disabled: string[];
}

export interface HubSettings {
  transcribe: TranscribeSettings;
  jeff: JeffSettings;
  chats: ChatsSettings;
  skills: SkillsSettings;
}

export type SettingsSection = keyof HubSettings;

export interface SettingsStatus {
  jeff: {
    url: string;
    reachable: boolean;
    ms: number;
    error?: string;
    /** Picks of the workstream that the later analysis agreed with. */
    accuracy: { agree: number; total: number };
  };
  transcribe: { configured: boolean };
  ai_health?: AIHealth[];
}

export interface SettingsPayload {
  settings: HubSettings;
  /** What hub.toml gives when nothing is saved. */
  defaults: HubSettings;
  status: SettingsStatus;
  /** Skills Jeff can route to. */
  route_skills: string[];
  /** How often each skill was loaded in chats, keyed by skill name (plugin prefix dropped). */
  skill_usage?: Record<string, { count: number; last: string }>;
}

/** One chat that used a skill. Deleted chats keep their row but can't be opened. */
export interface SkillUseChat {
  chat_id: string;
  title: string;
  project_id: string;
  count: number;
  first_at: string;
  last_at: string;
  deleted: boolean;
}

export interface TranscribeTestResult {
  ok: boolean;
  ms: number;
  error?: string;
}

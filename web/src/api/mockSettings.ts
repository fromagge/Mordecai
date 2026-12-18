import type {
  AIHealth,
  GPUState,
  HubSettings,
  NodeSkill,
  SettingsPayload,
  SettingsSection,
  SkillUseChat,
  TranscribeSettings,
  TranscribeTestResult,
} from "@/types";

// ?mock=1 stand-in for the hub's settings store (internal/hub/settings.go).

const DEFAULTS: HubSettings = {
  transcribe: {
    enabled: true,
    mode: "url",
    url: "http://192.168.10.30:8080/inference",
    model: "",
    timeout: "120s",
    cmd: [],
  },
  jeff: {
    enabled: true,
    url: "http://127.0.0.1:8095",
    timeout: "500ms",
    pick_workstream: true,
    pick_role: true,
    pick_skill: true,
  },
  chats: {
    early_titles: true,
    title_model: "claude-haiku-5-5",
    chat_log: true,
    chat_log_days: 0,
    generalist: true,
    qwen_routing: true,
  },
  skills: { disabled: [] },
};

const ROUTE_SKILLS = [
  "brainstorming",
  "systematic-debugging",
  "test-driven-development",
  "impeccable",
  "frontend-design",
  "dataviz",
  "claude-api",
  "caveman",
];

const saved: HubSettings = structuredClone(DEFAULTS);

const sk = (name: string, source: string, description: string): NodeSkill => ({
  name,
  source,
  description,
});

/** Skills each mock node reports, keyed by node id. */
export const MOCK_NODE_SKILLS: Record<string, NodeSkill[]> = {
  "n-work": [
    sk("brainstorming", "repo", "Shape a new feature or idea before building"),
    sk("systematic-debugging", "repo", "Find the root cause of a bug or failure"),
    sk("test-driven-development", "repo", "Write tests first for a feature or bugfix"),
    sk("impeccable", "repo", "Design, critique or polish a UI"),
    sk("frontend-design", "repo", "Visual and typography direction for new UI"),
    sk("dataviz", "repo", "Charts, graphs, dashboards"),
    sk("claude-api", "repo", "Build with the Claude API, model choice"),
    sk("gsap", "unmanaged", "Rich web animation with GSAP"),
  ],
  "n-off": [
    sk("brainstorming", "repo", "Shape a new feature or idea before building"),
    sk("systematic-debugging", "repo", "Find the root cause of a bug or failure"),
    sk("test-driven-development", "repo", "Write tests first for a feature or bugfix"),
    sk("dataviz", "repo", "Charts, graphs, dashboards"),
    sk("claude-api", "repo", "Build with the Claude API, model choice"),
    sk("caveman", "unmanaged", "Very terse replies on request"),
  ],
};

export const mockTranscribeEnabled = () => saved.transcribe.enabled;

/** Jeff slow and Whisper fine, so the status bar shows its warning in mock mode. */
/** Jeff and Whisper as the GPU queue reports them: the loaded one shows the queue's state. */
export const mockAIHealth = (): AIHealth[] => [
  {
    service: "jeff",
    status: "ok",
    median_ms: 230,
    last_at: new Date(Date.now() - 2 * 60_000).toISOString(),
    state: gpu.loaded === "jeff" ? gpu.state : "off",
    queued: gpu.queue.filter((j) => j.model === "jeff").length,
  },
  {
    service: "whisper",
    status: "ok",
    median_ms: 310,
    last_at: new Date(Date.now() - 4 * 60_000).toISOString(),
    state: gpu.loaded === "whisper" ? gpu.state : "off",
    queued: gpu.queue.filter((j) => j.model === "whisper").length,
  },
];

const GB = 2 ** 30;
/** A 4 GB card with Whisper loaded; Jeff and Qwen's last known sizes. */
export const MOCK_GPU_MEMORY: GPUState["memory"] = {
  vram_used: 1.9 * GB,
  vram_total: 4 * GB,
  busy_percent: 34,
  model_vram: { whisper: 1.6 * GB, jeff: 2.7 * GB, qwen: 2.3 * GB },
};
const IDLE_GPU: GPUState = {
  enabled: true,
  loaded: "whisper",
  state: "idle",
  queue: [],
  memory: MOCK_GPU_MEMORY,
};
let gpu: GPUState = IDLE_GPU;

/** Jeff loaded and idle, nothing queued, unless the mock chats set a queue (setMockGPU). */
export const mockGPU = (): GPUState => structuredClone(gpu);
export const setMockGPU = (next: GPUState | null) => {
  gpu = next ?? IDLE_GPU;
};

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function payload(): SettingsPayload {
  return structuredClone({
    settings: saved,
    defaults: DEFAULTS,
    status: {
      jeff: {
        url: saved.jeff.url,
        reachable: true,
        ms: 38,
        accuracy: { agree: 41, total: 47 },
      },
      transcribe: { configured: saved.transcribe.enabled },
      ai_health: mockAIHealth(),
    },
    route_skills: ROUTE_SKILLS,
    skill_usage: {
      "systematic-debugging": { count: 23, last: ago(2 * 3600e3) },
      brainstorming: { count: 14, last: ago(26 * 3600e3) },
      impeccable: { count: 9, last: ago(40 * 60e3) },
      "test-driven-development": { count: 6, last: ago(3 * 86400e3) },
      gsap: { count: 1, last: ago(9 * 86400e3) },
    },
  });
}

const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

export const mockSettingsApi = {
  settings: async (): Promise<SettingsPayload> => payload(),
  saveSettings: async <S extends SettingsSection>(
    section: S,
    value: HubSettings[S],
  ): Promise<SettingsPayload> => {
    if (section === "chats") {
      const chats = value as HubSettings["chats"];
      if (!/^claude-.+-\d/.test(chats.title_model))
        throw new Error("title_model: use a full model id such as claude-haiku-5-5, not an alias");
    }
    saved[section] = structuredClone(value);
    return payload();
  },
  skillUses: async (name: string): Promise<SkillUseChat[]> => {
    await delay(200);
    const rows: SkillUseChat[] = [
      ["c1", "Fix the login redirect", 3, 2 * 3600e3, false],
      ["c2", "Plan the import rewrite", 1, 30 * 3600e3, false],
      ["log-1", "Old spike on caching", 2, 12 * 86400e3, true],
    ].map(([id, title, count, age, deleted]) => ({
      chat_id: id as string,
      title: title as string,
      project_id: "p1",
      count: count as number,
      first_at: ago((age as number) + 3600e3),
      last_at: ago(age as number),
      deleted: deleted as boolean,
    }));
    return name === "gsap" ? [] : rows;
  },
  testTranscribe: async (draft?: TranscribeSettings): Promise<TranscribeTestResult> => {
    await delay(600);
    const used = draft ?? saved.transcribe;
    if (used.mode === "url" && !used.url) return { ok: false, ms: 0, error: "url is required" };
    return { ok: true, ms: 1400 };
  },
};

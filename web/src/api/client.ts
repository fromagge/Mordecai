import type { ChildInfo } from "@/features/chat/childState";
import type {
  Routine,
  RoutineRun,
  Memory,
  Role,
  RoleProposal,
  YouMemory,
  YouState,
  InjectedPreview,
  AppState,
  AuthConfig,
  BoardNote,
  BulkAction,
  BulkResult,
  Job,
  Knowledge,
  Me,
  NewBoardNote,
  NewSession,
  Project,
  SearchHit,
  Session,
  SessionAnalysis,
  StoredEvent,
  Todo,
  Investigation,
  Research,
  ResearchSummary,
  PortalStatus,
  RecipeSummary,
  SavedRecipe,
  ShoppingItem,
  Tool,
  ToolInput,
  ToolSummary,
  TicketPatch,
  WorkTicket,
  Workstream,
} from "@/types";

export const MOCK =
  (import.meta.env.DEV || import.meta.env.VITE_ENABLE_MOCK === "1") &&
  (() => {
    try {
      const uRLSearchParams = new URLSearchParams(location.search);
      if (uRLSearchParams.get("mock") === "1") sessionStorage.setItem("sw.mock", "1");
      if (uRLSearchParams.get("mock") === "0") sessionStorage.removeItem("sw.mock");
      return sessionStorage.getItem("sw.mock") === "1";
    } catch {
      return new URLSearchParams(location.search).get("mock") === "1";
    }
  })();
export class ApiError extends Error {
  constructor(
    public status: number,
    msg: string,
  ) {
    super(msg);
  }
}
async function req<T>(
  method: string,
  path: string,
  body?: unknown,
  meta?: { stale?: boolean },
): Promise<T> {
  const failed = (status: number) => {
    if (
      status !== 401 &&
      !path.startsWith("/usage") &&
      !path.startsWith("/errors") &&
      !path.startsWith("/activity") &&
      !path.includes("/rpc")
    )
      failedCalls.forEach((failedCall) => failedCall(`${method} ${path}`, status));
  };
  const catchValue = await fetch("/api" + path, {
    method,
    headers:
      body !== undefined && !(body instanceof FormData)
        ? { "Content-Type": "application/json" }
        : undefined,
    body: body instanceof FormData ? body : body !== undefined ? JSON.stringify(body) : undefined,
    credentials: "same-origin",
  }).catch((value) => {
    failed(0);
    throw value;
  });
  if (!catchValue.ok) {
    failed(catchValue.status);
    let msg = catchValue.statusText;
    try {
      const j = await catchValue.json();
      msg = j.error ?? msg;
    } catch {}
    throw new ApiError(catchValue.status, msg);
  }
  if (meta) meta.stale = catchValue.headers.get("X-Cache") === "stale";
  if (catchValue.status === 204) return undefined as T;
  const text = await catchValue.text();
  return (text ? JSON.parse(text) : undefined) as T;
}
const arr = <T>(value: any, key: string): T[] =>
  Array.isArray(value) ? value : Array.isArray(value?.[key]) ? value[key] : [];
const callback = (record: Record<string, string | undefined>) => {
  const uRLSearchParams = new URLSearchParams();
  for (const [key, value] of Object.entries(record)) if (value) uRLSearchParams.set(key, value);
  const toStringItem = uRLSearchParams.toString();
  return toStringItem ? `?${toStringItem}` : "";
};
export interface TicketCapture {
  audio: { blob: Blob; duration: number }[];
  images: File[];
  context: string;
}
export function captureForm(capture: TicketCapture): FormData {
  const form = new FormData();
  for (const clip of capture.audio) {
    form.append("audio", clip.blob, `voice.${clip.blob.type.includes("mp4") ? "m4a" : "webm"}`);
    form.append("audio_duration", String(clip.duration));
  }
  for (const image of capture.images) form.append("images", image, image.name || "screenshot.png");
  if (capture.context.trim()) form.append("context", capture.context.trim());
  return form;
}
export type SessionPatch = Partial<
  Pick<
    Session,
    | "title"
    | "archived"
    | "starred"
    | "workstream_id"
    | "role_id"
    | "memory_off"
    | "model"
    | "auto_approve"
    | "agent"
  >
> & { ticket_keys?: string[] };
/** Told the method of every node call, for usage tracking (lib/usage.ts). */
/** Which agent alerts are pushed: all, only ones that need you, or none. */
export type PushAgents = "all" | "attention" | "off";
export const rpcCalls = new Set<(method: string) => void>();
/**
 * Called with each failed request ("GET /path" or "rpc slack.history") and its status (0: no
 * answer).
 */
export const failedCalls = new Set<(what: string, status: number) => void>();
let stateInflight: { p: Promise<AppState>; done?: number; spare: boolean } | undefined;
const real = {
  metrics: (days: number) => req<import("@/types").OverviewMetrics>("GET", `/metrics?days=${days}`),
  readNotifications: (items: { id: string; seq: number }[]) =>
    req<Session[]>("POST", "/notification-reads", { items }),
  login: (password: string) => req<void>("POST", "/login", { password }),
  logout: () => req<{ end_session_url?: string } | undefined>("POST", "/logout"),
  authConfig: async (): Promise<AuthConfig> => {
    try {
      const reqItem = await req<AuthConfig>("GET", "/auth/config");
      return { password: reqItem?.password !== false, oidc: reqItem?.oidc ?? null };
    } catch {
      return { password: true, oidc: null };
    }
  },
  me: () => req<Me>("GET", "/me"),
  updateMe: (patch: { display_name?: string }) => req<Me>("PATCH", "/me", patch),
  uploadAvatar: async (file: Blob): Promise<Me> => {
    const fetchItem = await fetch("/api/me/avatar", {
      method: "POST",
      body: file,
      headers: { "Content-Type": file.type || "application/octet-stream" },
      credentials: "same-origin",
    });
    if (!fetchItem.ok)
      throw new Error((await fetchItem.text()) || `upload failed (${fetchItem.status})`);
    return fetchItem.json();
  },
  /** Streams one attachment to the hub (up to 1 GB); the message then names it by id. */
  upload: async (file: File): Promise<{ id: string; size: number; media_type: string }> => {
    const fetchItem = await fetch(`/api/uploads?name=${encodeURIComponent(file.name || "file")}`, {
      method: "POST",
      body: file,
      headers: { "Content-Type": file.type || "application/octet-stream" },
      credentials: "same-origin",
    });
    if (!fetchItem.ok) {
      let text = "";
      try {
        text = (await fetchItem.json()).error;
      } catch {
        /* not JSON */
      }
      throw new Error(text || `upload failed (${fetchItem.status})`);
    }
    return fetchItem.json();
  },
  /** Dictation: sends one recorded clip, gets the spoken text back. */
  transcribe: async (audio: Blob): Promise<string> => {
    const fetchItem = await fetch("/api/transcribe", {
      method: "POST",
      body: audio,
      headers: { "Content-Type": audio.type || "audio/webm" },
      credentials: "same-origin",
    });
    if (!fetchItem.ok) {
      let text = "";
      try {
        text = (await fetchItem.json()).error;
      } catch {
        /* not JSON */
      }
      throw new Error(text || `transcription failed (${fetchItem.status})`);
    }
    return ((await fetchItem.json()) as { text: string }).text;
  },
  removeAvatar: () => req<Me>("DELETE", "/me/avatar"),
  state: async (): Promise<AppState> => {
    // App's sign-in check and the store's first load both ask at boot: the
    // second caller shares that one answer (once, and only if it is fresh).
    const reuse =
      stateInflight &&
      (!stateInflight.done || (stateInflight.spare && Date.now() - stateInflight.done < 2000));
    if (reuse) stateInflight!.spare = false;
    else stateInflight = { p: req<AppState>("GET", "/state"), spare: true };
    const mine = stateInflight!;
    const thenItem = await mine.p.then(
      (appState) => {
        mine.done ??= Date.now();
        return appState;
      },
      (value) => {
        if (stateInflight === mine) stateInflight = undefined;
        throw value;
      },
    );
    return {
      projects: thenItem?.projects ?? [],
      nodes: thenItem?.nodes ?? [],
      sessions: thenItem?.sessions ?? [],
      terminals: thenItem?.terminals ?? [],
      workstreams: thenItem?.workstreams ?? [],
      todos: thenItem?.todos ?? [],
      work_tickets: thenItem?.work_tickets ?? [],
      routines: thenItem?.routines ?? [],
    };
  },
  addTodo: (
    projectId: string,
    value: Pick<Todo, "title"> & Partial<Pick<Todo, "body_md" | "session_id" | "ticket_key">>,
  ) => req<Todo>("POST", `/projects/${projectId}/todos`, value),
  updateTodo: (id: number, partial: Partial<Pick<Todo, "title" | "body_md" | "status">>) =>
    req<Todo>("PATCH", `/todos/${id}`, partial),
  deleteTodo: (id: number) => req<void>("DELETE", `/todos/${id}`),
  /** With a project: what its chats can use (shared plus its own). Without: every tool. */
  tools: (project?: string) =>
    req<ToolSummary[]>("GET", `/tools${project ? `?project=${encodeURIComponent(project)}` : ""}`),
  tool: (name: string) => req<Tool>("GET", `/tools/${encodeURIComponent(name)}`),
  toolFile: (name: string, file: string) =>
    req<{ content: string }>(
      "GET",
      `/tools/${encodeURIComponent(name)}/files/${encodeURIComponent(file)}`,
    ),
  createTool: (value: ToolInput) => req<Tool>("POST", "/tools", value),
  updateTool: (name: string, partial: Partial<Omit<ToolInput, "name">>) =>
    req<Tool>("PATCH", `/tools/${encodeURIComponent(name)}`, partial),
  deleteTool: (name: string) => req<void>("DELETE", `/tools/${encodeURIComponent(name)}`),
  researchList: (q?: string) =>
    req<ResearchSummary[]>(
      "GET",
      q?.trim() ? `/research?q=${encodeURIComponent(q.trim())}` : "/research",
    ),
  research: (slug: string) => req<Research>("GET", `/research/${encodeURIComponent(slug)}`),
  investigation: (slug: string, id: string) =>
    req<Investigation>(
      "GET",
      `/research/${encodeURIComponent(slug)}/investigations/${encodeURIComponent(id)}`,
    ),
  portals: () => req<PortalStatus[]>("GET", "/portals"),
  recipes: (q?: string) =>
    req<RecipeSummary[]>(
      "GET",
      q?.trim() ? `/recipes?q=${encodeURIComponent(q.trim())}` : "/recipes",
    ),
  recipe: (slug: string) => req<SavedRecipe>("GET", `/recipes/${encodeURIComponent(slug)}`),
  saveRecipe: (data: unknown) => req<SavedRecipe>("POST", "/recipes", data),
  deleteRecipe: (slug: string) =>
    req<{ ok: boolean }>("DELETE", `/recipes/${encodeURIComponent(slug)}`),
  shopping: () => req<ShoppingItem[]>("GET", "/shopping"),
  addShopping: (text: string, note = "") => req<ShoppingItem>("POST", "/shopping", { text, note }),
  updateShopping: (id: number, patch: Partial<Pick<ShoppingItem, "text" | "note" | "done">>) =>
    req<ShoppingItem>("PATCH", `/shopping/${id}`, patch),
  deleteShopping: (id: number) => req<{ ok: boolean }>("DELETE", `/shopping/${id}`),
  clearDoneShopping: () => req<{ ok: boolean }>("DELETE", "/shopping?done=1"),
  workTickets: (projectId: string) => req<WorkTicket[]>("GET", `/projects/${projectId}/tickets`),
  workTicket: (projectId: string, id: string) =>
    req<WorkTicket>("GET", `/projects/${projectId}/tickets/${id}`),
  createWorkTicket: (projectId: string, capture: TicketCapture) =>
    req<WorkTicket>("POST", `/projects/${projectId}/tickets`, captureForm(capture)),
  addWorkTicketInputs: (projectId: string, id: string, capture: TicketCapture) =>
    req<WorkTicket>("POST", `/projects/${projectId}/tickets/${id}/inputs`, captureForm(capture)),
  updateWorkTicket: (projectId: string, id: string, patch: TicketPatch) =>
    req<WorkTicket>("PATCH", `/projects/${projectId}/tickets/${id}`, patch),
  deleteWorkTicket: (projectId: string, id: string) =>
    req<void>("DELETE", `/projects/${projectId}/tickets/${id}`),
  reprocessWorkTicket: (projectId: string, id: string) =>
    req<WorkTicket>("POST", `/projects/${projectId}/tickets/${id}/reprocess`),
  startWorkTicketChat: (projectId: string, id: string) =>
    req<Session>("POST", `/projects/${projectId}/tickets/${id}/start-chat`),
  editWorkTicketInput: (
    projectId: string,
    id: string,
    inputId: string,
    fields: { text?: string; transcript?: string },
  ) => req<WorkTicket>("PATCH", `/projects/${projectId}/tickets/${id}/inputs/${inputId}`, fields),
  deleteWorkTicketInput: (projectId: string, id: string, inputId: string) =>
    req<WorkTicket>("DELETE", `/projects/${projectId}/tickets/${id}/inputs/${inputId}`),
  addRoutine: (
    projectId: string,
    pick: Pick<Routine, "title" | "instructions_md" | "schedule" | "agent">,
  ) => req<Routine>("POST", `/projects/${projectId}/routines`, pick),
  updateRoutine: (
    id: number,
    partial: Partial<
      Pick<Routine, "title" | "instructions_md" | "learnings_md" | "schedule" | "agent" | "enabled">
    >,
  ) => req<Routine>("PATCH", `/routines/${id}`, partial),
  deleteRoutine: (id: number) => req<void>("DELETE", `/routines/${id}`),
  slackNotes: () => req<import("@/types").SlackInboxItem[]>("GET", "/slack/notes"),
  /** Sent with keepalive, so a batch still arrives when the page is closing. */
  recordUsage: (events: import("@/types").UsageEvent[]) =>
    req<{ saved: number }>("POST", "/usage", { events }),
  usage: (days: number, device?: string) =>
    req<import("@/types").UsageSummary>("GET", `/usage${callback({ days: String(days), device })}`),
  usageTrail: (limit: number) =>
    req<import("@/types").UsageEvent[]>("GET", `/usage/trail?limit=${limit}`),
  clearUsage: () => req<{ cleared: boolean }>("DELETE", "/usage"),
  reportErrors: (entries: import("@/types").LogEntry[]) =>
    req<{ saved: number }>("POST", "/errors", { entries }),
  errors: (days: number, source?: string) =>
    req<{ groups: import("@/types").ErrorGroup[] }>(
      "GET",
      `/errors${callback({ days: String(days), source })}`,
    ),
  errorOccurrences: (fingerprint: string) =>
    req<import("@/types").LogEntry[]>("GET", `/errors/${encodeURIComponent(fingerprint)}`),
  chatLog: (project?: string, limit = 50, offset = 0) =>
    req<{ items: import("@/types").ChatLogEntry[]; total: number }>(
      "GET",
      `/chat-log${callback({ project, limit: String(limit), offset: String(offset) })}`,
    ),
  chatLogEntry: (id: string) =>
    req<import("@/types").ChatLogEntry>("GET", `/chat-log/${encodeURIComponent(id)}`),
  clearErrors: () => req<{ cleared: boolean }>("DELETE", "/errors"),
  activity: (filter: {
    before?: number;
    limit?: number;
    q?: string;
    kind?: string;
    action?: string;
  }) =>
    req<{ entries: import("@/types").ActivityEntry[]; more: boolean }>(
      "GET",
      `/activity${callback({
        before: filter.before ? String(filter.before) : undefined,
        limit: String(filter.limit ?? 100),
        q: filter.q,
        kind: filter.kind,
        action: filter.action,
      })}`,
    ),
  deletedChats: () =>
    req<{ chats: import("@/types").DeletedChat[]; keep_days: number }>("GET", "/deleted"),
  restoreChat: (id: string) =>
    req<import("@/types").Session>("POST", `/deleted/${encodeURIComponent(id)}/restore`),
  settings: () => req<import("@/types").SettingsPayload>("GET", "/settings"),
  saveSettings: <S extends import("@/types").SettingsSection>(
    section: S,
    value: import("@/types").HubSettings[S],
  ) => req<import("@/types").SettingsPayload>("PUT", `/settings/${section}`, value),
  skillUses: (name: string) =>
    req<import("@/types").SkillUseChat[]>(
      "GET",
      `/settings/skills/uses?name=${encodeURIComponent(name)}`,
    ),
  /** Runs a silent clip through the saved setup, or through `draft` when given. */
  testTranscribe: (draft?: import("@/types").TranscribeSettings) =>
    req<import("@/types").TranscribeTestResult>("POST", "/settings/transcribe/test", draft),
  limits: () => req<import("@/types").LimitsOverview>("GET", "/limits"),
  setReserve: (reserve: number) => req<{ reserve: number }>("POST", "/limits", { reserve }),
  pushInfo: () => req<{ key: string; devices: number; agents: PushAgents }>("GET", "/push"),
  pushSettings: (agents: PushAgents) =>
    req<{ agents: PushAgents }>("POST", "/push/settings", { agents }),
  pushSubscribe: (sub: PushSubscriptionJSON, label: string) =>
    req<{ ok: boolean }>("POST", "/push/subscribe", { ...sub, label }),
  pushUnsubscribe: (endpoint: string) =>
    req<{ ok: boolean }>("POST", "/push/unsubscribe", { endpoint }),
  slackWatches: (nodeId: string) =>
    req<{ node_id: string; channel: string; thread_ts: string }[]>(
      "GET",
      `/slack/watch?node=${encodeURIComponent(nodeId)}`,
    ),
  watchThread: (nodeId: string, channel: string, threadTs: string, on: boolean) =>
    req<{ on: boolean }>("POST", "/slack/watch", {
      node_id: nodeId,
      channel,
      thread_ts: threadTs,
      on,
    }),
  pushTest: () => req<{ sent: number; error?: string }>("POST", "/push/test"),
  readSlackNotes: (value: { ids: number[] } | { all: true; node_id?: string }) =>
    req<{ read: number }>("POST", "/slack/notes/read", value),
  runRoutine: (id: number) => req<Session>("POST", `/routines/${id}/run`),
  routineRuns: (id: number) => req<RoutineRun[]>("GET", `/routines/${id}/runs`),
  memories: (
    id: string,
    filters: { scope?: string; workstream_id?: string; session_id?: string; text?: string } = {},
  ) => req<Memory[]>("GET", `/projects/${id}/memory${callback(filters)}`),
  createMemory: (id: string, partial: Partial<Memory>) =>
    req<Memory>("POST", `/projects/${id}/memory`, partial),
  updateMemory: (id: string, partial: Partial<Memory>) =>
    req<Memory>("PATCH", `/memory/${id}`, partial),
  deleteMemory: (id: string) => req<void>("DELETE", `/memory/${id}`),
  roles: (id: string) => req<Role[]>("GET", `/projects/${id}/roles`),
  createRole: (id: string, partial: Partial<Role>) =>
    req<Role>("POST", `/projects/${id}/roles`, partial),
  updateRole: (id: string, partial: Partial<Role>) => req<Role>("PATCH", `/roles/${id}`, partial),
  deleteRole: (id: string) => req<void>("DELETE", `/roles/${id}`),
  roleProposals: (id: string) => req<RoleProposal[]>("GET", `/projects/${id}/role-proposals`),
  acceptRoleProposal: (id: string) => req<void>("POST", `/role-proposals/${id}/accept`, {}),
  skipRoleProposal: (id: string) => req<void>("DELETE", `/role-proposals/${id}`),
  you: () => req<YouState>("GET", "/you"),
  addYou: (partial: Pick<YouMemory, "title" | "body_md"> & Partial<YouMemory>) =>
    req<YouMemory>("POST", "/you", partial),
  setupYou: (body: { reply_style: string; work: string; tools: string }) =>
    req<YouMemory[]>("POST", "/you/setup", body),
  updateYou: (id: string, partial: Partial<YouMemory>) =>
    req<YouMemory>("PATCH", `/you/${id}`, partial),
  deleteYou: (id: string) => req<void>("DELETE", `/you/${id}`),
  acceptYou: (key: string) => req<YouMemory>("POST", "/you/suggestions/accept", { key }),
  dismissYou: (key: string) => req<void>("POST", "/you/suggestions/dismiss", { key }),
  injected: (id: string) => req<InjectedPreview>("GET", `/sessions/${id}/injected`),
  projectAgents: (id: string, days: number) =>
    req<{ node_id: string; days: number; agents: import("@/types").ProjectAgent[] }>(
      "GET",
      `/projects/${id}/agents?days=${days}`,
    ),
  media: (id: string) => req<import("@/types").StoredEvent[]>("GET", `/sessions/${id}/media`),
  importMemory: (id: string) => req<Job>("POST", `/projects/${id}/memory/import-cli`, {}),
  generateMemory: (id: string) => req<Job>("POST", `/projects/${id}/memory/generate`, {}),
  createProject: (partial: Partial<Project>) => req<Project>("POST", "/projects", partial),
  updateProject: (id: string, partial: Partial<Project>) =>
    req<Project>("PATCH", `/projects/${id}`, partial),
  deleteProject: (id: string) => req<void>("DELETE", `/projects/${id}`),
  wakeNode: (id: string) => req<void>("POST", `/nodes/${id}/wake`),
  uploadLogo: async (id: string, file: Blob): Promise<Project> => {
    const fetchItem = await fetch(`/api/projects/${id}/logo`, {
      method: "POST",
      body: file,
      headers: { "Content-Type": file.type || "application/octet-stream" },
      credentials: "same-origin",
    });
    if (!fetchItem.ok) {
      let msg = fetchItem.statusText;
      try {
        msg = (await fetchItem.json()).error ?? msg;
      } catch {}
      throw new ApiError(fetchItem.status, msg);
    }
    return fetchItem.json();
  },
  removeLogo: (id: string) => req<Project>("DELETE", `/projects/${id}/logo`),
  createSession: (newSession: NewSession) => req<Session>("POST", "/sessions", newSession),
  /** Runs a chat that failed before its first turn (transcription, routing, launch) again. */
  retrySession: (id: string) => req<Session>("POST", `/sessions/${id}/retry`),
  updateSession: (id: string, sessionPatch: SessionPatch) =>
    req<Session>("PATCH", `/sessions/${id}`, sessionPatch),
  /** Asks the chat to write a handoff note and start a fresh chat from it. */
  handoff: (id: string) => req<{ ok: boolean }>("POST", `/sessions/${id}/handoff`),
  /** Replaces the chat and its sub-chats with one fresh chat holding a brief. Queues while any is busy. */
  compress: (id: string) => req<{ ok: boolean; busy: number }>("POST", `/sessions/${id}/compress`),
  cancelCompress: (id: string) => req<{ ok: boolean }>("DELETE", `/sessions/${id}/compress`),
  /** Handoff children of a chat, live and gone, with their status and one-line result. */
  children: (id: string) => req<{ children: ChildInfo[] }>("GET", `/sessions/${id}/children`),
  deleteSession: (id: string, incinerate = false) =>
    req<void>("DELETE", `/sessions/${id}${incinerate ? "?incinerate=1" : ""}`),
  deleteTerminal: (id: string) => req<void>("DELETE", `/terminals/${id}`),
  updateTerminal: (id: string, data: { title: string }) =>
    req<void>("PATCH", `/terminals/${id}`, data),
  bulk: (
    ids: string[],
    action: BulkAction,
    extra: { workstream_id?: string; ticket_keys?: string[] } = {},
  ) => req<BulkResult>("POST", "/sessions/bulk", { ids, action, ...extra }),
  workstreams: async (projectId: string) =>
    arr<Workstream>(await req<any>("GET", `/projects/${projectId}/workstreams`), "workstreams"),
  createWorkstream: (projectId: string, partial: Partial<Workstream>) =>
    req<Workstream>("POST", `/projects/${projectId}/workstreams`, partial),
  updateWorkstream: (id: string, partial: Partial<Workstream>) =>
    req<Workstream>("PATCH", `/workstreams/${id}`, partial),
  mergeWorkstream: (id: string, into_id: string) =>
    req<void>("POST", `/workstreams/${id}/merge`, { into_id }),
  deleteWorkstream: (id: string) => req<void>("DELETE", `/workstreams/${id}`),
  knowledge: async (projectId: string): Promise<Knowledge> => {
    const reqItem = await req<Knowledge>("GET", `/projects/${projectId}/knowledge`);
    return {
      workstreams: reqItem?.workstreams ?? [],
      tickets: reqItem?.tickets ?? [],
      unsorted_count: reqItem?.unsorted_count ?? 0,
    };
  },
  analysis: (sessionId: string) => req<SessionAnalysis>("GET", `/sessions/${sessionId}/analysis`),
  analyze: (sessionId: string) => req<void>("POST", `/sessions/${sessionId}/analyze`),
  board: async (projectId: string, scope: { workstream_id?: string; ticket?: string } = {}) =>
    arr<BoardNote>(
      await req<any>("GET", `/projects/${projectId}/board${callback(scope)}`),
      "notes",
    ),
  postNote: (projectId: string, newBoardNote: NewBoardNote) =>
    req<BoardNote>("POST", `/projects/${projectId}/board`, newBoardNote),
  deleteNote: (id: number) => req<void>("DELETE", `/board/${id}`),
  jobs: async () => arr<Job>(await req<any>("GET", "/jobs"), "jobs"),
  importHistory: (projectId: string, agent?: string) =>
    req<Job>("POST", `/projects/${projectId}/import`, agent ? { agent } : {}),
  digest: (projectId: string, scope: { workstream_id?: string; ticket?: string } = {}) =>
    req<Job | void>("POST", `/projects/${projectId}/digest`, scope),
  getNotes: async (id: string): Promise<string> => {
    const reqItem = await req<any>("GET", `/projects/${id}/notes`);
    return typeof reqItem === "string" ? reqItem : (reqItem?.notes_md ?? reqItem?.notes ?? "");
  },
  putNotes: (id: string, notes_md: string) =>
    req<void>("PUT", `/projects/${id}/notes`, { notes_md }),
  sessionEvents: async (id: string, before: number, limit = 500): Promise<StoredEvent[]> => {
    const reqItem = await req<any[]>(
      "GET",
      `/sessions/${id}/events?before=${before}&limit=${limit}`,
    );
    return (reqItem ?? []).map((value) => ({ seq: value.seq, event: value.event }));
  },
  search: async (text: string): Promise<SearchHit[]> =>
    (await req<SearchHit[]>("GET", `/search?q=${encodeURIComponent(text)}`)) ?? [],
  /**
   * A node call through the hub's cache. The hub answers at once from its cache; when that copy
   * had expired it says so (X-Cache: stale) and refreshes it in the background, and `onUpdate`
   * then gets the fresh answer a moment later, so views show the cached copy instantly and
   * update in place.
   */
  rpc: async <T = any>(
    nodeId: string,
    method: string,
    params: object = {},
    opts: { fresh?: boolean; onUpdate?: (fresh: T) => void } = {},
  ): Promise<T> => {
    rpcCalls.forEach((rpcCall) => rpcCall(method));
    const meta: { stale?: boolean } = {};
    const catchValue = await req<any>(
      "POST",
      `/nodes/${nodeId}/rpc${opts.fresh ? "?fresh=1" : ""}`,
      { method, params },
      meta,
    ).catch((value) => {
      failedCalls.forEach((failedCall) =>
        failedCall(`rpc ${method}`, value instanceof ApiError ? value.status : 0),
      );
      throw value;
    });
    const value = (catchValue && "result" in catchValue ? catchValue.result : catchValue) as T;
    if (meta.stale && opts.onUpdate) {
      const onUpdate = opts.onUpdate;
      const again = (tries: number) =>
        setTimeout(() => {
          const data: { stale?: boolean } = {};
          req<any>("POST", `/nodes/${nodeId}/rpc`, { method, params }, data)
            .then((value) => {
              if (data.stale && tries > 1) again(tries - 1);
              else onUpdate((value && "result" in value ? value.result : value) as T);
            })
            .catch(() => {});
        }, 1200);
      again(3);
    }
    return value;
  },
};
export let mock: typeof import("./mock") | undefined;
export const mockReady: Promise<void> =
  (import.meta.env.DEV || import.meta.env.VITE_ENABLE_MOCK === "1") && MOCK
    ? import("./mock").then(
        (homeuserprojectsexampleswitchboardclaudeworktreesagentaa15278ca98a1fae1websrcapimock) => {
          mock =
            homeuserprojectsexampleswitchboardclaudeworktreesagentaa15278ca98a1fae1websrcapimock;
        },
      )
    : Promise.resolve();
export const api: typeof real = MOCK
  ? (new Proxy({}, { get: (_t, value) => (mock!.api as any)[value] }) as typeof real)
  : real;

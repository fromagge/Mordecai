import type {
  AppState,
  BoardNote,
  Job,
  Knowledge,
  Project,
  Session,
  SlackBadge,
  SlackInboxItem,
  StoredEvent,
  Terminal,
  Ticket,
  Workstream,
} from "./index";
import { type Layout, type TabRef } from "@/lib/layout";
import { type AttachedFile, type PendingMsg } from "./trace";

export interface SessionCache {
  events: Map<number, StoredEvent>;
  pending: PendingMsg[];
  earliest?: number;
  loadingEarlier?: boolean;
}
export interface SessionMeta {
  at?: number;
  since?: number;
  cost?: number;
  total?: number;
}
export interface NewChatPreset {
  projectId: string;
  workstream_id?: string;
  ticket_keys?: string[];
  prompt?: string;
  cwd?: string;
  context?: { label: string; text: string; icon?: "slack" | "jira" | "github" | "workstream" };
}
export interface PanelState {
  open: boolean;
  height: number;
  maximized: boolean;
  byProject: Record<string, { terms: string[]; active?: string }>;
}
export interface TerminalOpts {
  agent?: string;
  cwd?: string;
  title?: string;
  where?: "tab" | "panel" | "side";
}
export interface Ctx {
  state: AppState;
  loaded: boolean;
  connected: boolean;
  refresh: () => Promise<void>;
  patchSession: (id: string, partial: Partial<Session>) => void;
  patchTerminal: (id: string, partial: Partial<Terminal>) => void;
  forgetSessions: (ids: string[], into?: string) => void;
  forgetTerminal: (id: string) => void;
  perms: Record<string, string[]>;
  permCount: (session: Session) => number;
  resolvePerm: (sessionId: string, requestId: string) => void;
  unread: Record<string, true>;
  meta: Record<string, SessionMeta>;
  tabs: TabRef[];
  layout: Layout;
  updateLayout: (callback: (layout: Layout) => Layout) => void;
  focusGroup: (count: number) => void;
  activeKey?: string;
  openTab: (tabRef: TabRef, opts?: { side?: boolean; group?: number }) => void;
  closeTab: (tabRef: TabRef, group?: number) => void;
  closeTerminal: (id: string) => void;
  addPending: (sessionId: string, text: string, images?: string[], files?: AttachedFile[]) => void;
  loadEarlier: (sessionId: string) => Promise<void>;
  cycleTab: (dir: 1 | -1) => void;
  drafts: Record<string, NewChatPreset>;
  openNewChat: (newChatPreset: NewChatPreset | null) => void;
  closeDraft: (projectId: string) => void;
  draftStarted: (projectId: string, sessionId: string) => void;
  setNewChat: (projectId: string | null) => void;
  startChatWith: (projectId: string, prompt: string) => void;
  newTerminal: (projectId: string, opts?: TerminalOpts | string) => string | undefined;
  openTui: (session: Session) => void;
  sideShells: Record<string, string>;
  openSideShell: (session: Session, toggle?: boolean) => void;
  paletteOpen: boolean;
  setPaletteOpen: (flag: boolean) => void;
  panel: PanelState;
  setPanel: (callback: (panelState: PanelState) => PanelState) => void;
  ctxOpen: boolean;
  setCtxOpen: (flag: boolean) => void;
  knowledge: Record<string, Knowledge | undefined>;
  slackBadges: Record<string, SlackBadge>;
  /** Machines whose Slack live connection is up. */
  slackLive: Record<string, boolean>;
  /** Saved Slack notifications, newest first. */
  slackInbox: SlackInboxItem[];
  /**
   * What a machine's Slack badge shows: its unread notifications, or Slack's DM + mention count if
   * higher.
   */
  slackCount: (nodeId?: string) => number;
  /** Marks notifications read here and in Slack (ids, or every one of a machine, or all). */
  markSlackRead: (value: { ids: number[] } | { all: true; node_id?: string }) => Promise<void>;
  loadKnowledge: (projectId: string) => Promise<void>;
  ticketsOf: (projectId: string) => Map<string, Ticket>;
  jobs: Job[];
  boardVersion: number;
  lastNote?: BoardNote;
  project: (id: string) => Project | undefined;
  session: (id: string) => Session | undefined;
  terminal: (id: string) => Terminal | undefined;
  workstream: (id: string | undefined) => Workstream | undefined;
  projectOfTab: (tabRef?: TabRef) => string | undefined;
  currentProject?: string;
}

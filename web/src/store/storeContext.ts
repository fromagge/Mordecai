import { createContext, useCallback, useContext, useSyncExternalStore } from "react";
import type { AppState, Ticket } from "@/types";
import { keyedStore } from "@/lib/sessionCaches";
import { type SessionCache, type PanelState, type Ctx } from "@/types/store";

export const BASE_TITLE = "Mordecai";
export const MAX_LIGHT = 30;
export const noCache: SessionCache = { events: new Map(), pending: [] };
export const PAGE = 500;
// On a slow link: events asked for on a fresh open, and per "load earlier" page.
export const SLOW_HIST = 30;
export const SLOW_PAGE = 100;
export const defaultPanel: PanelState = {
  open: false,
  height: 260,
  maximized: false,
  byProject: {},
};
export const StoreCtx = createContext<Ctx>(null as never);
export const useStore = () => useContext(StoreCtx);
export const CachesCtx = createContext<ReturnType<typeof keyedStore<SessionCache>>>(null as never);
export function useSessionCache(id: string): SessionCache {
  const store = useContext(CachesCtx);
  return useSyncExternalStore(
    useCallback((fn) => store.subscribe(id, fn), [store, id]),
    useCallback(() => store.get(id), [store, id]),
  );
}
export const empty: AppState = {
  projects: [],
  nodes: [],
  sessions: [],
  terminals: [],
  workstreams: [],
  todos: [],
  work_tickets: [],
  routines: [],
  transcribe_enabled: true,
  ai_health: [],
};
export const emptyTickets = new Map<string, Ticket>();

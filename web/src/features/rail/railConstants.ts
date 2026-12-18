export const MIN_W = 208,
  MAX_W = 460,
  DEF_W = 272;
export const DRAG_SESSIONS = "application/x-sw-sessions";
export const STALE_MS = 3 * 86400e3;
export type Sel = { ids: Set<string>; anchor?: string };
export type RailView = "chats" | "tree" | "focus";
export const DRAWER_QUERY = "(max-width: 900px)";

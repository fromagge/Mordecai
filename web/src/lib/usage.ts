// How Mordecai gets used, so features can be kept, improved or dropped on evidence: which views
// are opened and for how long, which controls are used in them, keyboard shortcuts, and which node
// calls each view needs. Only labels and view names are recorded, never what's on screen or typed.
// What fails goes to the error log instead (lib/errorLog.ts).
// Events go to the hub in batches and stay there (Settings → Usage). What's unsent when the page
// closes waits in localStorage for the next load: requests made while a page unloads are dropped
// once a service worker controls it.
import { useEffect } from "react";
import { api, ApiError, rpcCalls } from "@/api/client";
import type { UsageEvent, UsageKind } from "@/types";

const FLUSH_EVERY = 30_000;
const PAUSED_KEY = "sw.usage.paused";
const PENDING_KEY = "sw.usage.pending";

let queue: UsageEvent[] = [];
const inflight = new Set<UsageEvent[]>();
let current: { view: string; since: number; calls: Set<string> } | undefined;
let base = "overview";
const subviews = new Map<string, string>();

export const usagePaused = () => {
  try {
    return localStorage.getItem(PAUSED_KEY) === "1";
  } catch {
    return false;
  }
};
export function setUsagePaused(paused: boolean) {
  try {
    if (paused) localStorage.setItem(PAUSED_KEY, "1");
    else localStorage.removeItem(PAUSED_KEY);
  } catch {}
  if (paused) queue = [];
}

export function deviceKind(): UsageEvent["device"] {
  const innerWidthItem = window.innerWidth;
  return innerWidthItem <= 768
    ? "phone"
    : innerWidthItem <= 1180 && matchMedia("(pointer: coarse)").matches
      ? "tablet"
      : "desktop";
}

function push(kind: UsageKind, view: string, name = "", ms = 0) {
  if (usagePaused()) return;
  queue.push({ at: Date.now(), device: deviceKind(), kind, view, name, ms });
  if (queue.length >= 200) flush();
}

export function flush() {
  if (!queue.length) return;
  const events = queue.slice(0, 500); // the hub's batch limit
  queue = queue.slice(500);
  inflight.add(events);
  // Kept for a retry only when the hub couldn't be reached; one it refused won't do better later.
  api.recordUsage(events).then(
    () => inflight.delete(events),
    (value) => {
      inflight.delete(events);
      if (!(value instanceof ApiError) || value.status >= 500) queue.unshift(...events);
    },
  );
}

/** Keeps what isn't confirmed sent for the next load. */
function stashUnsentEvents() {
  const events = [...[...inflight].flat(), ...queue];
  inflight.clear();
  queue = [];
  if (!events.length) return;
  try {
    const before = JSON.parse(localStorage.getItem(PENDING_KEY) ?? "[]") as UsageEvent[];
    localStorage.setItem(PENDING_KEY, JSON.stringify([...before, ...events].slice(-2000)));
  } catch {}
}

/** Sends what an earlier page left behind. */
function unstash() {
  try {
    const events = JSON.parse(localStorage.getItem(PENDING_KEY) ?? "[]") as UsageEvent[];
    localStorage.removeItem(PENDING_KEY);
    if (Array.isArray(events) && events.length) {
      queue.unshift(...events);
      flush();
    }
  } catch {}
}

/**
 * The view a path shows, by feature (ids dropped): "/l/abc" -> "slack",
 * "/p/abc/memory" -> "project/memory".
 */
export function viewOfPath(path: string): string {
  const [kind, , section] = path.split("/").filter(Boolean);
  if (!kind) return "overview";
  const names: Record<string, string> = {
    s: "chat",
    t: "terminal",
    j: "jira",
    l: "slack",
    g: "github",
    r: "pr",
    k: "ticket",
    w: "workstream",
    m: "memory",
    o: "todos",
    u: "routines",
    n: "new-chat",
    settings: "settings",
    toolbox: "toolbox",
    research: "research",
  };
  if (kind === "p") return `project/${section ?? "overview"}`;
  return names[kind] ?? "other";
}

const viewName = () => (subviews.get(base) ? `${base}/${subviews.get(base)}` : base);

/** Ends the current view's visit (recording its time on screen) and starts the next one. */
function switchTo(view: string | undefined) {
  if (current) {
    push("view", current.view, "", Date.now() - current.since);
    current = undefined;
  }
  if (view) current = { view, since: Date.now(), calls: new Set() };
}

const refresh = () => {
  const next = document.hidden ? undefined : viewName();
  if (next !== current?.view) switchTo(next);
};

/** A page's part that's on screen, e.g. useUsageView("slack", "dms"); recorded as "slack/dms". */
export function useUsageView(page: string, part: string | undefined) {
  useEffect(() => {
    subviews.set(page, part ?? "");
    refresh();
    return () => {
      if (subviews.get(page) === (part ?? "")) subviews.delete(page);
      refresh();
    };
  }, [page, part]);
}

/**
 * Records that the current view called a node method (once per visit, so polling doesn't
 * count).
 */
function noteCall(method: string) {
  if (!current || current.calls.has(method)) return;
  current.calls.add(method);
  push("call", current.view, method);
}

/**
 * A request without its ids or query: "GET /sessions/abc123/events?x=1" ->
 * "GET /sessions/:id/events".
 */
export function requestName(what: string): string {
  const [method, path = ""] = what.split(" ");
  const parts = path
    .split("?")[0]
    .split("/")
    .map((text) => (/\d/.test(text) || text.length >= 16 ? ":id" : text));
  return path ? `${method} ${parts.join("/")}` : what;
}

const CONTROL =
  "button, a[href], summary, select, input[type=checkbox], [role=button], [role=tab], " +
  "[role=radio], [role=menuitem], [role=menuitemradio], [role=menuitemcheckbox], " +
  "[role=option], [role=switch], [role=checkbox]";
const REGION =
  "nav[aria-label], aside[aria-label], section[aria-label], [role=dialog][aria-label], " +
  "[role=tablist][aria-label], [role=radiogroup][aria-label], [role=menu]";

/**
 * A control's label as a person reads it, without content: its data-track or aria-label, its own
 * short text, or its title. Longer text (a message, a title) only says what kind of control it was.
 */
export function controlLabel(el: Element): string {
  const text = (el.textContent ?? "").replace(/\s+/g, " ").trim();
  const short = text.length <= 32 ? text : "";
  const label =
    el.getAttribute("data-track") ||
    el.getAttribute("aria-label") ||
    short ||
    el.getAttribute("title") ||
    `(${el.getAttribute("role") || el.tagName.toLowerCase()})`;
  const region = el.parentElement?.closest(REGION);
  const where =
    region?.getAttribute("aria-label") || (region?.getAttribute("role") === "menu" ? "menu" : "");
  return (where ? `${where} › ${label}` : label).replace(/\d+/g, "#");
}

function onClick(event: MouseEvent) {
  const el = (event.target as Element | null)?.closest?.(CONTROL);
  if (el && !el.closest("[data-usage-off]"))
    push("action", current?.view ?? viewName(), controlLabel(el));
}

function onKey(event: KeyboardEvent) {
  if (
    !(event.ctrlKey || event.metaKey || event.altKey) ||
    ["Control", "Meta", "Alt", "Shift"].includes(event.key)
  )
    return;
  const key =
    event.code.startsWith("Key") || event.code.startsWith("Digit")
      ? event.code.replace(/^(Key|Digit)/, "")
      : event.key;
  push(
    "key",
    current?.view ?? viewName(),
    [
      event.ctrlKey && "Ctrl",
      event.metaKey && "Meta",
      event.altKey && "Alt",
      event.shiftKey && "Shift",
      key,
    ]
      .filter(Boolean)
      .join("+"),
  );
}

/** Follows the route and records until unmounted (mounted once, inside the signed-in app). */
export function useUsageTracking(pathname: string) {
  useEffect(() => {
    base = viewOfPath(pathname);
    refresh();
  }, [pathname]);
  useEffect(() => {
    const hidden = () => {
      refresh();
      if (document.hidden) flush();
    };
    const leaving = () => {
      switchTo(undefined);
      stashUnsentEvents();
    };
    unstash();
    const timer = window.setInterval(flush, FLUSH_EVERY);
    document.addEventListener("click", onClick, true);
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("visibilitychange", hidden);
    window.addEventListener("pagehide", leaving);
    rpcCalls.add(noteCall);
    return () => {
      rpcCalls.delete(noteCall);
      switchTo(undefined);
      flush();
      window.clearInterval(timer);
      document.removeEventListener("click", onClick, true);
      document.removeEventListener("keydown", onKey, true);
      document.removeEventListener("visibilitychange", hidden);
      window.removeEventListener("pagehide", leaving);
    };
  }, []);
}

/** Every view Mordecai has, so the Usage page can list the ones never opened. */
export const KNOWN_VIEWS = [
  "overview",
  "chat",
  "terminal",
  "new-chat",
  "settings",
  "toolbox",
  "research",
  "todos",
  "routines",
  "workstream",
  "memory",
  "ticket",
  "project/overview",
  "project/workstreams",
  "project/memory",
  "project/agents",
  "project/tools",
  "project/settings",
  "slack/activity",
  "slack/dms",
  "slack/mentions",
  "slack/threads",
  "slack/channel",
  "slack/search",
  "slack/list",
  "slack/thread",
  "jira/board",
  "jira/backlog",
  "github",
  "pr/conversation",
  "pr/commits",
  "pr/checks",
  "pr/files",
];

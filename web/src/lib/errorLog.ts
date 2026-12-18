// What fails in this browser goes to the hub's error log (Settings → Error log), next to the hub's
// own errors: script errors and unhandled rejections with their stack, render errors caught by an
// error boundary, and failed requests. Errors are rare, so they're sent within seconds; what's
// unsent when the page closes waits in localStorage for the next load.
import { api, ApiError, failedCalls } from "@/api/client";
import type { LogEntry } from "@/types";
import { deviceKind, requestName, viewOfPath } from "./usage";

const SEND_AFTER = 2_000;
const SAME_PER_LOAD = 5; // a failing poll records a few times, not every 15 s
const PENDING_KEY = "sw.errors.pending";

let queue: LogEntry[] = [];
let timer: number | undefined;
const seen = new Map<string, number>();

/** Records an error; detail is its stack or whatever else explains it. */
export function reportError(message: string, detail = "") {
  message = message.replace(/\s+/g, " ").trim().slice(0, 500) || "(no message)";
  const count = (seen.get(message) ?? 0) + 1;
  seen.set(message, count);
  if (count > SAME_PER_LOAD || seen.size > 200) return;
  queue.push({
    at: Date.now(),
    message,
    detail: detail.slice(0, 16_000),
    view: viewOfPath(location.pathname),
    device: deviceKind(),
  });
  window.clearTimeout(timer);
  timer = window.setTimeout(send, SEND_AFTER);
}

function send() {
  const entries = queue.splice(0, 50);
  if (!entries.length) return;
  // Kept for later only when the hub couldn't be reached (or was signed out, before the login).
  api.reportErrors(entries).then(
    () => {
      if (queue.length) send();
    },
    (value) => {
      if (!(value instanceof ApiError) || value.status >= 500 || value.status === 401)
        queue.unshift(...entries.slice(0, 100 - queue.length));
    },
  );
}

const stackOf = (data: unknown) => (data instanceof Error ? (data.stack ?? "") : "");

const onError = (event: ErrorEvent) =>
  reportError(
    event.message || "Script error",
    stackOf(event.error) ||
      (event.filename ? `${event.filename}:${event.lineno}:${event.colno}` : ""),
  );
const onRejection = (event: PromiseRejectionEvent) => {
  const reasonItem = event.reason;
  if (reasonItem instanceof ApiError) return; // recorded as the failed request
  reportError(
    reasonItem instanceof Error
      ? `${reasonItem.name}: ${reasonItem.message}`
      : `Unhandled rejection: ${String(reasonItem)}`,
    stackOf(reasonItem),
  );
};
// No answer, a gateway error or a sign-out means the hub was restarting or unreachable, which the
// status bar already shows; those aren't faults in a feature.
const onFailed = (what: string, status: number) => {
  if (status && ![401, 502, 503, 504].includes(status))
    reportError(`${requestName(what)} → ${status}`, what);
};

function stashQueuedErrors() {
  if (!queue.length) return;
  try {
    localStorage.setItem(PENDING_KEY, JSON.stringify(queue.slice(-100)));
  } catch {}
  queue = [];
}

/** Starts recording; once, before the app renders, so startup errors count too. */
export function installErrorLog() {
  try {
    const pending = JSON.parse(localStorage.getItem(PENDING_KEY) ?? "[]") as LogEntry[];
    localStorage.removeItem(PENDING_KEY);
    if (pending.length) {
      queue.push(...pending);
      timer = window.setTimeout(send, SEND_AFTER);
    }
  } catch {}
  window.addEventListener("error", onError);
  window.addEventListener("unhandledrejection", onRejection);
  window.addEventListener("pagehide", stashQueuedErrors);
  failedCalls.add(onFailed);
}

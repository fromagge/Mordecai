// Classifies the connection as "fast" (LAN, good Wi-Fi) or "slow" so a chat can open with only
// its tail on a weak link. Starts "fast" (today's behaviour) until something is measured.
export type NetSpeed = "fast" | "slow";

export interface NetSample {
  rttMs?: number;
  downlinkMbps?: number;
  saveData?: boolean;
  effectiveType?: string;
}

export const RTT_SLOW_MS = 80;
export const DOWNLINK_SLOW_MBPS = 5;
export const BAD_TO_SLOW = 2;
export const GOOD_TO_FAST = 3;

/** One observation: bad if any known signal is weak, good if there is a signal and none is. */
export function judge(sample: NetSample): "good" | "bad" | null {
  const { rttMs, downlinkMbps, saveData, effectiveType } = sample;
  if (
    saveData ||
    (effectiveType != null && effectiveType !== "4g") ||
    (rttMs != null && rttMs >= RTT_SLOW_MS) ||
    (downlinkMbps != null && downlinkMbps <= DOWNLINK_SLOW_MBPS)
  )
    return "bad";
  const known =
    rttMs != null || downlinkMbps != null || saveData === false || effectiveType === "4g";
  return known ? "good" : null;
}

export interface NetState {
  speed: NetSpeed;
  bad: number;
  good: number;
  /** False until the first observation, which decides on its own (no hysteresis yet). */
  decided: boolean;
}
export const initialNetState: NetState = { speed: "fast", bad: 0, good: 0, decided: false };

/**
 * The first observation decides at once, so a phone on a weak link gets the light first chat.
 * After that, hysteresis: slow after BAD_TO_SLOW bad observations in a row, fast after
 * GOOD_TO_FAST good.
 */
export function step(state: NetState, verdict: "good" | "bad" | null): NetState {
  if (!verdict) return state;
  if (!state.decided)
    return verdict === "bad"
      ? { speed: "slow", bad: 1, good: 0, decided: true }
      : { speed: "fast", bad: 0, good: 1, decided: true };
  if (verdict === "bad") {
    const bad = state.bad + 1;
    return { speed: bad >= BAD_TO_SLOW ? "slow" : state.speed, bad, good: 0, decided: true };
  }
  const good = state.good + 1;
  return { speed: good >= GOOD_TO_FAST ? "fast" : state.speed, bad: 0, good, decided: true };
}

/** Throughput of a finished download in Mbps, or undefined if it says nothing (cached, tiny). */
export function throughputMbps(transferBytes: number, durationMs: number): number | undefined {
  if (transferBytes < 20 * 1024 || durationMs <= 0) return undefined;
  return (transferBytes * 8) / 1000 / durationMs;
}

let state = initialNetState;
const listeners = new Set<(speed: NetSpeed) => void>();
const THROUGHPUT_TTL_MS = 120_000;

export function getNetSpeed(): NetSpeed {
  return state.speed;
}
export function subscribeNetSpeed(cb: (speed: NetSpeed) => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

const measured: NetSample = {};
const reported: NetSample = {};
let throughputAt = 0;

function observe() {
  const before = state.speed;
  const fresh = Date.now() - throughputAt <= THROUGHPUT_TTL_MS;
  // Measured values beat the browser's coarse estimates.
  const sample: NetSample = {
    saveData: reported.saveData,
    effectiveType: reported.effectiveType,
    rttMs: measured.rttMs ?? reported.rttMs,
    downlinkMbps:
      fresh && measured.downlinkMbps != null ? measured.downlinkMbps : reported.downlinkMbps,
  };
  state = step(state, judge(sample));
  if (state.decided) for (const resolve of waiters.splice(0)) resolve();
  if (state.speed !== before) listeners.forEach((cb) => cb(state.speed));
}

const waiters: (() => void)[] = [];
/** Resolves once the speed is known (first ping back), or after timeoutMs. */
export function whenDecided(timeoutMs = 3000): Promise<void> {
  // Mock mode never starts the classifier: nothing to wait for.
  if (state.decided || !started) return Promise.resolve();
  return new Promise((resolve) => {
    waiters.push(resolve);
    setTimeout(resolve, timeoutMs);
  });
}

function readConnection() {
  const conn = (
    navigator as {
      connection?: { saveData?: boolean; effectiveType?: string; rtt?: number; downlink?: number };
    }
  ).connection;
  if (!conn) return;
  reported.saveData = !!conn.saveData;
  reported.effectiveType = conn.effectiveType;
  // rtt 0 means "unknown" on some browsers.
  reported.rttMs = conn.rtt || undefined;
  reported.downlinkMbps = conn.downlink || undefined;
}

export function reportRtt(ms: number) {
  measured.rttMs = ms;
  observe();
}
export function reportThroughput(transferBytes: number, durationMs: number) {
  const mbps = throughputMbps(transferBytes, durationMs);
  if (mbps == null) return;
  measured.downlinkMbps = mbps;
  throughputAt = Date.now();
  observe();
}

let started = false;
/** ?net=slow or ?net=fast pins the speed, for testing the light path on a fast link. */
export function applyForced(): boolean {
  const forced = new URLSearchParams(location.search).get("net");
  if (forced !== "slow" && forced !== "fast") return false;
  state = { speed: forced, bad: 0, good: 0, decided: true };
  return true;
}
export function startNetSpeed() {
  if (started || typeof window === "undefined") return;
  started = true;
  if (applyForced()) return;
  readConnection();
  // The browser's rtt/downlink guesses are coarse (a desktop on LAN can claim 100ms): let the
  // first measured ping decide, unless the browser is sure the link is weak.
  if (reported.saveData || (reported.effectiveType && reported.effectiveType !== "4g")) observe();
  const conn = (navigator as { connection?: EventTarget }).connection;
  const recheck = () => {
    readConnection();
    observe();
  };
  conn?.addEventListener("change", recheck);
  window.addEventListener("online", recheck);
  if (typeof PerformanceObserver !== "undefined") {
    try {
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries() as PerformanceResourceTiming[]) {
          if (!entry.name.includes("/api/")) continue;
          // Download time only: server think-time must not make a LAN look slow.
          const download =
            entry.responseStart > 0 ? entry.responseEnd - entry.responseStart : entry.duration;
          reportThroughput(entry.transferSize, download);
        }
      }).observe({ type: "resource", buffered: false });
    } catch {}
  }
}

/** Test helper. */
export function resetNetSpeed() {
  state = initialNetState;
  for (const rec of [measured, reported])
    for (const key of Object.keys(rec)) delete rec[key as keyof NetSample];
  throughputAt = 0;
  waiters.length = 0;
}

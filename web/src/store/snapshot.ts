import type { AppState } from "@/types";
import { save } from "@/lib/util";

// The last state the hub sent, so an installed Mordecai opened while the hub is unreachable shows
// your projects and chats (offline) instead of nothing. Saved at most once a minute.
export const SNAPSHOT_KEY = "sw.state.last";
let snapshotAt = 0;
export function keepSnapshot(appState: AppState) {
  if (Date.now() - snapshotAt < 60_000) return;
  snapshotAt = Date.now();
  const sessions = [...appState.sessions]
    .sort((first, second) => (second.updated_at ?? "").localeCompare(first.updated_at ?? ""))
    .slice(0, 300);
  save(SNAPSHOT_KEY, { ...appState, sessions, terminals: [] });
}
/** Signing out forgets it. */
export function forgetSnapshot() {
  snapshotAt = 0;
  try {
    localStorage.removeItem(SNAPSHOT_KEY);
  } catch {}
}

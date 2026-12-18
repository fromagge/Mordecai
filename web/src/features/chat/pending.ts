import type { GPUState, Session } from "@/types";
import { capitalize } from "@/lib/format/text";

/** 2 -> "2nd", 3 -> "3rd", 11 -> "11th". */
export function ordinal(n: number): string {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  return `${n}${({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[n % 10] ?? "th"}`;
}

/** The chat's 1-based place in the hub's GPU queue; 0 when it runs or is not waiting. */
export function queuePosition(gpu: GPUState | undefined, sessionId: string): number {
  return gpu?.queue.find((job) => job.session_id === sessionId)?.position ?? 0;
}

/** A chat that has not started: its words or its routing are still on the way. */
export const isWaiting = (session: Pick<Session, "status">) =>
  session.status === "transcribing" || session.status === "routing";

/** A chat that failed before its first turn and can be retried. */
export const isFailed = (session: Pick<Session, "status" | "pending">) =>
  session.status === "failed" && !!session.pending;

/** Whether the composer must stay shut: the agent has not been launched. */
export const notStarted = (session: Pick<Session, "status" | "pending">) =>
  isWaiting(session) || isFailed(session);

/**
 * What a not-yet-started chat says: "Transcribing…", "Routing…", with " (2nd in queue)" while it
 * waits behind others, or its capitalized error once it failed. "" for chats that run.
 */
export function pendingLabel(
  session: Pick<Session, "id" | "status" | "pending">,
  gpu: GPUState | undefined,
): string {
  if (isFailed(session)) return capitalize(session.pending?.error ?? "Could not start");
  if (!isWaiting(session)) return "";
  const word = session.status === "transcribing" ? "Transcribing…" : "Routing…";
  const place = queuePosition(gpu, session.id);
  return place >= 2 ? `${word} (${ordinal(place)} in queue)` : word;
}

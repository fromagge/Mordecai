// A long chat costs more and gets less sharp. These are the thresholds and the "dismissed" memory.

/** Context size at which the long-chat banner and the amber meter appear. */
export const LONG_CHAT_TOKENS = 150_000;
/** Below this the meter stays neutral; between this and LONG_CHAT_TOKENS it is just a touch stronger. */
export const WATCH_TOKENS = 120_000;
/** A dismissed banner comes back once the chat has grown this much further. */
export const REMIND_AFTER_TOKENS = 100_000;
/** The meter ring is full at this size. */
export const METER_FULL_TOKENS = 200_000;

const dismissKey = (id: string) => `chat.longDismissed.${id}`;

/** "142k", "1.2M"; small counts are written out. */
export function formatTokens(tokens: number): string {
  if (tokens < 1000) return String(Math.max(0, Math.round(tokens)));
  if (tokens < 1_000_000) return `${Math.round(tokens / 1000)}k`;
  return `${(tokens / 1_000_000).toFixed(1)}M`;
}

export type MeterTone = "calm" | "watch" | "long";
export function meterTone(tokens: number): MeterTone {
  return tokens >= LONG_CHAT_TOKENS ? "long" : tokens >= WATCH_TOKENS ? "watch" : "calm";
}

/** The context size at which this chat's banner was dismissed, or 0. */
export function dismissedAt(id: string): number {
  try {
    return Number(localStorage.getItem(dismissKey(id))) || 0;
  } catch {
    return 0;
  }
}
export function dismissLongChat(id: string, tokens: number) {
  try {
    localStorage.setItem(dismissKey(id), String(tokens));
  } catch {}
}

/** Whether the long-chat banner is due, given the chat's size and when it was last dismissed. */
export function longChatDue(tokens: number, dismissed: number): boolean {
  if (tokens < LONG_CHAT_TOKENS) return false;
  return !dismissed || tokens >= dismissed + REMIND_AFTER_TOKENS;
}

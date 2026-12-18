export function fmtDuration(ms?: number) {
  if (ms == null) return "";
  const count = ms / 1000;
  return count < 60
    ? `${count.toFixed(1)}s`
    : `${Math.floor(count / 60)}m ${Math.round(count % 60)}s`;
}
export const fmtMinutes = (seconds: number) => `${Math.max(1, Math.round(seconds / 60))} min`;
export const fmtTokens = (count?: number) =>
  count == null ? "" : count >= 1000 ? `${(count / 1000).toFixed(1)}k` : String(count);
export const cleanVersion = (text?: string) =>
  !text || text.toLowerCase() === "unknown" ? "" : text;
export function fmtShort(ms?: number): string {
  if (ms == null) return "";
  if (ms < 1000) return `${Math.max(0, Math.round(ms))}ms`;
  const roundItem = Math.round(ms / 1000);
  return roundItem < 60 ? `${roundItem}s` : `${Math.floor(roundItem / 60)}m ${roundItem % 60}s`;
}

export const agentName = (text: string) =>
  (({ codex: "Codex", claude: "Claude", copilot: "Copilot" }) as Record<string, string>)[text] ??
  text;
export const isRecord = (data: unknown): data is Record<string, any> =>
  typeof data === "object" && data !== null && !Array.isArray(data);
export const str = (data: unknown): string | undefined =>
  typeof data === "string" ? data : undefined;
export const num = (data: unknown): number | undefined =>
  typeof data === "number" && Number.isFinite(data) ? data : undefined;
export function stamp(record: Record<string, any>): number | undefined {
  const timestampItem = record.timestamp;
  if (typeof timestampItem === "number" && Number.isFinite(timestampItem))
    return timestampItem > 1e12 ? timestampItem : timestampItem * 1000;
  if (typeof timestampItem !== "string" || !timestampItem) return undefined;
  const parseItem = Date.parse(timestampItem);
  return Number.isNaN(parseItem) ? undefined : parseItem;
}
export function safeJson(data: unknown): string {
  try {
    return (
      JSON.stringify(
        data,
        (_k, value) =>
          typeof value === "string" && value.length > 2000 ? value.slice(0, 2000) + "…" : value,
        2,
      ) ?? String(data)
    );
  } catch {
    return String(data);
  }
}
export function resultText(data: unknown): string {
  if (typeof data === "string") return data;
  if (Array.isArray(data))
    return data
      .map((value) =>
        typeof value === "string"
          ? value
          : isRecord(value) && typeof value.text === "string"
            ? value.text
            : value == null
              ? ""
              : safeJson(value),
      )
      .join("\n");
  return data == null ? "" : safeJson(data);
}
export function hidden(record: Record<string, any>): boolean {
  if (
    record.type === "rate_limit_event" ||
    record.type === "stream_event" ||
    record.type === "stream_delta" ||
    record.type === "tool_output_delta"
  )
    return true;
  return (
    record.type === "system" &&
    (record.subtype === "thinking_tokens" || record.subtype === "commands_changed")
  );
}
export function plainText(record: Record<string, any>): string {
  return String(record.text ?? record.data ?? record.message ?? record.line ?? safeJson(record));
}
// System events that carry nothing worth a transcript row (hook lifecycle, CLI bookkeeping).
export const QUIET_SYSTEM = new Set([
  "hook_started",
  "hook_progress",
  "commands_changed",
  "status",
  // Background task chatter: start and finish get a note, the rest is noise.
  "task_progress",
  "task_updated",
  "background_tasks_changed",
  "permission_check_status",
]);
export function relPath(path: string | undefined, cwd?: string): string | undefined {
  if (!path || !cwd) return path;
  const base = cwd.replace(/\/+$/, "");
  return base && path.startsWith(base + "/") ? path.slice(base.length + 1) : path;
}

import { type ToolDisplay, type ToolCall } from "@/types/trace";
import { isRecord, str, relPath, safeJson } from "./traceUtil";

export function parseDisplay(data: unknown): ToolDisplay | undefined {
  if (!isRecord(data) || typeof data.title !== "string" || !data.title.trim()) return undefined;
  const toolDisplay: ToolDisplay = { service: str(data.service) || "tool", title: data.title };
  if (str(data.detail)) toolDisplay.detail = data.detail;
  if (str(data.server)) toolDisplay.server = data.server;
  if (data.muted === true) toolDisplay.muted = true;
  return toolDisplay;
}
const SUMMARY_KEYS = [
  "command",
  "file_path",
  "path",
  "pattern",
  "url",
  "query",
  "subject",
  "description",
  "prompt",
];
export function summarizeTool(
  data: { name: string; input: Record<string, any> },
  cwd?: string,
): string {
  const i = isRecord(data.input) ? data.input : {};
  if (typeof i.file_path === "string" && i.file_path)
    return relPath(i.file_path, cwd)!.slice(0, 160);
  if (data.name === "ApplyPatch" && typeof i.patch === "string")
    return [...i.patch.matchAll(/^\*\*\* (?:Update|Add|Delete) File: (.+)$/gm)]
      .map((regExpExecArray) => relPath(regExpExecArray[1], cwd))
      .join(", ")
      .slice(0, 160);
  if (data.name === "TodoWrite" && Array.isArray(i.todos)) return `${i.todos.length} items`;
  for (const text of SUMMARY_KEYS)
    if (typeof i[text] === "string" && i[text]) return i[text].split("\n")[0].slice(0, 160);
  const parts: string[] = [];
  for (const [key, value] of Object.entries(i)) {
    if (value == null || typeof value === "object" || key.startsWith("__")) continue;
    parts.push(`${key}=${String(value)}`);
  }
  if (parts.length) return parts.join(" ").slice(0, 160);
  return Object.keys(i).length ? safeJson(i).replace(/\s+/g, " ").slice(0, 120) : "";
}
const FALLBACK_SERVICE: Record<string, string> = {
  Bash: "shell",
  Read: "file",
  Edit: "edit",
  MultiEdit: "edit",
  Write: "edit",
  ApplyPatch: "edit",
  Grep: "search",
  Glob: "search",
  WebFetch: "web",
  WebSearch: "web",
  Task: "agent",
  Agent: "agent",
  TodoWrite: "plan",
  AskUser: "agent",
  AskUserQuestion: "agent",
};
export function toolLabel(
  pick: Pick<ToolCall, "name" | "input" | "display">,
  cwd?: string,
): ToolDisplay {
  const displayItem = pick.display;
  if (displayItem)
    return {
      ...displayItem,
      detail: displayItem.detail ? relPath(displayItem.detail, cwd) : displayItem.detail,
    };
  const mcp = pick.name.startsWith("mcp__") ? pick.name.slice(5).split("__") : null;
  if (mcp && mcp.length >= 2)
    return {
      service: "mcp",
      server: mcp[0],
      title: mcp.slice(1).join(" "),
      detail: summarizeTool(pick, cwd),
    };
  return {
    service: FALLBACK_SERVICE[pick.name] ?? "tool",
    title: pick.name,
    detail: summarizeTool(pick, cwd),
  };
}
export function toolDuration(pick: Pick<ToolCall, "startedAt" | "endedAt">): number | undefined {
  return pick.startedAt != null && pick.endedAt != null && pick.endedAt >= pick.startedAt
    ? pick.endedAt - pick.startedAt
    : undefined;
}

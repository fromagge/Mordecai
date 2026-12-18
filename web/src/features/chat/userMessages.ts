import { isRecord, str } from "./traceUtil";

// The hub appends this (then one path per line) to a message with files
// attached; the agent needs it, the user's bubble shows file chips instead.
export const ATTACHED_FILES_NOTE =
  "Attached files (saved on this machine; open them with your tools):";
export function stripFilesNote(text: string): string {
  const i = text.indexOf(ATTACHED_FILES_NOTE);
  return i < 0 ? text : text.slice(0, i).trimEnd();
}
// The hub puts notes from other tabs in front of a message inside this tag; the agent needs
// them, the user's bubble shows only what they typed (the notes render as their own row). A
// long chat's "hand off or split" nudge comes as a second block.
const CONTEXT_RE = /^(\s*<switchboard-context>[\s\S]*?<\/switchboard-context>\s*)+/;
export function stripContext(text: string): string {
  return text.replace(CONTEXT_RE, "");
}
// When a chat's agent hits its usage limit the hub resends the last request to the backup agent
// behind this note. The failed turn already shows the limit, so the resend gets no bubble.
const HANDOFF_RE = /^\u21aa [^\n]* hit its usage limit[^\n]*\n\n/;
export function isHandoffResend(text: string): boolean {
  return HANDOFF_RE.test(text);
}
export function stripHandoff(text: string): string {
  return text.replace(HANDOFF_RE, "");
}
export function userText(value: any): string | null {
  if (value?.type !== "user" || value.parent_tool_use_id) return null;
  const contentItem = value.message?.content;
  if (typeof contentItem === "string")
    return stripHandoff(stripFilesNote(stripContext(contentItem)));
  const joinItem = (Array.isArray(contentItem) ? contentItem : [])
    .filter((value: any) => value?.type === "text")
    .map((value: any) => value.text)
    .join("\n");
  return joinItem ? stripHandoff(stripFilesNote(stripContext(joinItem))) : null;
}
export function userImages(value: any): string[] {
  if (value?.type !== "user" || value.parent_tool_use_id) return [];
  return imageParts(value.message?.content);
}
export function imageParts(content: unknown): string[] {
  const out: string[] = [];
  for (const value of Array.isArray(content) ? content : []) {
    if (!isRecord(value) || value.type !== "image" || !isRecord(value.source)) continue;
    const src = value.source;
    if (src.type === "stored" && typeof src.id === "string") out.push(`/api/images/${src.id}`);
    else if (src.type === "base64" && typeof src.data === "string")
      out.push(`data:${str(src.media_type) ?? "image/png"};base64,${src.data}`);
  }
  return out;
}

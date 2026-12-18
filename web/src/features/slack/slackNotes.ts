import type { SlackNote } from "@/types";

/** Opens a project's Slack tab on a conversation, or a thread in it (SlackPage picks this up). */
export function openSlackAt(projectId: string, channel: string, ts?: string, thread?: string) {
  try {
    sessionStorage.setItem(`sw.slack.open.${projectId}`, JSON.stringify({ channel, ts, thread }));
  } catch {}
  window.dispatchEvent(
    new CustomEvent("sw:slack-open", { detail: { projectId, channel, ts, thread } }),
  );
}

/** What a Slack notification says it is, like Slack's own: who, what, and where. */
export function slackNoteTitle(slackNote: SlackNote): string {
  const who = slackNote.user_name ?? "Someone";
  const where =
    slackNote.channel_kind === "im"
      ? ""
      : slackNote.channel_name
        ? ` in ${slackNote.channel_kind === "mpim" ? slackNote.channel_name : `#${slackNote.channel_name}`}`
        : "";
  if (slackNote.kind === "thread")
    return slackNote.user_name
      ? `${who} replied in a thread${where}`
      : "New replies in your threads";
  if (slackNote.kind === "mention")
    return `${who} mentioned you${slackNote.in_thread ? " in a thread" : ""}${where}`;
  if (slackNote.kind === "keyword") return `${who} said one of your keywords${where}`;
  return `${who}${where}`;
}

/** The same notification split for a compact row: who, and the muted place/kind after them. */
export function slackNoteParts(slackNote: SlackNote): { who: string; where: string } {
  const place = slackNote.channel_name
    ? slackNote.channel_kind === "mpim"
      ? slackNote.channel_name
      : `#${slackNote.channel_name}`
    : "";
  const inPlace = place ? `in ${place}` : "";
  if (slackNote.kind === "thread" && !slackNote.user_name)
    return { who: "New replies", where: "in your threads" };
  const who = slackNote.user_name ?? "Someone";
  if (slackNote.channel_kind === "im" || slackNote.kind === "dm") return { who, where: "DM" };
  const lead =
    slackNote.kind === "thread"
      ? "thread"
      : slackNote.kind === "mention"
        ? slackNote.in_thread
          ? "mentioned you in thread"
          : "mentioned you"
        : slackNote.kind === "keyword"
          ? "keyword"
          : "";
  return { who, where: [lead, inPlace].filter(Boolean).join(" ") };
}

import { type SlackChannel, type SlackPerson } from "@/types/slackConversation";

// Nodes name group DMs after their members; older nodes still send Slack's "mpdm-a--b-1" handle.
export const mpimName = (slackChannel: SlackChannel) =>
  slackChannel.kind === "mpim" && slackChannel.name.startsWith("mpdm-")
    ? slackChannel.name
        .replace(/^mpdm-/, "")
        .replace(/-\d+$/, "")
        .split("--")
        .join(", ")
    : slackChannel.name;
export const activity = (value: SlackChannel & { updated?: number }) =>
  value.latest && Number(value.latest) > 0 ? Number(value.latest) * 1000 : (value.updated ?? 0);
export const recentFirst = (list: SlackChannel[]) =>
  [...list]
    .filter((slackChannel) => activity(slackChannel) > 0)
    .sort((first, second) => activity(second) - activity(first));
export const where = (slackChannel?: SlackChannel, fallback = "Slack") =>
  slackChannel
    ? slackChannel.kind === "im"
      ? slackChannel.name
      : `#${mpimName(slackChannel)}`
    : fallback;
export const personName = (slackPerson: SlackPerson) => slackPerson.real_name || slackPerson.name;

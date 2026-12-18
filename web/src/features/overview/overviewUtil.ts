import type { JiraIssueSummary } from "@/types";
import type { NewChatPreset } from "@/types/store";

export const chatPromptFromIssue = (
  i: Pick<JiraIssueSummary, "key" | "summary"> & { url?: string },
) => `Work on Jira issue ${i.key}: ${i.summary}${i.url ? `\n${i.url}` : ""}`;

export const chatContextFromIssue = (
  i: Pick<JiraIssueSummary, "key" | "summary"> & { url?: string },
  text?: string,
): NonNullable<NewChatPreset["context"]> => ({
  label: i.key,
  text: text || chatPromptFromIssue(i),
  icon: "jira",
});

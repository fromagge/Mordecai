import type { JiraIssue } from "@/types";
import { StatusLozenge } from "./index";

export const DEFAULT_JQL =
  "assignee = currentUser() AND resolution = Unresolved ORDER BY updated DESC";
export const statusClass = (cat: string) =>
  cat === "done"
    ? "border-emerald-800 text-emerald-300"
    : cat === "indeterminate"
      ? "border-sky-800 text-sky-300"
      : "border-zinc-700 text-zinc-400";
export const StatusPill = StatusLozenge;
export function chatPrompt(
  i: Pick<JiraIssue, "key" | "summary" | "description" | "description_md">,
) {
  return `Work on Jira issue ${i.key}: ${i.summary}\n\n${i.description_md ?? i.description ?? ""}`
    .trim()
    .slice(0, 4000);
}
export const filters: Record<string, string> = {
  "My open issues": DEFAULT_JQL,
  "Recently updated": "updated >= -7d ORDER BY updated DESC",
  "Current sprint": "sprint in openSprints() ORDER BY rank ASC",
  "Done recently": "statusCategory = Done AND updated >= -7d ORDER BY updated DESC",
};
export function Group({ name, children }: { name: string; children: React.ReactNode }) {
  return (
    <>
      {name && (
        <tr>
          <td colSpan={9} className="bg-zinc-900/80 px-3 py-2 font-semibold text-zinc-300">
            {name}
          </td>
        </tr>
      )}
      {children}
    </>
  );
}

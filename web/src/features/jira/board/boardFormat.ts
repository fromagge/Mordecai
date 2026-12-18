import { statusCategory } from "@/features/jira";
import { type Filters, type BoardIssue, type Epic } from "@/types/jiraBoard";

export const NOBODY = "—";
export const NO_EPIC = "—";
export const EMPTY: Filters = { q: "", people: [], epics: [], types: [], labels: [], versions: [] };
export const pts = (list: BoardIssue[]) => list.reduce((total, i) => total + (i.points ?? 0), 0);
export const daysLeft = (end?: string) =>
  end ? Math.ceil((Date.parse(end) - Date.now()) / 86400000) : undefined;
export const person = (i: BoardIssue) => i.issue.assignee || NOBODY;
export const cat = (i: BoardIssue) => statusCategory(i.issue.status_category, i.issue.status);
export const shortDate = (text?: string) =>
  text ? new Date(text).toLocaleDateString([], { day: "numeric", month: "short" }) : "";
const EPIC_FALLBACK = [
  "#8777d9",
  "#2684ff",
  "#57d9a3",
  "#ff7452",
  "#ffc400",
  "#00c7e6",
  "#6554c0",
  "#ff991f",
];
export const epicColor = (epic: Epic) =>
  epic.color ||
  EPIC_FALLBACK[
    Array.from(epic.key).reduce((total, text) => (total * 31 + text.charCodeAt(0)) >>> 0, 0) %
      EPIC_FALLBACK.length
  ];
export function matches(i: BoardIssue, filters: Filters) {
  // Every word must match somewhere: key, title, epic, assignee, status, type, labels or versions.
  const words = filters.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length) {
    const hay = [
      i.issue.key,
      i.issue.summary,
      i.epic?.name,
      i.epic?.key,
      i.issue.assignee || "unassigned",
      i.issue.status,
      i.issue.type,
      ...(i.issue.labels ?? []),
      ...(i.versions ?? []),
      i.flagged ? "flagged" : "",
    ]
      .join(" ")
      .toLowerCase();
    if (!words.every((word) => hay.includes(word))) return false;
  }
  if (filters.people.length && !filters.people.includes(person(i))) return false;
  if (filters.epics.length && !filters.epics.includes(i.epic?.key ?? NO_EPIC)) return false;
  if (filters.types.length && !filters.types.includes(i.issue.type ?? "")) return false;
  if (
    filters.labels.length &&
    !(i.issue.labels ?? []).some((text) => filters.labels.includes(text))
  )
    return false;
  if (
    filters.versions.length &&
    !(i.versions ?? []).some((text) => filters.versions.includes(text))
  )
    return false;
  return true;
}
export const filtering = (filters: Filters) =>
  !!(
    filters.q.trim() ||
    filters.people.length ||
    filters.epics.length ||
    filters.types.length ||
    filters.labels.length ||
    filters.versions.length
  );

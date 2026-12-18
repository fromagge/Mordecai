import { useIssueType } from "./cache";
import { ChevronDown, UserRound } from "lucide-react";
import { cn } from "@/lib/util";
import type { JiraTransition } from "@/types";

export function issueType(type = "") {
  const toLowerCaseItem = type.toLowerCase();
  return toLowerCaseItem.includes("sub")
    ? "subtask"
    : toLowerCaseItem.includes("story")
      ? "story"
      : toLowerCaseItem.includes("bug")
        ? "bug"
        : toLowerCaseItem.includes("epic")
          ? "epic"
          : toLowerCaseItem.includes("task")
            ? "task"
            : "other";
}
export function IssueTypeIcon({
  type,
  projectId,
  issueKey,
}: {
  type?: string;
  projectId?: string;
  issueKey?: string;
}) {
  const cached = useIssueType(projectId, issueKey);
  type = type || cached;
  const kind = issueType(type);
  const color = {
    story: "#63ba3c",
    bug: "#e5493a",
    task: "#4bade8",
    epic: "#a777e5",
    subtask: "#65b9e8",
    other: "#8c9bab",
  }[kind];
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      role="img"
      aria-label={type || "Issue"}
      className="inline-block shrink-0"
    >
      <title>{type || "Issue"}</title>
      <rect width="16" height="16" rx="3" fill={color} />
      {kind === "story" ? (
        <path d="M5 3h6v10L8 11l-3 2z" fill="white" />
      ) : kind === "bug" ? (
        <>
          <circle cx="8" cy="8" r="4.5" fill="white" />
          <circle cx="8" cy="8" r="2" fill={color} />
        </>
      ) : kind === "epic" ? (
        <path d="M8 2 4 9h4l-1 5 5-8H8z" fill="white" />
      ) : kind === "subtask" ? (
        <>
          <path d="M3 3h7v7H3zM6 6h7v7H6z" stroke="white" strokeWidth="1.5" fill={color} />
        </>
      ) : kind === "task" ? (
        <path d="m4 8 3 3 5-6" fill="none" stroke="white" strokeWidth="2" />
      ) : (
        <path d="m8 3 5 5-5 5-5-5z" fill="white" />
      )}
    </svg>
  );
}
export function PriorityIcon({ priority = "" }: { priority?: string }) {
  const toLowerCaseItem = priority.toLowerCase(),
    down = toLowerCaseItem.includes("low"),
    double = toLowerCaseItem.includes("highest") || toLowerCaseItem.includes("lowest"),
    medium = toLowerCaseItem.includes("medium");
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      role="img"
      aria-label={priority || "No priority"}
      className="inline-block shrink-0"
      style={{
        color: medium ? "#e8a23e" : down ? "#5eaeef" : toLowerCaseItem ? "#ef6859" : "#71717a",
      }}
    >
      <title>{priority || "No priority"}</title>
      <g
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {medium ? (
          <path d="M4 6h8M4 10h8" />
        ) : toLowerCaseItem ? (
          <g transform={down ? "rotate(180 8 8)" : undefined}>
            <path d="m4 9 4-4 4 4" />
            {double && <path d="m4 13 4-4 4 4" />}
          </g>
        ) : (
          <path d="M4 8h8" />
        )}
      </g>
    </svg>
  );
}
export function statusCategory(category?: string, status = "") {
  const toLowerCaseItem = (category || status).toLowerCase();
  return /^(done|complete|completed|closed|resolved|released)$/.test(toLowerCaseItem)
    ? "done"
    : /indeterminate|progress|review|testing|qa/.test(toLowerCaseItem)
      ? "indeterminate"
      : "new";
}
export function StatusLozenge({
  status = "Unknown",
  category,
  caret = false,
  className,
}: {
  status?: string;
  category?: string;
  caret?: boolean;
  className?: string;
}) {
  const statusCategoryItem = statusCategory(category, status);
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 " +
          "whitespace-nowrap rounded-sm px-1.5 py-0.5 text-2xs " +
          "font-bold uppercase tracking-wide",
        statusCategoryItem === "done"
          ? "bg-emerald-400/15 text-emerald-300"
          : statusCategoryItem === "indeterminate"
            ? "bg-blue-400/20 text-blue-200"
            : "bg-zinc-700/70 text-zinc-300",
        className,
      )}
    >
      {status}
      {caret && <ChevronDown size={12} />}
    </span>
  );
}
const colors = ["#6d5ca5", "#2d7380", "#9b554d", "#49724c", "#906c37", "#4e6bab"];
export function Avatar({ name, size = 24 }: { name?: string; size?: 16 | 24 | 32 }) {
  const hash = Array.from(name || "").reduce(
    (total, text) => (total * 31 + text.charCodeAt(0)) >>> 0,
    0,
  );
  return (
    <span
      title={name || "Unassigned"}
      aria-label={name || "Unassigned"}
      className={
        "inline-flex shrink-0 items-center justify-center " +
        "rounded-full font-semibold text-white"
      }
      style={{
        width: size,
        height: size,
        fontSize: size / 2.6,
        background: name ? colors[hash % colors.length] : "#52525b",
      }}
    >
      {name ? (
        name
          .split(/\s+/)
          .slice(0, 2)
          .map((text) => text[0])
          .join("")
          .toUpperCase()
      ) : (
        <UserRound size={size * 0.65} />
      )}
    </span>
  );
}
export function IssueKey({
  issueKey,
  type,
  projectId,
}: {
  issueKey: string;
  type?: string;
  projectId?: string;
}) {
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
      <IssueTypeIcon type={type} issueKey={issueKey} projectId={projectId} />
      <span className="font-mono text-xs">{issueKey}</span>
    </span>
  );
}
export function boardTransition(transitions: JiraTransition[], status: string) {
  return transitions.find(
    (transition) => transition.to?.name.toLowerCase() === status.toLowerCase(),
  );
}
export function issueChatPrompt(i: {
  key: string;
  summary: string;
  description?: string;
  description_md?: string;
  url?: string;
}) {
  return (
    `Work on Jira issue ${i.key}: ${i.summary}${i.url ? `\n${i.url}` : ""}` +
    `\n\n${i.description_md || i.description || ""}`
  )
    .trim()
    .slice(0, 4000);
}

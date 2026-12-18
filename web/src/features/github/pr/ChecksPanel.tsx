import { useState, type ReactNode } from "react";
import { Ban, CheckCircle2, ChevronDown, ChevronRight, User, Clock, XCircle } from "lucide-react";
import { cn } from "@/lib/util";
import { capitalize } from "@/lib/format/text";

export const PASS = ["SUCCESS", "SKIPPED", "NEUTRAL"];
export const WAIT = ["PENDING", "IN_PROGRESS", "QUEUED", "EXPECTED", "WAITING", "REQUESTED"];
export function Circle({
  tone,
  children,
}: {
  tone: "ok" | "bad" | "wait" | "none";
  children: ReactNode;
}) {
  const bg =
    tone === "ok"
      ? "bg-[#238636]"
      : tone === "bad"
        ? "bg-[#da3633]"
        : tone === "wait"
          ? "bg-[#9e6a03]"
          : "bg-[#656c76]";
  return (
    <span className={cn("flex h-6 w-6 items-center justify-center rounded-full text-white", bg)}>
      {children}
    </span>
  );
}
// GitHub's checks ring: one arc per outcome, in proportion.
export function Donut({
  ok,
  bad,
  wait,
  rest,
}: {
  ok: number;
  bad: number;
  wait: number;
  rest: number;
}) {
  const total = ok + bad + wait + rest || 1,
    count = 9,
    countItem = 2 * Math.PI * count;
  let at = 0;
  const arcs = (
    [
      [ok, "#3fb950"],
      [bad, "#f85149"],
      [wait, "#d29922"],
      [rest, "#656c76"],
    ] as const
  )
    .filter(([count]) => count > 0)
    .map(([keyItem, color]) => {
      const len = (keyItem / total) * countItem,
        el = (
          <circle
            key={color}
            cx="12"
            cy="12"
            r={count}
            fill="none"
            stroke={color}
            strokeWidth="3"
            strokeDasharray={`${Math.max(len - 1.2, 0.5)} ${countItem}`}
            strokeDashoffset={-at}
          />
        );
      at += len;
      return el;
    });
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" className="-rotate-90" aria-hidden>
      {arcs}
    </svg>
  );
}
export function MergeRow({
  icon,
  title,
  detail,
  sub,
  action,
  children,
  startOpen = false,
}: {
  icon: ReactNode;
  title: string;
  detail?: ReactNode;
  sub?: ReactNode;
  action?: ReactNode;
  children?: ReactNode;
  startOpen?: boolean;
}) {
  const [open, setOpen] = useState(startOpen);
  return (
    <div>
      <div className="flex items-start gap-3 px-4 py-3 max-md:px-3">
        <span className="mt-0.5 shrink-0">{icon}</span>
        <div className="min-w-0 flex-1">
          <div className="text-base font-semibold text-[var(--gh-fg)]">{title}</div>
          {detail && (
            <div className="text-xs leading-[1.125rem] text-[var(--gh-muted)]">{detail}</div>
          )}
        </div>
        {action}
        {children && (
          <button
            className={
              "flex h-7 w-7 shrink-0 items-center justify-center rounded-md " +
              "text-[var(--gh-muted)] hover:bg-white/[0.06]"
            }
            aria-label={open ? `Hide details: ${title}` : `Show details: ${title}`}
            aria-expanded={open}
            onClick={() => setOpen(!open)}
          >
            <ChevronDown size={16} className={cn("transition-transform", open && "rotate-180")} />
          </button>
        )}
      </div>
      {sub}
      {open && children}
    </div>
  );
}
export function SubRow({ label, children }: { label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="border-t border-[var(--gh-border)] bg-[var(--gh-inset)] px-4">
      <button
        className={
          "flex items-center gap-1.5 py-2 text-xs text-[var(--gh-muted)] " +
          "hover:text-[var(--gh-fg)]"
        }
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <User size={13} />
        {label}
        <ChevronRight size={13} className={cn("transition-transform", open && "rotate-90")} />
      </button>
      {open && <ul className="pb-2">{children}</ul>}
    </div>
  );
}
const checkText = (data: { state: string; duration: number }) => {
  const roundItem = Math.round(data.duration);
  return data.state === "SUCCESS"
    ? roundItem
      ? `Successful in ${roundItem}s`
      : "Successful"
    : WAIT.includes(data.state)
      ? "Waiting for status to be reported"
      : data.state === "SKIPPED"
        ? "Skipped"
        : data.state === "NEUTRAL"
          ? "Neutral"
          : roundItem
            ? `Failing after ${roundItem}s`
            : "Failed";
};
export function CheckGroup({
  name,
  list,
  startOpen,
}: {
  name: string;
  list: { name: string; state: string; url: string; duration: number }[];
  startOpen: boolean;
}) {
  const [open, setOpen] = useState(startOpen);
  return (
    <div className="py-1">
      <button
        className={
          "flex items-center gap-1 py-1 text-xs " +
          "text-[var(--gh-muted)] hover:text-[var(--gh-fg)]"
        }
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {list.length} {name} check{list.length === 1 ? "" : "s"}
        <ChevronDown size={13} className={cn("transition-transform", !open && "-rotate-90")} />
      </button>
      {open && (
        <ul className="divide-y divide-[var(--gh-muted-border)]">
          {list.map((data, i) => (
            <li key={i} className="flex items-center gap-2 py-1.5 text-xs">
              <span className="flex w-4 shrink-0 justify-center">
                {data.state === "SUCCESS" ? (
                  <CheckCircle2 size={14} className="text-[var(--gh-open)]" />
                ) : data.state === "SKIPPED" ? (
                  <Ban size={13} className="text-[var(--gh-muted)]" />
                ) : data.state === "NEUTRAL" ? (
                  <span className="h-2.5 w-2.5 rounded-sm bg-[var(--gh-muted)]" />
                ) : WAIT.includes(data.state) ? (
                  <span className="h-2 w-2 rounded-full bg-[#d29922]" />
                ) : (
                  <XCircle size={14} className="text-[var(--gh-closed)]" />
                )}
              </span>
              <strong className="min-w-0 shrink truncate font-semibold text-[var(--gh-fg)]">
                {data.name}
              </strong>
              <span className="min-w-0 flex-1 truncate text-[var(--gh-muted)]">
                {checkText(data)}
              </span>
              {data.url && (
                <a
                  className="gh-link shrink-0"
                  href={data.url}
                  target="_blank"
                  rel="noreferrer"
                  aria-label={`Details for ${data.name}`}
                >
                  Details
                </a>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
export function CheckSuite({
  name,
  list,
  startOpen,
}: {
  name: string;
  list: {
    name: string;
    state: string;
    url: string;
    duration: number;
    suite?: string;
    event?: string;
  }[];
  startOpen: boolean;
}) {
  const [open, setOpen] = useState(startOpen);
  const bad = list.filter(
    (data) => !PASS.includes(data.state) && !WAIT.includes(data.state),
  ).length;
  return (
    <div>
      <button
        className={
          "flex min-h-[3rem] w-full items-center gap-3 px-4 py-2 text-left " +
          "hover:bg-[var(--gh-subtle)]"
        }
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <ChevronRight
          size={16}
          className={cn(
            "shrink-0 text-[var(--gh-muted)] transition-transform",
            open && "rotate-90",
          )}
        />
        <span className="min-w-0 flex-1">
          <strong className="block truncate text-base font-semibold text-[var(--gh-fg)]">
            {name}
          </strong>
          {list[0]?.event && (
            <span className="block text-xs text-[var(--gh-muted)]">On: {list[0].event}</span>
          )}
        </span>
        <span className="shrink-0 text-xs text-[var(--gh-muted)]">
          {bad ? `${bad} failing · ` : ""}
          {list.length} job{list.length === 1 ? "" : "s"}
        </span>
      </button>
      {open && (
        <ul className="pb-2">
          {list.map((data, i) => (
            <li key={i} className="flex min-h-[2.25rem] items-center gap-2 pl-11 pr-4 text-base">
              {data.state === "SUCCESS" ? (
                <CheckCircle2 size={16} className="shrink-0 text-[var(--gh-open)]" />
              ) : data.state === "SKIPPED" ? (
                <Ban size={16} className="shrink-0 text-[var(--gh-muted)]" />
              ) : WAIT.includes(data.state) ? (
                <Clock size={16} className="shrink-0 text-[#d29922]" />
              ) : (
                <XCircle size={16} className="shrink-0 text-[var(--gh-closed)]" />
              )}
              <span className="min-w-0 flex-1 truncate text-[var(--gh-fg)]">
                {data.suite ? data.name : data.name.split(" / ").slice(1).join(" / ") || data.name}
              </span>
              <span className="shrink-0 text-xs text-[var(--gh-muted)]">
                {data.state === "SKIPPED"
                  ? "Skipped"
                  : data.duration > 0
                    ? `${Math.round(data.duration)}s`
                    : capitalize(data.state.toLowerCase().replaceAll("_", " "))}
              </span>
              {data.url && (
                <a
                  className="gh-link shrink-0 text-xs"
                  aria-label={`Details for ${data.name}`}
                  href={data.url}
                  target="_blank"
                  rel="noreferrer"
                >
                  Details
                </a>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

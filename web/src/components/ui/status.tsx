import { StatusLozenge } from "@/features/jira/index";
import type { Outcome, RunStatus } from "@/types";
import { cn } from "@/lib/util";
import { capitalize } from "@/lib/format/text";

export const statusLabel: Record<RunStatus, string> = {
  running: "Running",
  idle: "Idle",
  sleeping: "Sleeping",
  exited: "Exited",
  tui: "In TUI",
  transcribing: "Transcribing…",
  routing: "Routing…",
  failed: "Failed",
};
const waiting = (status: RunStatus) => status === "transcribing" || status === "routing";
export const backgroundLabel = (count: number) =>
  `${count} background job${count === 1 ? "" : "s"}`;
export function StatusDot({
  status,
  background = 0,
  className,
  label: given,
}: {
  status: RunStatus;
  background?: number;
  className?: string;
  /** Replaces the status word, e.g. "Transcribing… (2nd in queue)". */
  label?: string;
}) {
  const busy = status === "idle" && background > 0;
  const label = given ?? (busy ? `${backgroundLabel(background)} running` : statusLabel[status]);
  return (
    <span
      title={label}
      aria-label={label}
      className={cn("relative inline-flex h-2 w-2 shrink-0 items-center justify-center", className)}
    >
      {status === "running" && (
        <span className="absolute inset-0 animate-ping rounded-full bg-warn/50" />
      )}
      <span
        className={cn(
          "relative h-1.5 w-1.5 rounded-full",
          status === "running"
            ? "bg-warn"
            : busy
              ? "animate-pulse bg-info [animation-duration:2.5s]"
              : waiting(status)
                ? "animate-pulse bg-info"
                : status === "failed"
                  ? "bg-err"
                  : status === "idle"
                    ? "bg-ok"
                    : status === "tui"
                      ? "bg-accent"
                      : "border border-line-strong bg-transparent",
        )}
      />
    </span>
  );
}
export function Count({
  count: count,
  tone = "muted",
  title,
}: {
  count: number;
  tone?: "muted" | "amber" | "sky" | "violet";
  title?: string;
}) {
  if (!count) return null;
  return (
    <span
      title={title}
      className={cn(
        "count",
        tone === "amber"
          ? "bg-warn text-canvas"
          : tone === "sky"
            ? "bg-info/90 text-canvas"
            : tone === "violet"
              ? "bg-accent/90 text-white"
              : "bg-white/[0.06] text-ink-2",
      )}
    >
      {count}
    </span>
  );
}
const outcomeStyle: Record<Outcome, string> = {
  done: "border-ok/25 bg-ok/10 text-ok",
  in_progress: "border-info/25 bg-info/10 text-info",
  blocked: "border-err/25 bg-err/10 text-err",
  abandoned: "border-line-strong bg-white/[0.04] text-ink-2",
  question: "border-warn/25 bg-warn/10 text-warn",
};
export function OutcomePill({ outcome }: { outcome?: Outcome }) {
  if (!outcome) return null;
  return (
    <span className={cn("badge border", outcomeStyle[outcome])}>
      {capitalize(outcome.replace("_", " "))}
    </span>
  );
}
export function TicketStatus({ status, className }: { status?: string; className?: string }) {
  return status ? (
    <StatusLozenge status={status} className={cn("!min-h-0 !py-0 !px-1 !text-3xs", className)} />
  ) : null;
}

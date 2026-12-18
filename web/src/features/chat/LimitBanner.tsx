import { useEffect, useState } from "react";
import { Gauge, Repeat } from "lucide-react";
import { cn } from "@/lib/util";
import { clockTime, duration } from "@/lib/format/time";
import { agentLabel } from "@/lib/format/agent";
import type { RateLimit } from "@/types/trace";

const windows: Record<string, string> = {
  five_hour: "5-hour",
  seven_day: "weekly",
  seven_day_opus: "weekly Opus",
  seven_day_sonnet: "weekly Sonnet",
};

/** One flat row under the chat header: who is answering, why, and when it switches back. */
export function LimitBanner({
  limit,
  agent,
  fallback,
  covering,
}: {
  limit: RateLimit;
  agent: string;
  fallback?: string;
  covering?: boolean;
}) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const setIntervalItem = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(setIntervalItem);
  }, []);
  const reset = limit.resetsAt ? new Date(limit.resetsAt * 1000) : undefined;
  if (reset && reset.getTime() <= now) return null;
  const used = limit.status === "rejected";
  const span = limit.window ? (windows[limit.window] ?? limit.window.replace(/_/g, " ")) : "usage";
  const at = reset
    ? (reset.toDateString() !== new Date(now).toDateString()
        ? reset.toLocaleDateString([], { weekday: "short" }) + " "
        : "") + clockTime(reset)
    : "";
  const Icon = used && fallback ? Repeat : Gauge;
  const title = covering ? (
    <>
      <b className="font-medium text-ink">{agentLabel(fallback ?? "")}</b> is covering for{" "}
      <b className="font-medium text-ink">{agentLabel(agent)}</b>
    </>
  ) : (
    <>
      <b className="font-medium text-ink">{agentLabel(agent)}</b>{" "}
      {used ? `hit its ${span} limit` : `is close to its ${span} limit`}
    </>
  );
  const detail = covering
    ? `${span} limit · switches back${at ? ` at ${at}` : " when it resets"}`
    : !used
      ? at && `resets at ${at}`
      : fallback
        ? `${agentLabel(fallback)} answers${at ? ` until ${at}` : " for now"}`
        : `messages wait${at ? ` until ${at}` : ""}`;
  return (
    <div
      role="status"
      className={cn(
        "flex items-center gap-2.5 border-b px-4 py-1.5 text-xs",
        used ? "border-warn/15 bg-warn/[0.04]" : "border-white/[0.06] bg-white/[0.02]",
      )}
    >
      <Icon size={14} className={cn("shrink-0", used ? "text-warn" : "text-ink-3")} />
      <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2">
        <span className="truncate text-ink-2">{title}</span>
        {detail && <span className="truncate text-ink-3">{detail}</span>}
      </div>
      {reset && (
        <span
          className={cn(
            "shrink-0 rounded px-1.5 py-0.5 font-mono text-2xs tabular-nums",
            used ? "bg-warn/10 text-warn" : "bg-white/[0.05] text-ink-3",
          )}
          title={`Back at ${at}`}
        >
          {duration(reset.getTime() - now)}
        </span>
      )}
    </div>
  );
}

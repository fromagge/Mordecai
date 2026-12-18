import { type ReactNode } from "react";
import { AlertTriangle } from "lucide-react";
import type { NodeInfo } from "@/types";
import { cn } from "@/lib/util";

export function ColorDot({
  color,
  className,
  square,
}: {
  color?: string;
  className?: string;
  square?: boolean;
}) {
  return (
    <span
      className={cn(
        "inline-block h-2 w-2 shrink-0",
        square ? "rounded-[3px]" : "rounded-full",
        className,
      )}
      style={{ background: color ?? "#52525b" }}
    />
  );
}
export function ProgressBar({
  done,
  total,
  className,
  label,
  tone = "bg-accent",
}: {
  done: number;
  total: number;
  className?: string;
  label?: string;
  tone?: string;
}) {
  const pct = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0;
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={total || undefined}
      aria-valuenow={total ? done : undefined}
      className={cn("h-1 overflow-hidden rounded-full bg-white/[0.06]", className)}
    >
      <div
        className={cn(
          "h-full rounded-full transition-[width] duration-500 ease-out",
          tone,
          !total && "w-1/3 animate-pulse",
        )}
        style={total ? { width: `${pct}%` } : undefined}
      />
    </div>
  );
}
export function Pill({
  tone,
  children,
  className,
  title,
}: {
  tone?: "ok" | "warn" | "err" | "info" | "accent" | "muted";
  children: ReactNode;
  className?: string;
  title?: string;
}) {
  return (
    <span title={title} className={cn("pill", tone && `pill-${tone}`, className)}>
      {children}
    </span>
  );
}
export function OnlineDot({
  online,
  title,
  className,
}: {
  online?: boolean;
  title?: string;
  className?: string;
}) {
  return (
    <span
      title={title ?? (online ? "online" : "offline")}
      aria-label={title ?? (online ? "online" : "offline")}
      className={cn(
        "inline-block h-1.5 w-1.5 shrink-0 rounded-full",
        online ? "bg-ok" : "bg-ink-4",
        className,
      )}
    />
  );
}
// The node runs an older build than the hub; it self-updates once no chat is running and no
// terminal is open.
export function NodeOutdated({
  node,
  label,
  className,
}: {
  node?: NodeInfo;
  label?: boolean;
  className?: string;
}) {
  if (!node?.online || !node.update_waiting) return null;
  const title =
    `${node.hostname || node.id} is out of date (${node.version || "unknown build"}) ` +
    "— it updates when no chat is running and no terminal is open";
  return (
    <span
      title={title}
      aria-label={title}
      className={cn(
        "flex shrink-0 items-center",
        label &&
          "gap-1.5 rounded-md border border-warn/30 bg-warn/10 px-2.5 py-1.5 text-xs text-warn",
        className,
      )}
    >
      <AlertTriangle size={label ? 13 : 11} className="text-warn" />
      {label && "Node out of date"}
    </span>
  );
}

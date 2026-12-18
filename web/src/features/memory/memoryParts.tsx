import type { Memory } from "@/types";
import { cn } from "@/lib/util";

export const sources = {
  cli: "CLI",
  generated: "Generated",
  tool: "From chat",
  user: "You",
};
export const kindTint: Record<Memory["kind"], string> = {
  rule: "text-accent-hover",
  preference: "text-pink-300",
  gotcha: "text-warn",
  procedure: "text-info",
  environment: "text-teal-300",
  reference: "text-indigo-300",
  fact: "text-ink-2",
  person: "text-ok",
};
export function Confidence({ value }: { value: number }) {
  const level = value >= 0.8 ? 3 : value >= 0.5 ? 2 : 1;
  return (
    <span
      role="img"
      aria-label={`Confidence ${Math.round(value * 100)}%`}
      title={`Confidence ${Math.round(value * 100)}%`}
      className="inline-flex items-end gap-[2px]"
    >
      {[1, 2, 3].map((i) => (
        <span
          key={i}
          className={cn("w-[3px] rounded-sm", i <= level ? "bg-zinc-400" : "bg-white/[0.1]")}
          style={{ height: 3 + i * 2 }}
        />
      ))}
    </span>
  );
}
export function Toggle({
  on,
  label,
  onChange,
}: {
  on: boolean;
  label: string;
  onChange: () => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      title={on ? "Included in chats" : "Not included"}
      onClick={onChange}
      className={cn(
        "relative h-4 w-7 shrink-0 rounded-full border transition-colors",
        on ? "border-accent/50 bg-accent/60" : "border-white/15 bg-white/[0.06]",
      )}
    >
      <span
        className={cn(
          "absolute left-0 top-[1px] h-3 w-3 rounded-full bg-white shadow transition-transform",
          on ? "translate-x-[0.8125rem]" : "translate-x-[1px]",
        )}
      />
    </button>
  );
}

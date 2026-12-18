import { cn } from "@/lib/util";
import { METER_FULL_TOKENS, formatTokens, meterTone } from "@/lib/longChat";

/** The chat's context size: a tiny ring and "142k". Neutral until 120k, amber from 150k. */
export function ContextMeter({ tokens, className }: { tokens: number; className?: string }) {
  if (!tokens) return null;
  const tone = meterTone(tokens);
  const fraction = Math.min(1, tokens / METER_FULL_TOKENS);
  const radius = 5;
  const circumference = 2 * Math.PI * radius;
  return (
    <span
      title={`Context: ${tokens.toLocaleString()} tokens. Long chats cost more and get less sharp.`}
      className={cn(
        "inline-flex h-6 shrink-0 items-center gap-1 font-sans text-xs tabular-nums leading-none",
        tone === "long" ? "text-warn" : tone === "watch" ? "text-ink-2" : "text-ink-3",
        className,
      )}
    >
      <svg width="13" height="13" viewBox="0 0 13 13" aria-hidden className="-rotate-90">
        <circle
          cx="6.5"
          cy="6.5"
          r={radius}
          fill="none"
          stroke="currentColor"
          strokeOpacity="0.2"
        />
        <circle
          cx="6.5"
          cy="6.5"
          r={radius}
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeDasharray={`${fraction * circumference} ${circumference}`}
        />
      </svg>
      {formatTokens(tokens)}
    </span>
  );
}

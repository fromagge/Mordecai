import type { LimitAgent, LimitsOverview } from "@/types";
import { agentLabel } from "@/lib/format/agent";

const WINDOW_LABEL: Record<string, string> = { five_hour: "5-hour", seven_day: "7-day" };

/** "Claude's at 73%" for the 5-hour window, "Claude weekly's at 73%" for the weekly one. */
const usageText = (agent: string, key: string, pct: number) =>
  `${agentLabel(agent)}${key === "seven_day" ? " weekly" : ""}'s at ${pct}%`;

export interface LimitNote {
  agent: LimitAgent;
  level: "limited" | "held" | "high";
  text: string;
  detail: string;
  pct: number;
  /** The weekly window is the fullest one: shown in a sterner color. */
  weekly?: boolean;
}

/** What is worth showing about one agent: a usage pause, a reserve hold, or a window past 70%. */
export function limitNote(limitAgent: LimitAgent, now = Date.now()): LimitNote | undefined {
  if (limitAgent.pause)
    return {
      agent: limitAgent,
      level: "limited",
      pct: 100,
      text: `${limitAgent.agent} limited`,
      detail: limitAgent.pause.message,
    };
  let worst: [string, number, string] | undefined;
  for (const [key, limitWindow] of Object.entries(limitAgent.limits?.unifiedWindows ?? {})) {
    if (!limitWindow || !WINDOW_LABEL[key] || (limitWindow.resetsAt ?? 0) * 1000 < now) continue;
    const pct = Math.round((limitWindow.utilization ?? 0) * 100);
    if (!worst || pct > worst[1]) worst = [WINDOW_LABEL[key], pct, key];
  }
  if (limitAgent.hold)
    return {
      agent: limitAgent,
      level: "held",
      pct: worst?.[1] ?? 100,
      weekly: worst?.[2] === "seven_day",
      text: worst
        ? usageText(limitAgent.agent, worst[2], worst[1])
        : `${agentLabel(limitAgent.agent)} near its limit`,
      detail: `Background work waits: ${limitAgent.hold.message}`,
    };
  if (worst && worst[1] >= 70)
    return {
      agent: limitAgent,
      level: "high",
      pct: worst[1],
      weekly: worst[2] === "seven_day",
      text: usageText(limitAgent.agent, worst[2], worst[1]),
      detail: `${worst[0]} window ${worst[1]}% used`,
    };
}

/** The notes to show, worst first. */
export function limitNotes(limitsOverview?: LimitsOverview, now = Date.now()) {
  const rank = { limited: 0, held: 1, high: 2 };
  return (limitsOverview?.agents ?? [])
    .map((limitAgent) => limitNote(limitAgent, now))
    .filter((limitNoteItem): limitNoteItem is LimitNote => !!limitNoteItem)
    .sort((first, second) => rank[first.level] - rank[second.level] || second.pct - first.pct);
}

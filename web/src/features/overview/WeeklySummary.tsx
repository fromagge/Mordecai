import { useEffect, useState } from "react";
import { CalendarDays } from "lucide-react";
import { api } from "@/api/client";
import type { OverviewMetrics, UsageSummary } from "@/types";
import { duration } from "@/lib/format/time";
import { useStore } from "@/store/storeContext";
import { RollingNumber } from "@/components/ui/RollingNumber";
import { browserToday, daysEnding } from "@/lib/format/days";

const DAY = 86_400_000;

/**
 * Change against the week before, as people read it: "+3", "−20%", or nothing when both are zero.
 */
function change(now: number, before: number, pct: boolean) {
  if (!now && !before) return "";
  if (!before) return "new";
  const count = pct
    ? Math.round(((now - before) / before) * 100)
    : Math.round((now - before) * 10) / 10;
  if (!count) return "same";
  return `${count > 0 ? "+" : "−"}${Math.abs(count)}${pct ? "%" : ""}`;
}

/**
 * Overview → Your week: the last 7 days against the 7 before, across agents, Slack and Mordecai
 * itself.
 */
export default function WeeklySummary() {
  const { state, slackInbox } = useStore();
  const [overviewMetrics, setM] = useState<OverviewMetrics>();
  const [usage, setUsage] = useState<UsageSummary>();
  useEffect(() => {
    api.metrics(14).then(setM, () => {});
    api.usage(7).then(setUsage, () => {});
  }, []);
  if (!overviewMetrics) return null;
  const today = overviewMetrics.today ?? browserToday();
  const week = new Set(daysEnding(today, 0, 7)),
    prior = new Set(daysEnding(today, 7, 7));
  const total = (key: "chats" | "turns" | "active_minutes" | "cost" | "prs", days: Set<string>) =>
    overviewMetrics.daily
      .filter((metricDay) => days.has(metricDay.day))
      .reduce((total, metricDay) => total + metricDay[key], 0);
  const since = Date.now() - 7 * DAY;
  const slackWeek = slackInbox.filter(
    (slackInboxItem) => Date.parse(slackInboxItem.created_at) >= since,
  );
  const onScreen = (usage?.rows ?? [])
    .filter((usageRow) => usageRow.kind === "view")
    .reduce((total, usageRow) => total + usageRow.ms, 0);
  const tiles: { label: string; value: string; delta?: string }[] = [
    {
      label: "Chats",
      value: String(total("chats", week)),
      delta: change(total("chats", week), total("chats", prior), false),
    },
    {
      label: "Agent turns",
      value: String(total("turns", week)),
      delta: change(total("turns", week), total("turns", prior), true),
    },
    {
      label: "Agent time",
      value: duration(total("active_minutes", week) * 60_000),
      delta: change(total("active_minutes", week), total("active_minutes", prior), true),
    },
    {
      label: "PRs created",
      value: String(total("prs", week)),
      delta: change(total("prs", week), total("prs", prior), false),
    },
    {
      label: "Reported cost",
      value: `$${total("cost", week).toFixed(2)}`,
      delta: change(total("cost", week), total("cost", prior), true),
    },
    {
      label: "Slack alerts",
      value: String(slackWeek.length),
      delta: slackWeek.length
        ? `${slackWeek.filter((slackInboxItem) => !slackInboxItem.read).length} unread`
        : "",
    },
  ];
  if (onScreen) tiles.push({ label: "Time in Mordecai", value: duration(onScreen) });
  const byProject = new Map<string, number>();
  for (const metricDay of overviewMetrics.daily)
    if (week.has(metricDay.day))
      byProject.set(
        metricDay.project_id,
        (byProject.get(metricDay.project_id) ?? 0) + metricDay.active_minutes,
      );
  const top = [...byProject].sort((first, second) => second[1] - first[1])[0];
  const topName =
    top && top[1] > 0 ? state.projects.find((project) => project.id === top[0])?.name : undefined;
  const busiest = [...week]
    .map(
      (day) =>
        [
          day,
          overviewMetrics.daily
            .filter((metricDay) => metricDay.day === day)
            .reduce((total, metricDay) => total + metricDay.turns, 0),
        ] as const,
    )
    .sort((first, second) => second[1] - first[1])[0];
  return (
    <section aria-label="Your week" className="card p-4 max-md:p-3">
      <header className="mb-3 flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 className="flex items-center gap-2 text-sm font-medium text-ink">
          <CalendarDays size={14} className="text-ink-3" />
          Your week
        </h2>
        <p className="text-xs text-ink-3">
          Last 7 days, against the 7 before
          {topName && (
            <>
              {" "}
              · most agent time in <span className="text-ink-2">{topName}</span>
            </>
          )}
          {busiest && busiest[1] > 0 && (
            <>
              {" "}
              · busiest day{" "}
              <span className="text-ink-2">
                {new Date(`${busiest[0]}T12:00:00Z`).toLocaleDateString(undefined, {
                  weekday: "long",
                })}
              </span>
            </>
          )}
        </p>
      </header>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-7">
        {tiles.map((tile) => (
          <div key={tile.label} className="min-w-0 rounded-lg bg-white/[0.03] p-3">
            <div className="truncate text-2xs text-ink-3">{tile.label}</div>
            <RollingNumber
              value={tile.value}
              className="mt-1 block truncate font-mono text-lg text-ink"
            />
            {tile.delta && (
              <div className="mt-0.5 truncate text-3xs text-ink-3">
                {tile.delta}
                {/^[+−]|^same$/.test(tile.delta) ? " vs prior week" : ""}
              </div>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}

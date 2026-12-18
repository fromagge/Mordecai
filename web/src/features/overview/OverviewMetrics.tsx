import { useEffect, useState } from "react";
import { api } from "@/api/client";
import type { OverviewMetrics } from "@/types";
import { formatCount, formatMoney } from "@/lib/format/number";
import { useStore } from "@/store/storeContext";
import { agentLabel } from "@/lib/format/agent";
import { browserToday, daysEnding } from "@/lib/format/days";
import { GpuMetrics } from "./GpuMetrics";

type Key = "chats" | "turns" | "active_minutes" | "cost" | "tokens" | "prs";

export function Chart({
  title,
  days,
  values,
  format = formatCount,
}: {
  title: string;
  days: string[];
  values: number[];
  format?: (count: number) => string;
}) {
  const max = Math.max(1, ...values);
  return (
    <figure className="min-w-0 rounded-lg border border-white/[0.06] p-3">
      <figcaption className="mb-3 flex justify-between text-xs text-ink-2">
        <span>{title}</span>
        <span>{format(values.reduce((total, value) => total + value, 0))} total</span>
      </figcaption>
      <svg
        role="img"
        aria-label={`${title} per day`}
        viewBox="0 0 420 100"
        className="h-24 w-full"
        preserveAspectRatio="none"
      >
        {values.map((value, i) => (
          <rect
            key={days[i]}
            x={(i * 420) / values.length + 1}
            y={96 - (value / max) * 90}
            width={Math.max(1, 420 / values.length - 3)}
            height={Math.max(1, (value / max) * 90)}
            rx="2"
            className="fill-info/70"
          >
            <title>
              {days[i]}: {format(value)}
            </title>
          </rect>
        ))}
      </svg>
      <div className="mt-1 flex justify-between font-mono text-3xs text-ink-4">
        <span>{days[0]}</span>
        <span>{days.at(-1)}</span>
      </div>
    </figure>
  );
}

export function MetricsDashboard() {
  const { state } = useStore();
  const [days, setDays] = useState(14);
  const [project, setProject] = useState("");
  const [data, setData] = useState<OverviewMetrics>();
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    const refresh = () =>
      Promise.resolve()
        .then(() => api.metrics(days))
        .then((overviewMetrics) => {
          if (live) {
            setData(overviewMetrics);
            setError("");
          }
        })
        .catch((value) => {
          if (live) setError(String(value));
        });
    refresh();
    const timer = window.setInterval(refresh, 60_000);
    return () => {
      live = false;
      window.clearInterval(timer);
    };
  }, [days]);
  const today = data?.today ?? browserToday();
  const dates = daysEnding(today, 0, days);
  const daily = (data?.daily ?? []).filter(
    (metricDay) => !project || metricDay.project_id === project,
  );
  const sum = (key: Key, date?: string) =>
    daily
      .filter((metricDay) => !date || metricDay.day === date)
      .reduce((total, metricDay) => total + metricDay[key], 0);
  const previous = daysEnding(today, 1, 7);
  const tiles: { key: Key; label: string; format?: (count: number) => string }[] = [
    { key: "chats", label: "Chats started" },
    { key: "turns", label: "Turns" },
    { key: "active_minutes", label: "Active minutes" },
    { key: "cost", label: "Reported cost", format: formatMoney },
    { key: "tokens", label: "Reported tokens" },
    { key: "prs", label: "PRs created" },
  ];
  const agents = [...(data?.agents ?? [])].filter(
    (data) => !project || data.project_id === project,
  );
  for (const metricDay of daily)
    if (
      metricDay.agent &&
      dates.includes(metricDay.day) &&
      !agents.some(
        (agentItem) =>
          agentItem.project_id === metricDay.project_id && agentItem.agent === metricDay.agent,
      )
    )
      agents.push({
        project_id: metricDay.project_id,
        agent: metricDay.agent,
        kind:
          state.nodes
            .flatMap((node) => node.agents)
            .find((agentInfo) => agentInfo.name === metricDay.agent)?.kind ?? "unknown",
        running: 0,
        idle: 0,
      });
  const groups = (data?.groups ?? []).filter((data) => !project || data.project_id === project);
  const nodes = (data?.nodes ?? []).filter(
    (nodeInfo) =>
      !project ||
      state.projects.find((projectItem) => projectItem.id === project)?.node_id === nodeInfo.id,
  );
  const background = (data?.background ?? []).filter(
    (metricBackground) =>
      dates.includes(metricBackground.day) && (!project || metricBackground.project_id === project),
  );
  const kinds = ["digest", "analysis", "memory"] as const;
  const costRows = [
    ...new Set([
      ...daily
        .filter((metricDay) => dates.includes(metricDay.day))
        .map((metricDay) => metricDay.project_id),
      ...background.map((metricBackground) => metricBackground.project_id),
    ]),
  ]
    .map((id) => {
      const bg = (kind: string) =>
        background.filter(
          (metricBackground) =>
            metricBackground.project_id === id && metricBackground.kind === kind,
        );
      const cell = (kind: string) => ({
        cost: bg(kind).reduce((total, metricBackground) => total + metricBackground.cost, 0),
        premium: bg(kind).reduce(
          (total, metricBackground) => total + metricBackground.premium_requests,
          0,
        ),
        calls: bg(kind).reduce((total, metricBackground) => total + metricBackground.calls, 0),
      });
      const chats = daily
        .filter((metricDay) => metricDay.project_id === id && dates.includes(metricDay.day))
        .reduce((total, metricDay) => total + metricDay.cost, 0);
      const cells = kinds.map(cell);
      return {
        id,
        name: state.projects.find((project) => project.id === id)?.name ?? id,
        chats,
        cells,
        total: chats + cells.reduce((total, cell) => total + cell.cost, 0),
      };
    })
    .sort((first, second) => second.total - first.total);
  const spent = (data: { cost: number; premium: number; calls: number }) =>
    data.calls === 0
      ? "—"
      : `${formatMoney(data.cost)}${data.premium ? ` · ${data.premium} premium` : ""}`;
  const total = (key: "limits" | "fallbacks") =>
    daily
      .filter((metricDay) => dates.includes(metricDay.day))
      .reduce((total, metricDay) => total + metricDay[key], 0);
  return (
    <section aria-label="Metrics dashboard" className="card p-4">
      <header className="mb-4 flex flex-wrap items-center gap-3">
        <h2 className="mr-auto text-sm font-medium text-ink">Dashboard</h2>
        <select
          aria-label="Metrics project"
          className="input w-auto"
          value={project}
          onChange={(event) => setProject(event.target.value)}
        >
          <option value="">All projects</option>
          {state.projects.map((project) => (
            <option key={project.id} value={project.id}>
              {project.name}
            </option>
          ))}
        </select>
        <div className="flex gap-1" aria-label="Metrics range">
          {[7, 14, 30].map((count) => (
            <button
              key={count}
              aria-pressed={days === count}
              className={`btn btn-sm ${days === count ? "bg-white/10 text-ink" : "btn-ghost"}`}
              onClick={() => setDays(count)}
            >
              {count} days
            </button>
          ))}
        </div>
      </header>
      {error ? (
        <p role="alert" className="text-sm text-err">
          {error}
        </p>
      ) : !data ? (
        <p className="text-sm text-ink-3">Loading metrics…</p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-2 lg:grid-cols-6">
            {tiles.map(({ key, label, format = formatCount }) => (
              <div key={key} className="rounded-lg bg-white/[0.03] p-3">
                <div className="text-2xs text-ink-3">{label} today</div>
                <div className="mt-1 truncate font-mono text-xl text-ink">
                  {format(sum(key, today))}
                </div>
                <div className="mt-1 text-3xs text-ink-3">
                  {format(previous.reduce((total, date) => total + sum(key, date), 0) / 7)} / day ·
                  prior 7 days
                </div>
              </div>
            ))}
          </div>
          <div className="mt-3 grid gap-3 lg:grid-cols-3">
            <Chart
              title="Agent turns"
              days={dates}
              values={dates.map((date) => sum("turns", date))}
            />
            <Chart
              title="Reported cost"
              days={dates}
              values={dates.map((date) => sum("cost", date))}
              format={formatMoney}
            />
            <Chart
              title="PRs created"
              days={dates}
              values={dates.map((date) => sum("prs", date))}
            />
          </div>
          {data.gpu && <GpuMetrics days={days} dates={dates} gpu={data.gpu} />}
          <div className="mt-4 overflow-x-auto text-xs text-ink-2">
            <h3 className="mb-2 font-medium text-ink">Cost by project · {days} days</h3>
            {costRows.length === 0 ? (
              <p className="text-ink-3">Nothing spent in this range.</p>
            ) : (
              <table className="w-full min-w-[32rem] text-left">
                <thead className="text-3xs uppercase tracking-wide text-ink-3">
                  <tr>
                    <th className="py-1 font-normal">Project</th>
                    <th className="py-1 text-right font-normal">Chats</th>
                    <th className="py-1 text-right font-normal">Digests</th>
                    <th className="py-1 text-right font-normal">Chat analysis</th>
                    <th className="py-1 text-right font-normal">Memory</th>
                    <th className="py-1 text-right font-normal">Total</th>
                  </tr>
                </thead>
                <tbody className="font-mono">
                  {costRows.map((costRow) => (
                    <tr key={costRow.id} className="border-t border-white/[0.06]">
                      <td className="max-w-48 truncate py-1 font-sans text-ink-2">
                        {costRow.name}
                      </td>
                      <td className="py-1 text-right">{formatMoney(costRow.chats)}</td>
                      {costRow.cells.map((cell, i) => (
                        <td
                          key={kinds[i]}
                          className="py-1 text-right"
                          title={`${cell.calls} calls`}
                        >
                          {spent(cell)}
                        </td>
                      ))}
                      <td className="py-1 text-right text-ink">{formatMoney(costRow.total)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
          <div className="mt-4 grid gap-4 text-xs text-ink-2 md:grid-cols-3">
            <div>
              <h3 className="mb-2 font-medium text-ink">Activity & limits</h3>
              {agents.map((agentItem) => (
                <div key={`${agentItem.project_id}:${agentItem.agent}`} className="mb-1">
                  {agentLabel(agentItem.agent)}: {agentItem.running} running / {agentItem.idle} idle
                  ·{" "}
                  {formatMoney(
                    daily
                      .filter(
                        (metricDay) =>
                          dates.includes(metricDay.day) &&
                          metricDay.project_id === agentItem.project_id &&
                          metricDay.agent === agentItem.agent,
                      )
                      .reduce((total, metricDay) => total + metricDay.cost, 0),
                  )}
                </div>
              ))}
              <div>
                {total("limits")} limit hits · {total("fallbacks")} fallbacks to Codex
              </div>
            </div>
            <div>
              <h3 className="mb-2 font-medium text-ink">Delivery · {days} days</h3>
              <div className="mb-1">
                {
                  new Set(
                    groups
                      .filter((group) => group.kind === "ticket")
                      .map((group) => `${group.project_id}:${group.name}`),
                  ).size
                }{" "}
                tickets touched
              </div>
              <div className="max-h-28 overflow-y-auto">
                {groups.map((group) => (
                  <div
                    key={`${group.project_id}:${group.kind}:${group.name}`}
                    className="flex gap-2"
                  >
                    <span className="truncate">{group.name}</span>
                    <span className="ml-auto shrink-0">{group.chats} chats</span>
                  </div>
                ))}
              </div>
            </div>
            <div>
              <h3 className="mb-2 font-medium text-ink">System health</h3>
              {nodes.map((node) => (
                <div key={node.id} className="mb-1">
                  {node.hostname || node.id} · {node.online ? "online" : "offline"} ·{" "}
                  {node.version || "unknown version"}
                  {node.update_waiting ? " · update waiting" : ""}
                </div>
              ))}
              <div>
                {data.job_errors_24h} job errors / 24h · Cache hits:{" "}
                {data.cache_hit_rate == null
                  ? "No samples"
                  : `${Math.round(data.cache_hit_rate * 100)}%`}
              </div>
            </div>
          </div>
          <p className="mt-3 text-3xs text-ink-4">
            Local days · Active minutes count minutes with recorded agent activity. Usage reflects
            retained result events when reported; background costs (digests, chat analysis, memory)
            are recorded since this column was added, and Copilot reports premium requests instead
            of dollars. Agent profiles before this dashboard was installed are inferred. Job errors
            cover this hub runtime. Refreshes every minute.
          </p>
        </>
      )}
    </section>
  );
}

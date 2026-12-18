import { useEffect, useState } from "react";
import { AlertTriangle, Bot, Plug } from "lucide-react";
import { api } from "@/api/client";
import type { NodeInfo, Project, ProjectAgent } from "@/types";
import McpServers from "@/features/settings/McpServers";
import { cn } from "@/lib/util";
import { formatCount, formatMoney } from "@/lib/format/number";
import { resetsIn, weekdayDateTime } from "@/lib/format/time";
import { cleanVersion } from "@/features/chat/traceFormat";
import { Disclosure } from "@/components/ui/layout";
import { agentLabel } from "@/lib/format/agent";

function since(epochSeconds: number): string {
  const maxItem = Math.max(0, Date.now() / 1000 - epochSeconds);
  return maxItem < 90
    ? "just now"
    : maxItem < 5400
      ? `${Math.round(maxItem / 60)} min ago`
      : maxItem < 129600
        ? `${Math.round(maxItem / 3600)} h ago`
        : `${Math.round(maxItem / 86400)} d ago`;
}

const WINDOWS: [string, string][] = [
  ["five_hour", "5-hour window"],
  ["seven_day", "7-day window"],
  ["seven_day_opus", "7-day Opus"],
  ["seven_day_sonnet", "7-day Sonnet"],
];

const LIMIT_NAMES: Record<string, string> = {
  five_hour: "5-hour",
  seven_day: "weekly",
  seven_day_opus: "weekly Opus",
  seven_day_sonnet: "weekly Sonnet",
};

// "allowed_warning" means close to a limit, not blocked: amber, not red.
function limitStatus(info: NonNullable<ProjectAgent["limits"]>): { text: string; tone: string } {
  const name = LIMIT_NAMES[info.rateLimitType ?? ""] ?? "usage";
  const reset = info.resetsAt ? ` · ${resetsIn(info.resetsAt)}` : "";
  if (!info.status || info.status === "allowed") return { text: "Within limits", tone: "" };
  if (info.status === "allowed_warning")
    return { text: `Close to the ${name} limit${reset}`, tone: "text-warn" };
  return { text: `Hit the ${name} limit${reset}`, tone: "text-err" };
}

function extraUsage(status?: string): string {
  if (status === "rejected") return "Extra usage off";
  if (status === "allowed") return "Extra usage on";
  if (status === "allowed_warning") return "Extra usage almost used";
  return "";
}

// Limits come from the CLI's own rate_limit_event (Claude). They belong to the
// account behind the profile, so every project on the node shares them.
function Limits({ projectAgent }: { projectAgent: ProjectAgent }) {
  if (projectAgent.kind === "copilot" && projectAgent.premium_month)
    return <PremiumMonth projectAgent={projectAgent} />;
  const info = projectAgent.limits;
  const windows = info?.unifiedWindows ?? {};
  const shown = WINDOWS.filter(([text]) => windows[text]);
  if (!info || (!shown.length && !info.status)) {
    return (
      <p className="text-xs text-ink-3">
        {projectAgent.kind === "copilot"
          ? "No quota from GitHub yet. It needs gh signed in on the node " +
            "and updates after Copilot turns."
          : projectAgent.kind === "codex"
            ? "Codex doesn't report limit windows."
            : "No limit report yet: it arrives with the next turn."}
      </p>
    );
  }
  const status = limitStatus(info);
  return (
    <div className="space-y-2">
      {shown.map(([keyItem, label]) => {
        const windowsItem = windows[keyItem]!;
        const pct = Math.round((windowsItem.utilization ?? 0) * 100);
        return (
          <Meter
            key={keyItem}
            label={label}
            pct={pct}
            value={`${pct}%`}
            reset={resetsIn(windowsItem.resetsAt)}
          />
        );
      })}
      <p className="text-xs text-ink-3">
        <span className={status.tone}>{status.text}</span>
        {[
          extraUsage(info.overageStatus),
          projectAgent.limits_at ? `Updated ${since(projectAgent.limits_at)}` : "",
          "Shared across projects",
        ]
          .filter(Boolean)
          .map((part) => ` · ${part}`)
          .join("")}
      </p>
    </div>
  );
}

function Meter({
  label,
  pct,
  value,
  reset,
}: {
  label: string;
  pct: number;
  value: string;
  reset: string;
}) {
  return (
    <div>
      <div className="mb-1 flex items-baseline justify-between text-xs">
        <span className="text-ink-2">{label}</span>
        <span className="tabular-nums text-ink-2">
          {value} <span className="text-ink-3">· {reset}</span>
        </span>
      </div>
      <div
        className="h-1.5 overflow-hidden rounded-full bg-white/[0.06]"
        role="meter"
        aria-label={label}
        aria-valuenow={pct}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <div
          className={cn(
            "h-full rounded-full",
            pct >= 90 ? "bg-err" : pct >= 70 ? "bg-warn" : "bg-info",
          )}
          style={{ width: `${Math.min(100, pct)}%` }}
        />
      </div>
    </div>
  );
}

// Copilot bills premium requests per account per month; the allowance and
// what is used come from GitHub, refreshed by the hub now and then.
function PremiumMonth({ projectAgent }: { projectAgent: ProjectAgent }) {
  const month = projectAgent.premium_month!;
  const reset = month.resets_at
    ? new Date(month.resets_at * 1000).toLocaleDateString(undefined, {
        month: "short",
        day: "numeric",
        timeZone: "UTC",
      })
    : "";
  const resets = reset ? `resets ${reset}` : "";
  const left = month.allowance - month.used;
  const pct = month.allowance ? Math.round((month.used / month.allowance) * 100) : 0;
  const status = month.unlimited
    ? { text: "Unlimited premium requests", tone: "" }
    : pct >= 100
      ? {
          text: month.overage_permitted
            ? "Over the monthly allowance · extra requests are billed"
            : `Used the monthly allowance${reset ? ` · ${resets}` : ""}`,
          tone: "text-err",
        }
      : pct >= 70
        ? { text: `Close to the monthly allowance · ${formatCount(left)} left`, tone: "text-warn" }
        : { text: `${formatCount(left)} left this month`, tone: "" };
  return (
    <div className="space-y-2">
      {month.unlimited ? (
        <div className="flex items-baseline justify-between text-xs">
          <span className="text-ink-2">Premium requests this month</span>
          <span className="tabular-nums text-ink-2">
            {formatCount(month.used)} {resets && <span className="text-ink-3">· {resets}</span>}
          </span>
        </div>
      ) : (
        <Meter
          label="Premium requests this month"
          pct={pct}
          value={`${formatCount(month.used)} / ${formatCount(month.allowance)}`}
          reset={resets}
        />
      )}
      <p className="text-xs text-ink-3">
        <span className={status.tone}>{status.text}</span>
        {projectAgent.limits_at ? ` · Updated ${since(projectAgent.limits_at)}` : ""} · Shared
        across projects
      </p>
    </div>
  );
}

function Usage({ projectAgent: projectAgent, days }: { projectAgent: ProjectAgent; days: number }) {
  const usageItem = projectAgent.usage;
  const cells: [string, string][] = [
    ["Chats", formatCount(usageItem.chats)],
    ["Turns", formatCount(usageItem.turns)],
    ["Active min", formatCount(usageItem.active_minutes)],
    ["Chat cost", formatMoney(usageItem.cost)],
    ["Tokens", formatCount(usageItem.tokens)],
    [
      "Background",
      usageItem.background_calls
        ? `${formatMoney(usageItem.background_cost)}` +
          `${usageItem.background_premium ? ` · ${usageItem.background_premium} prem.` : ""}`
        : "—",
    ],
    ...(projectAgent.kind === "copilot" || usageItem.premium_requests
      ? [["Premium req.", formatCount(usageItem.premium_requests)] as [string, string]]
      : []),
    ["Limit hits", formatCount(usageItem.limit_hits)],
    ["Fallbacks", formatCount(usageItem.fallbacks)],
  ];
  return (
    <div>
      <div className="mb-1.5 text-xs text-ink-3">This project · last {days} days</div>
      <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-5">
        {cells.map(([label, value]) => (
          <div key={label} className="rounded-md bg-white/[0.03] px-2 py-1.5">
            <div className="text-2xs text-ink-3">{label}</div>
            <div className="truncate text-sm font-medium tabular-nums text-ink">{value}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

const RESERVES: [number, string][] = [
  [100, "Never"],
  [90, "At 90%"],
  [80, "At 80%"],
  [70, "At 70%"],
  [60, "At 60%"],
];

/** How much of a Claude limit window background work may use before it waits for the reset. */
function Reserve() {
  const [reserve, setReserve] = useState<number>();
  useEffect(() => {
    api.limits().then(
      (limitsOverview) => setReserve(limitsOverview.reserve),
      () => {},
    );
  }, []);
  if (reserve === undefined) return null;
  return (
    <label
      className="flex items-center gap-1.5 whitespace-nowrap text-xs text-ink-3"
      title={
        "Digests, analysis and memory stop once a Claude limit window is used this far, " +
        "so the rest is left for your chats. It applies to every project."
      }
    >
      Background work pauses
      <select
        className="input !h-7 !min-h-0 w-auto py-0 text-xs"
        value={reserve}
        onChange={(event) => {
          const numberValue = Number(event.target.value);
          setReserve(numberValue);
          api.setReserve(numberValue).catch(() => {});
        }}
      >
        {RESERVES.map(([keyItem, label]) => (
          <option key={keyItem} value={keyItem}>
            {label}
          </option>
        ))}
      </select>
    </label>
  );
}

export default function ProjectAgents({
  project: project,
  node,
}: {
  project: Project;
  node?: NodeInfo;
}) {
  const [days, setDays] = useState(7);
  const [data, setData] = useState<ProjectAgent[]>();
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    const load = () =>
      api
        .projectAgents(project.id, days)
        .then((data) => {
          if (live) {
            setData(data.agents);
            setError("");
          }
        })
        .catch((value) => {
          if (live) setError(String(value?.message ?? value));
        });
    load();
    const timer = window.setInterval(load, 60_000);
    return () => {
      live = false;
      window.clearInterval(timer);
    };
  }, [project.id, days]);
  const ordered = [...(data ?? [])].sort(
    (first, second) =>
      Number(second.default) - Number(first.default) ||
      Number(second.fallback) - Number(first.fallback) ||
      first.name.localeCompare(second.name),
  );
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <p className="mr-auto text-xs text-ink-3">
          Agent profiles on {node ? node.hostname : "this project's node"}: limits, background
          pauses and what this project used.
        </p>
        <Reserve />
        <div className="flex gap-1" aria-label="Usage range">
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
      </div>
      {error ? (
        <p role="alert" className="text-sm text-err">
          {error}
        </p>
      ) : !data ? (
        <p className="text-sm text-ink-3">Loading agents…</p>
      ) : !ordered.length ? (
        <p className="text-sm text-ink-3">The node reports no agents.</p>
      ) : (
        ordered.map((projectAgentItem) => (
          <section
            key={projectAgentItem.name}
            className="card space-y-3 p-3"
            aria-label={`Agent ${projectAgentItem.name}`}
          >
            <header className="flex flex-wrap items-center gap-2">
              <Bot size={14} className="text-ink-3" />
              <span className="text-sm font-medium text-ink" title={projectAgentItem.name}>
                {agentLabel(projectAgentItem.name, node?.agents)}
              </span>
              {cleanVersion(projectAgentItem.version) && (
                <span className="text-xs text-ink-3">
                  v{cleanVersion(projectAgentItem.version)}
                </span>
              )}
              {projectAgentItem.default && <span className="pill text-info">Default</span>}
              {projectAgentItem.fallback && (
                <span className="pill text-accent-hover">Fallback</span>
              )}
              <span className="ml-auto text-xs text-ink-3">
                {projectAgentItem.running} running · {projectAgentItem.idle} idle
              </span>
            </header>
            {projectAgentItem.pause && (
              <div
                className={
                  "flex items-start gap-2 rounded-md border border-warn/30 bg-warn/10 " +
                  "px-2.5 py-1.5 text-xs text-warn"
                }
              >
                <AlertTriangle size={13} className="mt-0.5 shrink-0" />
                <span>
                  {"Background work (digests, analysis, memory) paused until "}
                  {weekdayDateTime(projectAgentItem.pause.retry_at)}:{" "}
                  {projectAgentItem.pause.message}
                </span>
              </div>
            )}
            {projectAgentItem.hold && !projectAgentItem.pause && (
              <div
                className={
                  "flex items-start gap-2 rounded-md border border-warn/30 bg-warn/10 " +
                  "px-2.5 py-1.5 text-xs text-warn"
                }
              >
                <AlertTriangle size={13} className="mt-0.5 shrink-0" />
                <span>
                  {"Background work (digests, analysis, memory) waits until "}
                  {weekdayDateTime(projectAgentItem.hold.retry_at)}: {projectAgentItem.hold.message}
                </span>
              </div>
            )}
            <Limits projectAgent={projectAgentItem} />
            <Usage projectAgent={projectAgentItem} days={days} />
            {projectAgentItem.kind !== "unknown" && (
              <Disclosure
                className={
                  "rounded-none border-0 border-t border-white/[0.05] bg-transparent " +
                  "px-0 shadow-none"
                }
                title="MCP servers"
                icon={Plug}
                persist={`proj.agent.mcp.${projectAgentItem.name}`}
                summary={node?.online ? "Open to check" : "Node offline"}
              >
                <McpServers
                  nodeId={project.node_id}
                  agent={projectAgentItem.name}
                  online={!!node?.online}
                />
              </Disclosure>
            )}
          </section>
        ))
      )}
    </div>
  );
}

import { useEffect, useState, type ReactNode } from "react";
import { Activity, Cpu, Server, Wrench } from "lucide-react";
import { api } from "@/api/client";
import type { NodeInfo, NodeStats } from "@/types";
import { Section } from "@/components/ui/layout";
import { agentLabel } from "@/lib/format/agent";
import { cn } from "@/lib/util";
import { AgentIcon } from "@/features/chat/AgentIcon";

const REFRESH_MS = 5000;

function bytes(count: number): string {
  if (count >= 2 ** 30) return `${(count / 2 ** 30).toFixed(1)} GB`;
  return `${Math.round(count / 2 ** 20)} MB`;
}

function uptime(seconds: number): string {
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (days) return `${days}d ${hours}h`;
  if (hours) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}

/**
 * Asks the node for a snapshot every 5 seconds, only while this tab is mounted and the
 * browser tab is visible. Nothing streams; closing the tab stops the requests.
 */
function useNodeStats(nodeId: string | undefined, online: boolean) {
  const [stats, setStats] = useState<NodeStats | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!nodeId || !online) return;
    let alive = true;
    let inFlight = false;
    const load = () => {
      if (inFlight || document.hidden) return;
      inFlight = true;
      api
        .rpc<NodeStats>(nodeId, "system.stats", {}, { fresh: true })
        .then((result) => {
          if (!alive) return;
          setStats(result);
          setError("");
        })
        .catch((reason) => alive && setError(String(reason?.message ?? reason)))
        .finally(() => {
          inFlight = false;
        });
    };
    load();
    const timer = window.setInterval(load, REFRESH_MS);
    document.addEventListener("visibilitychange", load);
    return () => {
      alive = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", load);
    };
  }, [nodeId, online]);
  return { stats, error };
}

function Meter({ used, total, warn }: { used: number; total: number; warn?: boolean }) {
  const percent = total ? Math.min(100, Math.round((used / total) * 100)) : 0;
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.06]">
      <div
        className={cn("h-full rounded-full", warn || percent >= 90 ? "bg-err" : "bg-accent")}
        style={{ width: `${percent}%` }}
      />
    </div>
  );
}

function Stat({ label, value, children }: { label: string; value: string; children?: ReactNode }) {
  return (
    <div className="card space-y-2 p-3">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-xs text-ink-3">{label}</span>
        <span className="text-sm tabular-nums text-ink">{value}</span>
      </div>
      {children}
    </div>
  );
}

export function NodePanel({ node }: { node: NodeInfo | undefined }) {
  const online = !!node?.online;
  const { stats, error } = useNodeStats(node?.id, online);
  if (!node) return <div className="p-4 text-sm text-ink-3">This project has no node.</div>;
  if (!online)
    return <div className="p-4 text-sm text-ink-3">{node.hostname || node.id} is offline.</div>;
  if (!stats)
    return (
      <div className="p-4 text-sm text-ink-3">
        {error ? `Couldn't read the node: ${error}` : "Loading node stats…"}
      </div>
    );

  const memUsed =
    stats.mem_total && stats.mem_available ? stats.mem_total - stats.mem_available : 0;
  const diskUsed = stats.disk.total - stats.disk.free;
  return (
    <div className="space-y-4" data-testid="node-panel">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {stats.mem_total ? (
          <Stat label="Memory" value={`${bytes(memUsed)} of ${bytes(stats.mem_total)}`}>
            <Meter used={memUsed} total={stats.mem_total} />
          </Stat>
        ) : null}
        <Stat label="Disk" value={`${bytes(stats.disk.free)} free of ${bytes(stats.disk.total)}`}>
          <Meter used={diskUsed} total={stats.disk.total} warn={stats.disk.low} />
        </Stat>
        {stats.load?.length ? (
          <Stat
            label={`Load (${stats.cpus} CPUs)`}
            value={stats.load.map((value) => value.toFixed(2)).join(" · ")}
          >
            <Meter used={stats.load[0]} total={stats.cpus} />
          </Stat>
        ) : null}
        <Stat
          label="Activity"
          value={`${stats.running_chats} running · ${stats.open_terminals} ${stats.open_terminals === 1 ? "terminal" : "terminals"}`}
        />
      </div>

      <Section title="Machine" icon={Server}>
        <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1.5 text-sm">
          <dt className="text-ink-3">Hostname</dt>
          <dd className="text-ink">{stats.hostname}</dd>
          <dt className="text-ink-3">System</dt>
          <dd className="text-ink">
            {stats.os === "darwin" ? "macOS" : stats.os === "linux" ? "Linux" : stats.os} (
            {stats.arch})
          </dd>
          {stats.uptime_seconds ? (
            <>
              <dt className="text-ink-3">Uptime</dt>
              <dd className="text-ink">{uptime(stats.uptime_seconds)}</dd>
            </>
          ) : null}
          <dt className="text-ink-3">Node version</dt>
          <dd className="font-mono text-xs text-ink">{stats.version}</dd>
          <dt className="text-ink-3">Node process memory</dt>
          <dd className="text-ink">{bytes(stats.node_memory)}</dd>
          <dt className="text-ink-3">Last cleanup</dt>
          <dd className="text-ink">
            {stats.disk.at && !stats.disk.at.startsWith("0001")
              ? `${new Date(stats.disk.at).toLocaleString()}${stats.disk.freed ? `, freed ${bytes(stats.disk.freed)}` : ""}`
              : "Not yet (runs every 6 hours)"}
          </dd>
        </dl>
      </Section>

      <Section title="Agents" icon={Cpu}>
        <ul className="flex flex-wrap gap-2">
          {stats.agents.map((agent) => (
            <li key={agent.name} className="card flex items-center gap-2 px-2.5 py-1.5 text-sm">
              <AgentIcon kind={agent.kind} size={14} />
              {agentLabel(agent.name, stats.agents)}
            </li>
          ))}
        </ul>
      </Section>

      <Section title="Tools" icon={Wrench}>
        <ul className="grid grid-cols-1 gap-1.5 text-sm sm:grid-cols-2">
          {stats.tools.map((tool) => (
            <li key={tool.name} className="flex min-w-0 items-center gap-2">
              <span
                className={cn("h-1.5 w-1.5 shrink-0 rounded-full", tool.path ? "bg-ok" : "bg-err")}
              />
              <span className="text-ink">{tool.name}</span>
              <span className="min-w-0 truncate font-mono text-2xs text-ink-4">
                {tool.path || "Not installed"}
              </span>
            </li>
          ))}
        </ul>
      </Section>

      <p className="flex items-center gap-1.5 text-2xs text-ink-4">
        <Activity size={11} />
        Updates every 5 seconds while this tab is open · {new Date(stats.at).toLocaleTimeString()}
      </p>
    </div>
  );
}

import { useEffect, useState } from "react";
import { ChevronRight, Loader2, RefreshCw } from "lucide-react";
import { api } from "@/api/client";
import { cn } from "@/lib/util";
import { Pill } from "@/components/ui/indicators";
import { capitalize } from "@/lib/format/text";

export interface McpServer {
  name: string;
  target?: string;
  status: "connected" | "needs_auth" | "failed" | "configured" | string;
  detail?: string;
  source?: string;
}
export interface McpList {
  servers: McpServer[];
  output?: string;
}

export function parseMcpList(value: any): McpList {
  if (typeof value === "string") return { servers: [], output: value };
  const servers: McpServer[] = (Array.isArray(value?.servers) ? value.servers : [])
    .filter((value: any) => value && value.name)
    .map((value: any) => ({
      name: String(value.name),
      target: value.target ?? "",
      detail: value.detail ?? "",
      source: value.source ?? "",
      status: value.status === "needs auth" ? "needs_auth" : String(value.status || "configured"),
    }));
  return { servers, output: typeof value?.output === "string" ? value.output : undefined };
}

export function mcpSummary(mcpList: McpList): string {
  const callback = (st: string) => mcpList.servers.filter((server) => server.status === st).length;
  const parts = [
    callback("connected") && `${callback("connected")} connected`,
    callback("configured") && `${callback("configured")} configured`,
    callback("needs_auth") &&
      `${callback("needs_auth")} need${callback("needs_auth") === 1 ? "s" : ""} sign-in`,
    callback("failed") && `${callback("failed")} failed`,
  ].filter(Boolean);
  return parts.length ? parts.join(" · ") : mcpList.output ? "See raw output" : "None";
}

const cache = new Map<string, McpList>();
export const cachedMcp = (nodeId: string, agent?: string) => cache.get(`${nodeId}|${agent ?? ""}`);

const tone = { connected: "ok", configured: "muted", needs_auth: "warn", failed: "err" } as const;
const statusText: Record<string, string> = {
  connected: "Connected",
  configured: "Configured",
  needs_auth: "Sign in",
  failed: "Failed",
};

function Row({ mcpServer: mcpServer }: { mcpServer: McpServer }) {
  return (
    <div
      className="flex h-row min-w-0 items-center gap-2.5 rounded-md px-2 hover:bg-white/[0.03]"
      title={[mcpServer.target, mcpServer.detail].filter(Boolean).join("\n")}
    >
      <Pill
        tone={tone[mcpServer.status as keyof typeof tone] ?? "muted"}
        className="w-[5.5rem] justify-center"
      >
        {statusText[mcpServer.status] ?? capitalize(mcpServer.status)}
      </Pill>
      <span className="min-w-0 truncate text-sm text-ink">{mcpServer.name}</span>
      <span className="ml-auto shrink-0 text-2xs text-ink-3">
        {capitalize(mcpServer.source ?? "")}
      </span>
    </div>
  );
}

function Group({
  title,
  servers,
  defaultOpen,
}: {
  title: string;
  servers: McpServer[];
  defaultOpen: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  if (!servers.length) return null;
  return (
    <div>
      <button
        className={
          "flex h-row w-full items-center gap-1.5 px-1 text-left text-xs " +
          "text-ink-2 hover:text-ink"
        }
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <ChevronRight
          size={12}
          className={cn("shrink-0 transition-transform", open && "rotate-90")}
        />
        {title}
      </button>
      {open && (
        <div className="pl-3">
          {servers.map((server) => (
            <Row key={`${server.source}:${server.name}`} mcpServer={server} />
          ))}
        </div>
      )}
    </div>
  );
}

export default function McpServers({
  nodeId,
  agent,
  online,
  onLoaded,
}: {
  nodeId: string;
  agent?: string;
  online: boolean;
  onLoaded?: (mcpList: McpList) => void;
}) {
  const key = `${nodeId}|${agent ?? ""}`;
  const [data, setData] = useState<McpList | undefined>(() => cache.get(key));
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [raw, setRaw] = useState(false);
  const load = () => {
    setBusy(true);
    setErr("");
    api
      .rpc(nodeId, "mcp.list", agent ? { agent } : {})
      .then((value) => {
        const parseMcpListItem = parseMcpList(value);
        cache.set(key, parseMcpListItem);
        setData(parseMcpListItem);
        onLoaded?.(parseMcpListItem);
      })
      .catch((value) => setErr(String(value?.message ?? value)))
      .finally(() => setBusy(false));
  };
  useEffect(() => {
    setData(cache.get(key));
    if (online) load();
  }, [key, online]);

  if (!online) return <div className="text-sm text-ink-3">Node offline.</div>;
  const ok =
    data?.servers.filter(
      (server) => server.status === "connected" || server.status === "configured",
    ) ?? [];
  const auth = data?.servers.filter((server) => server.status === "needs_auth") ?? [];
  const failed = data?.servers.filter((server) => server.status === "failed") ?? [];
  const other =
    data?.servers.filter(
      (server) => !["connected", "configured", "needs_auth", "failed"].includes(server.status),
    ) ?? [];
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2 text-xs text-ink-2">
        {data ? (
          <span>{mcpSummary(data)}</span>
        ) : (
          !err && (
            <span className="flex items-center gap-1.5 text-ink-3">
              <Loader2 size={12} className="animate-spin" />
              Checking servers…
            </span>
          )
        )}
        {err && (
          <span className="min-w-0 truncate text-err" title={err}>
            {err}
          </span>
        )}
        <div className="flex-1" />
        {data?.output && (
          <button className="btn btn-ghost btn-sm" onClick={() => setRaw(!raw)}>
            {raw ? "Hide raw" : "Raw output"}
          </button>
        )}
        <button
          className="icon-btn"
          aria-label="Refresh MCP servers"
          title="Check again"
          disabled={busy}
          onClick={load}
        >
          <RefreshCw size={12} className={cn(busy && "animate-spin")} />
        </button>
      </div>
      {raw && data?.output && (
        <pre
          className={
            "max-h-64 overflow-auto whitespace-pre-wrap rounded-lg border " +
            "border-line bg-black/30 p-2.5 font-mono text-2xs text-ink-2"
          }
        >
          {data.output}
        </pre>
      )}
      {data && !raw && (
        <div className="-mx-1">
          {[...ok, ...other].map((mcpServerItem) => (
            <Row key={`${mcpServerItem.source}:${mcpServerItem.name}`} mcpServer={mcpServerItem} />
          ))}
          <Group
            title={`${auth.length} need${auth.length === 1 ? "s" : ""} sign-in`}
            servers={auth}
            defaultOpen={false}
          />
          <Group title={`${failed.length} failed`} servers={failed} defaultOpen={false} />
          {!data.servers.length && !data.output && (
            <div className="px-2 text-xs text-ink-3">No MCP servers configured.</div>
          )}
        </div>
      )}
    </div>
  );
}

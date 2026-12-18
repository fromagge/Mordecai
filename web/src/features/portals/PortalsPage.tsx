import { useEffect, useState } from "react";
import { AppWindow, ChevronRight, Lock } from "lucide-react";
import { api } from "@/api/client";
import type { PortalStatus } from "@/types";
import { Empty } from "@/components/ui/layout";
import { ToolPageFrame } from "@/features/toolbox/toolParts";
import { cn } from "@/lib/util";

const REFRESH_MS = 10_000;

// The app's own title (from its /api/status), else the path name capitalized.
const label = (portal: PortalStatus) =>
  portal.title || portal.name.charAt(0).toUpperCase() + portal.name.slice(1);

function line(portal: PortalStatus) {
  if (!portal.up) return `Down · ${portal.error ?? "unreachable"}`;
  return portal.summary || "Up";
}

function Row({ portal }: { portal: PortalStatus }) {
  const tone = !portal.up ? "bg-err" : portal.live ? "bg-ok" : "bg-ink-4";
  return (
    <li>
      <a
        href={`/portal/${encodeURIComponent(portal.name)}/`}
        data-testid="portal-row"
        className="group flex min-h-14 items-center gap-3 px-3 py-2.5 hover:bg-white/[0.03]"
      >
        <span
          aria-label={!portal.up ? "down" : portal.live ? "active" : "idle"}
          className={cn(
            "h-2 w-2 shrink-0 rounded-full",
            tone,
            portal.live && "shadow-[0_0_0_3px_rgba(52,211,153,0.18)]",
          )}
        />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="flex items-center gap-1.5 text-sm font-medium text-ink">
            <span className="truncate">{label(portal)}</span>
            {!portal.public && (
              <Lock size={11} className="shrink-0 text-ink-4" aria-label="needs login" />
            )}
          </span>
          <span
            className={cn(
              "truncate text-xs",
              !portal.up ? "text-err" : portal.live ? "text-ink-2" : "text-ink-3",
            )}
          >
            {line(portal)}
            {portal.up && portal.detail && <span className="text-ink-3"> · {portal.detail}</span>}
          </span>
        </span>
        {portal.up && (
          <span className="shrink-0 font-mono text-3xs text-ink-4">{portal.ms} ms</span>
        )}
        <ChevronRight size={14} className="shrink-0 text-ink-4 group-hover:text-ink-2" />
      </a>
    </li>
  );
}

/** Portals: the local apps the hub proxies at /portal/<name>, with which ones are up and busy. */
export default function PortalsPage() {
  const [portals, setPortals] = useState<PortalStatus[]>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let current = true;
    const load = () =>
      api.portals().then(
        (rows) => current && (setPortals(rows), setFailed(false)),
        () => current && setFailed(true),
      );
    load();
    const timer = window.setInterval(() => document.hidden || load(), REFRESH_MS);
    return () => {
      current = false;
      window.clearInterval(timer);
    };
  }, []);
  const live = portals?.filter((p) => p.live).length ?? 0;
  const down = portals?.filter((p) => !p.up).length ?? 0;
  return (
    <ToolPageFrame testId="portals">
      <header className="min-w-0">
        <h1 className="page-title truncate text-2xl max-md:hidden">Portals</h1>
        <p className="text-sm text-ink-3 md:mt-0.5">
          {!portals ? (
            failed ? (
              "Couldn't load portals."
            ) : (
              "Checking…"
            )
          ) : (
            <>
              <span className="text-ink-2">
                {portals.length === 1 ? "1 app" : `${portals.length} apps`}
              </span>
              {live > 0 && <span className="text-ok"> · {live} active</span>}
              {down > 0 && <span className="text-err"> · {down} down</span>}
              <span className="max-md:hidden"> · refreshes every 10 s.</span>
            </>
          )}
        </p>
      </header>
      {portals && portals.length === 0 ? (
        <Empty icon={AppWindow} title="No portals yet">
          Add one in hub settings (portals: name and local URL).
        </Empty>
      ) : (
        <ul className="card divide-y divide-line overflow-hidden">
          {(portals ?? []).map((portal) => (
            <Row key={portal.name} portal={portal} />
          ))}
        </ul>
      )}
    </ToolPageFrame>
  );
}

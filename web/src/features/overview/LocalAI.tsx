import { Cpu } from "lucide-react";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { aiErrorText, aiName, aiRole, aiSettingsPath, formatGB, gpuModels } from "@/lib/aiHealth";
import { api } from "@/api/client";
import { formatSmallMoney } from "@/lib/format/number";
import { capitalize } from "@/lib/format/text";
import { ago, duration } from "@/lib/format/time";
import { cn } from "@/lib/util";
import { useStore } from "@/store/storeContext";
import type { AIHealth, GPUState } from "@/types";

const dot = { ok: "bg-ok", slow: "bg-warn", down: "bg-err", off: "bg-ink-4" } as const;
const word = { ok: "OK", slow: "Slow", down: "Down", off: "Off" } as const;
const gpuWord = {
  off: "Unloaded",
  loading: "Loading",
  busy: "Working",
  idle: "Loaded",
  queued: "Queued",
} as const;
const tone = { ok: "text-ink-2", slow: "text-warn", down: "text-err", off: "text-ink-4" } as const;

/** What the local models saved in 30 days: one metrics fetch on mount, then every 5 minutes. */
function useSaved30() {
  const [saved, setSaved] = useState<number | null>(null);
  useEffect(() => {
    let live = true;
    const load = () =>
      Promise.resolve()
        .then(() => api.metrics(30))
        .then((m) => {
          if (live) setSaved(m.gpu && m.gpu.models.length > 0 ? m.gpu.totals.saved_usd : null);
        })
        .catch(() => {});
    load();
    const timer = window.setInterval(load, 5 * 60_000);
    return () => {
      live = false;
      window.clearInterval(timer);
    };
  }, []);
  return saved;
}

/** The card's memory as one thin bar: the loaded model's share coloured, the rest dim. */
function GpuMemory({ gpu }: { gpu: GPUState }) {
  const mem = gpu.memory;
  if (!mem || mem.vram_total <= 0) return null;
  const model = gpu.loaded ? gpuModels[gpu.loaded] : undefined;
  const own = gpu.loaded
    ? Math.min(mem.model_vram?.[gpu.loaded] ?? mem.vram_used, mem.vram_used)
    : 0;
  const pct = (bytes: number) => `${Math.min(100, (bytes / mem.vram_total) * 100)}%`;
  return (
    <div className="px-3 pb-2 pt-2" aria-label="GPU memory">
      <div className="flex items-baseline justify-between gap-2 text-xs">
        <span className="min-w-0 truncate text-ink-2">
          GPU memory{" "}
          <span className="font-mono tabular-nums text-ink">
            {(mem.vram_used / 2 ** 30).toFixed(1)} / {formatGB(mem.vram_total)}
          </span>
        </span>
        <span className="shrink-0 font-mono tabular-nums text-ink-3">Busy {mem.busy_percent}%</span>
      </div>
      <div
        role="img"
        aria-label={`${formatGB(mem.vram_used)} of ${formatGB(mem.vram_total)} used`}
        className="mt-1.5 flex h-1.5 overflow-hidden rounded-full bg-white/[0.06]"
      >
        {model && <span className={cn("h-full", model.bg)} style={{ width: pct(own) }} />}
        <span className="h-full bg-ink-4" style={{ width: pct(mem.vram_used - own) }} />
      </div>
      <div className="mt-1 flex items-center gap-1.5 text-3xs text-ink-3">
        {model ? (
          <>
            <span className={cn("h-1.5 w-1.5 rounded-full", model.bg)} />
            <span>
              {model.name} · {formatGB(own)}
            </span>
          </>
        ) : (
          <span>Nothing loaded</span>
        )}
        {mem.vram_used > own && (
          <span className="ml-auto">Other {formatGB(mem.vram_used - own)}</span>
        )}
      </div>
    </div>
  );
}

/** Overview → Local AI: the GPU's memory, then Jeff, Whisper and (with the GPU queue) Qwen. */
export function LocalAI() {
  const { state } = useStore();
  const saved = useSaved30();
  const navigate = useNavigate();
  const rows = (state.ai_health ?? []).filter((s) => aiName[s.service]);
  if (!rows.some((s) => s.status !== "off")) return null;
  const qwenQueued = (state.gpu?.queue ?? []).filter((j) => j.model === "qwen").length;
  return (
    <section aria-label="Local AI" className="card">
      <header className="card-header">
        <Cpu size={14} className="text-ink-3" />
        <h2 className="text-sm font-medium text-ink">Local AI</h2>
      </header>
      {state.gpu?.enabled && <GpuMemory gpu={state.gpu} />}
      {state.gpu?.enabled && saved != null && (
        <p className="px-3 pb-1 text-xs text-ink-3">
          Saved <span className="font-mono tabular-nums text-ok">{formatSmallMoney(saved)}</span> in
          the last 30 days
        </p>
      )}
      <div className="p-1.5">
        {rows.map((s: AIHealth) => {
          const bad = s.status === "slow" || s.status === "down";
          return (
            <button
              key={s.service}
              className="list-row !h-auto w-full flex-col !items-stretch gap-0 py-1.5 text-left"
              aria-label={`${aiName[s.service]} ${s.status}`}
              title={s.error || undefined}
              onClick={() => navigate(aiSettingsPath(s.service))}
            >
              <span data-row className="flex min-h-5 items-center gap-2">
                <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", dot[s.status])} />
                <span className="min-w-0 flex-1 truncate text-ink">
                  {aiName[s.service]}
                  <span className="text-ink-3">
                    {" "}
                    · {state.gpu?.enabled ? gpuModels[s.service].role : aiRole[s.service]}
                  </span>
                </span>
                <span className={cn("min-w-9 text-right text-xs", tone[s.status])}>
                  {s.status === "ok" && s.state ? gpuWord[s.state] : word[s.status]}
                  {s.queued ? ` · ${s.queued} queued` : ""}
                </span>
                {s.status !== "off" && (
                  <span className="w-32 whitespace-nowrap text-right font-mono text-xs tabular-nums text-ink-3 max-[420px]:w-auto">
                    {s.median_ms ? `${s.median_ms} ms` : "—"}
                    {s.last_at ? ` · ${ago(s.last_at)}` : ""}
                  </span>
                )}
              </span>
              {bad && (s.error || s.since) && (
                <span className="truncate pl-3.5 text-xs text-ink-3">
                  {[
                    s.error && aiErrorText(s.error),
                    s.since && `for ${duration(Date.now() - Date.parse(s.since))}`,
                  ]
                    .filter((part): part is string => Boolean(part))
                    .map(capitalize)
                    .join(" · ")}
                </span>
              )}
            </button>
          );
        })}
        {state.gpu?.enabled && (
          <div
            className="list-row !h-auto w-full flex-col !items-stretch gap-0 py-1.5"
            aria-label="Qwen"
          >
            <span data-row className="flex min-h-5 items-center gap-2">
              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-ok" />
              <span className="min-w-0 flex-1 truncate text-ink">
                {gpuModels.qwen.name}
                <span className="text-ink-3"> · {gpuModels.qwen.role}</span>
              </span>
              <span className="min-w-9 text-right text-xs text-ink-2">
                {gpuWord[state.gpu.loaded === "qwen" ? state.gpu.state : "off"]}
                {qwenQueued ? ` · ${qwenQueued} queued` : ""}
              </span>
              <span className="w-32 text-right max-[420px]:w-auto" />
            </span>
          </div>
        )}
      </div>
    </section>
  );
}

import { formatGB, formatMs, gpuModels } from "@/lib/aiHealth";
import { formatCount, formatPrice, formatSmallMoney } from "@/lib/format/number";
import { duration } from "@/lib/format/time";
import type { GPUModelName, MetricGPU } from "@/types";

const secs = (sec: number) => duration(sec * 1000);

/** GPU time per day, one stack per day with a segment per model: loaded time dim, busy time solid. */
function GpuChart({ days, gpu }: { days: string[]; gpu: MetricGPU }) {
  const models = gpu.models.map((m) => m.model);
  const cell = (day: string, model: GPUModelName) =>
    gpu.daily.find((d) => d.day === day && d.model === model);
  const totals = days.map((day) =>
    models.reduce((sum, model) => sum + (cell(day, model)?.loaded_sec ?? 0), 0),
  );
  const max = Math.max(1, ...totals);
  const width = 420 / days.length;
  return (
    <figure className="min-w-0 rounded-lg border border-white/[0.06] p-3">
      <figcaption className="mb-3 flex flex-wrap justify-between gap-x-3 gap-y-1 text-xs text-ink-2">
        <span>GPU time per day</span>
        <span className="flex gap-3">
          {models.map((model) => (
            <span key={model} className="flex items-center gap-1">
              <span className={`h-1.5 w-1.5 rounded-full ${gpuModels[model].bg}`} />
              {gpuModels[model].name}
            </span>
          ))}
        </span>
      </figcaption>
      <svg
        role="img"
        aria-label="GPU time per day"
        viewBox="0 0 420 100"
        className="h-24 w-full"
        preserveAspectRatio="none"
      >
        {days.map((day, i) => {
          let y = 96;
          return (
            <g key={day}>
              {models.map((model) => {
                const c = cell(day, model);
                if (!c || c.loaded_sec <= 0) return null;
                const h = Math.max(1, (c.loaded_sec / max) * 90);
                const busy = Math.min(h, (c.busy_sec / max) * 90);
                y -= h;
                const x = i * width + 1;
                const w = Math.max(1, width - 3);
                return (
                  <g key={model} className={gpuModels[model].fill}>
                    <rect x={x} y={y} width={w} height={h} opacity="0.35">
                      <title>
                        {day} · {gpuModels[model].name}: {secs(c.loaded_sec)} loaded,{" "}
                        {secs(c.busy_sec)} busy
                      </title>
                    </rect>
                    {busy > 0 && <rect x={x} y={y + h - busy} width={w} height={busy} />}
                  </g>
                );
              })}
            </g>
          );
        })}
      </svg>
      <div className="mt-1 flex justify-between font-mono text-3xs text-ink-4">
        <span>{days[0]}</span>
        <span>Bright: working · Dim: loaded</span>
        <span>{days.at(-1)}</span>
      </div>
    </figure>
  );
}

const head = "py-1 text-right font-normal";
const narrow = "max-[480px]:hidden";

/** What the local models saved: cloud cost avoided, minus the electricity they drew. */
function SavingsTiles({ gpu }: { gpu: MetricGPU }) {
  const t = gpu.totals;
  const tiles = [
    { label: "Saved", value: formatSmallMoney(t.saved_usd), tone: "text-ok", big: true },
    { label: "Cloud cost", value: formatSmallMoney(t.cloud_usd), tone: "text-ink" },
    {
      label: "Electricity",
      value: formatSmallMoney(t.power_usd),
      tone: "text-ink",
      note: `${t.kwh < 0.1 ? (t.kwh * 1000).toFixed(1) + " Wh" : t.kwh.toFixed(2) + " kWh"}`,
    },
  ];
  return (
    <div className="grid grid-cols-3 gap-2" aria-label="GPU savings">
      {tiles.map((tile) => (
        <div key={tile.label} className="min-w-0 rounded-lg bg-white/[0.03] p-3">
          <div className="truncate text-2xs text-ink-3">{tile.label}</div>
          <div
            className={`mt-1 truncate font-mono tabular-nums ${tile.tone} ${tile.big ? "text-xl" : "text-lg"}`}
          >
            {tile.value}
          </div>
          {tile.note && <div className="mt-1 text-3xs text-ink-3">{tile.note}</div>}
        </div>
      ))}
    </div>
  );
}

/** Metrics dashboard → GPU: time per day by model and a row per model. */
export function GpuMetrics({
  days,
  dates,
  gpu,
}: {
  days: number;
  dates: string[];
  gpu: MetricGPU;
}) {
  if (gpu.models.length === 0) return null;
  return (
    <div className="mt-3 grid gap-3" aria-label="GPU usage">
      <SavingsTiles gpu={gpu} />
      <GpuChart days={dates} gpu={gpu} />
      <div className="text-xs text-ink-2">
        <h3 className="mb-2 font-medium text-ink">GPU by model · {days} days</h3>
        <table className="w-full table-fixed text-left">
          <thead className="text-3xs uppercase tracking-wide text-ink-3">
            <tr>
              <th className="w-[28%] py-1 font-normal">Model</th>
              <th className={head}>Jobs</th>
              <th className={head}>GPU time</th>
              <th className={head}>Share</th>
              <th className={`${head} ${narrow}`}>Avg load</th>
              <th className={`${head} ${narrow}`}>Avg wait</th>
              <th className={`${head} ${narrow}`}>VRAM</th>
              <th className={`${head} ${narrow}`}>Cloud</th>
              <th className={head}>Saved</th>
            </tr>
          </thead>
          <tbody className="font-mono tabular-nums">
            {gpu.models.map((m) => (
              <tr key={m.model} className="border-t border-white/[0.06]">
                <td className="truncate py-1 font-sans text-ink-2">
                  <span
                    className={`mr-1.5 inline-block h-1.5 w-1.5 rounded-full ${gpuModels[m.model].bg}`}
                  />
                  {gpuModels[m.model].name}
                </td>
                <td
                  className="py-1 text-right"
                  title={Object.entries(m.jobs_by_kind)
                    .map(([kind, n]) => `${n} ${kind}`)
                    .join(" · ")}
                >
                  {m.jobs}
                </td>
                <td
                  className="py-1 text-right"
                  title={`${secs(m.busy_sec)} busy · ${m.loads} loads`}
                >
                  {secs(m.loaded_sec)}
                </td>
                <td className="py-1 text-right text-ink">{Math.round(m.share_pct)}%</td>
                <td className={`py-1 text-right ${narrow}`}>
                  {m.loads ? formatMs(m.avg_load_ms) : "—"}
                </td>
                <td className={`py-1 text-right ${narrow}`}>
                  {m.jobs ? formatMs(m.avg_wait_ms) : "—"}
                </td>
                <td className={`py-1 text-right ${narrow}`}>
                  {m.vram_bytes ? formatGB(m.vram_bytes) : "—"}
                </td>
                <td
                  className={`py-1 text-right ${narrow}`}
                  title={
                    m.model === "whisper"
                      ? `${m.audio_minutes.toFixed(1)} audio minutes`
                      : `${formatCount(m.in_tokens)} in / ${formatCount(m.out_tokens)} out tokens`
                  }
                >
                  {formatSmallMoney(m.cloud_usd)}
                </td>
                <td
                  className="py-1 text-right text-ok"
                  title={`${formatSmallMoney(m.cloud_usd)} cloud − ${formatSmallMoney(m.power_usd)} electricity`}
                >
                  {formatSmallMoney(m.saved_usd)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-2 text-3xs text-ink-4">
          GPU time is how long a model sat on the card, counted on the day it loaded. Priced like
          OpenAI Whisper ({formatPrice(gpu.prices.whisper_per_minute_usd)}/min) and Claude Haiku 5.5
          ({formatPrice(gpu.prices.route_input_per_mtok_usd)} /{" "}
          {formatPrice(gpu.prices.route_output_per_mtok_usd)} per M tokens); electricity at{" "}
          {formatPrice(gpu.prices.kwh_usd)}/kWh.
        </p>
      </div>
    </div>
  );
}

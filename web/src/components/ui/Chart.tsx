import { useEffect, useRef, useState } from "react";

// Charts inside report markdown: a fenced ```chart block holding a JSON spec.
//   {"type":"bar"|"hbar"|"line","title":"","unit":"","x":["A","B"],"series":[{"name":"","values":[1,null]}]}
// Plain SVG/HTML, no dependency. Colours are the dataviz skill's dark-surface categorical steps,
// assigned in fixed order. Text always wears ink tokens, never the series colour.

export interface ChartSpec {
  type: "bar" | "hbar" | "line";
  title: string;
  unit?: string;
  x: string[];
  series: { name: string; values: (number | null)[] }[];
}

const COLORS = ["#3987e5", "#d95926", "#199e70", "#c98500", "#d55181", "#9085e9"];
const MAX_SERIES = COLORS.length;

export function parseChart(source: string): ChartSpec | null {
  try {
    const raw = JSON.parse(source);
    if (!raw || !["bar", "hbar", "line"].includes(raw.type)) return null;
    if (!Array.isArray(raw.x) || raw.x.length === 0) return null;
    if (!Array.isArray(raw.series) || raw.series.length === 0) return null;
    const x = raw.x.map(String);
    const series = raw.series.slice(0, MAX_SERIES).map((item: any) => {
      if (!item || !Array.isArray(item.values)) throw new Error("bad series");
      return {
        name: String(item.name ?? ""),
        values: x.map((_: string, i: number) =>
          typeof item.values[i] === "number" && Number.isFinite(item.values[i])
            ? item.values[i]
            : null,
        ),
      };
    });
    return {
      type: raw.type,
      title: String(raw.title ?? ""),
      unit: raw.unit ? String(raw.unit) : undefined,
      x,
      series,
    };
  } catch {
    return null;
  }
}

const PREFIX_UNITS = new Set(["$", "€", "£"]);
function fmt(value: number, unit?: string, compact = false): string {
  const text = value.toLocaleString("en-US", {
    maximumFractionDigits: compact || Math.abs(value) >= 100 ? 0 : 2,
    notation: compact && Math.abs(value) >= 10000 ? "compact" : "standard",
  });
  if (!unit) return text;
  if (PREFIX_UNITS.has(unit)) return unit + text;
  return unit.length <= 2 ? text + unit : `${text} ${unit}`;
}

/** Round-number ticks from 0 (or the data minimum) up past the maximum. */
function ticks(min: number, max: number, count = 4): number[] {
  const lo = Math.min(0, min);
  const hi = max <= lo ? lo + 1 : max;
  const raw = (hi - lo) / count;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * pow).find((s) => s >= raw) ?? raw;
  const out: number[] = [];
  for (let v = Math.floor(lo / step) * step; v < hi + step * 0.999; v += step) {
    out.push(Number(v.toFixed(10)));
    if (v >= hi) break;
  }
  return out;
}

function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    setWidth(el.clientWidth);
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width] as const;
}

function clip(text: string, chars: number) {
  return text.length > chars ? text.slice(0, Math.max(1, chars - 1)).trimEnd() + "…" : text;
}

const AXIS = "rgba(255,255,255,0.12)";
const GRID = "rgba(255,255,255,0.06)";
const TICK = "#7c7c86";
const INK2 = "#b4b4bc";

function allValues(spec: ChartSpec) {
  return spec.series.flatMap((s) => s.values).filter((v): v is number => v !== null);
}

function VerticalBars({ spec, width }: { spec: ChartSpec; width: number }) {
  const vals = allValues(spec);
  const t = ticks(Math.min(...vals), Math.max(...vals));
  const lo = t[0];
  const hi = t[t.length - 1];
  const left = 8 + Math.max(...t.map((v) => fmt(v, undefined, true).length)) * 6.5;
  const right = 6;
  const top = 18;
  const plotW = Math.max(40, width - left - right);
  const band = plotW / spec.x.length;
  const labelChars = Math.max(3, Math.floor((band - 4) / 6));
  // Long labels wrap onto up to three lines.
  const lines = (label: string) => {
    const words = label.split(/\s+/);
    const out: string[] = [];
    let cur = "";
    for (const w of words) {
      if ((cur + " " + w).trim().length > labelChars && cur) {
        out.push(cur);
        cur = w;
      } else cur = (cur + " " + w).trim();
    }
    out.push(cur);
    return out
      .slice(0, 3)
      .map((l, i, a) => (i === a.length - 1 && out.length > 3 ? l + "…" : clip(l, labelChars)));
  };
  const rows = Math.max(...spec.x.map((l) => lines(l).length));
  const height = top + 170 + rows * 13 + 8;
  const base = top + 170;
  const y = (v: number) => base - ((v - lo) / (hi - lo)) * 170;
  const n = spec.series.length;
  const groupW = Math.min(band * 0.72, 56 * n);
  const barW = Math.max(3, (groupW - (n - 1) * 2) / n);
  const showValues = barW >= 30 || (n === 1 && band >= 34);
  return (
    <svg width={width} height={height} role="img" aria-label={spec.title} className="block">
      {t.map((v) => (
        <g key={v}>
          <line x1={left} x2={left + plotW} y1={y(v)} y2={y(v)} stroke={v === 0 ? AXIS : GRID} />
          <text x={left - 6} y={y(v) + 3.5} textAnchor="end" fontSize="11" fill={TICK}>
            {fmt(v, undefined, true)}
          </text>
        </g>
      ))}
      {spec.x.map((label, i) => {
        const cx = left + band * i + band / 2;
        return (
          <g key={i}>
            <title>{label}</title>
            {lines(label).map((l, k) => (
              <text
                key={k}
                x={cx}
                y={base + 15 + k * 13}
                textAnchor="middle"
                fontSize="11"
                fill={INK2}
              >
                {l}
              </text>
            ))}
            {spec.series.map((s, j) => {
              const v = s.values[i];
              if (v === null) return null;
              const x0 = cx - groupW / 2 + (groupW - (n * barW + (n - 1) * 2)) / 2 + j * (barW + 2);
              const y0 = y(Math.max(v, 0));
              const h = Math.max(1, Math.abs(y(v) - y(0)));
              const r = Math.min(4, barW / 2, h);
              return (
                <g key={j}>
                  <title>{`${s.name ? s.name + ", " : ""}${label}: ${fmt(v, spec.unit)}`}</title>
                  <path
                    d={`M${x0},${y0 + h} V${y0 + r} Q${x0},${y0} ${x0 + r},${y0} H${x0 + barW - r} Q${x0 + barW},${y0} ${x0 + barW},${y0 + r} V${y0 + h} Z`}
                    fill={COLORS[j]}
                  />
                  {showValues && (
                    <text
                      x={x0 + barW / 2}
                      y={y0 - 4}
                      textAnchor="middle"
                      fontSize="11"
                      fill="#ececef"
                    >
                      {fmt(v, undefined, true)}
                    </text>
                  )}
                </g>
              );
            })}
          </g>
        );
      })}
    </svg>
  );
}

/** Horizontal bars as HTML: each label gets its own full-width line, so long names wrap freely. */
function HorizontalBars({ spec }: { spec: ChartSpec }) {
  const vals = allValues(spec);
  const max = Math.max(...vals, 0);
  const min = Math.min(...vals, 0);
  const span = max - min || 1;
  return (
    <ul className="space-y-3">
      {spec.x.map((label, i) => (
        <li key={i} className="min-w-0">
          <p className="mb-1 break-words text-[0.8125rem] leading-4 text-ink-2">{label}</p>
          <div className="space-y-1">
            {spec.series.map((s, j) => {
              const v = s.values[i];
              return (
                <div key={j} className="flex items-center gap-2">
                  <div className="relative h-4 min-w-0 flex-1" title={s.name}>
                    {v !== null && (
                      <div
                        className="absolute inset-y-0 rounded-r-[4px]"
                        style={{
                          background: COLORS[j],
                          left: `${((Math.min(v, 0) - min) / span) * 100}%`,
                          width: `max(2px, ${(Math.abs(v) / span) * 100}%)`,
                        }}
                      />
                    )}
                  </div>
                  <span className="w-20 shrink-0 text-right text-xs tabular-nums text-ink">
                    {v === null ? "n/a" : fmt(v, spec.unit)}
                  </span>
                </div>
              );
            })}
          </div>
        </li>
      ))}
    </ul>
  );
}

function Lines({ spec, width }: { spec: ChartSpec; width: number }) {
  const vals = allValues(spec);
  const t = ticks(Math.min(...vals), Math.max(...vals));
  const lo = vals.length && Math.min(...vals) > 0 ? Math.min(...vals) : t[0];
  const lo2 = Math.min(t[0], lo);
  const hi = t[t.length - 1];
  const left = 8 + Math.max(...t.map((v) => fmt(v, undefined, true).length)) * 6.5;
  const right = 14;
  const top = 12;
  const H = 180;
  const plotW = Math.max(40, width - left - right);
  const n = spec.x.length;
  const px = (i: number) => left + (n === 1 ? plotW / 2 : (plotW * i) / (n - 1));
  const y = (v: number) => top + H - ((v - lo2) / (hi - lo2)) * H;
  const every = Math.max(1, Math.ceil(n / Math.max(2, Math.floor(plotW / 44))));
  const chars = Math.max(4, Math.floor(((plotW / n) * every) / 6.2));
  const last = spec.series.map((s) => {
    for (let i = n - 1; i >= 0; i--) if (s.values[i] !== null) return i;
    return -1;
  });
  // The series ending lower labels below its point, so end labels never collide.
  const endVal = (j: number) => (last[j] >= 0 ? (spec.series[j].values[last[j]] as number) : 0);
  const below = spec.series.map((_, j) =>
    spec.series.some((_o, k) => k !== j && endVal(k) > endVal(j)),
  );
  return (
    <svg width={width} height={top + H + 30} role="img" aria-label={spec.title} className="block">
      {t.map((v) => (
        <g key={v}>
          <line x1={left} x2={left + plotW} y1={y(v)} y2={y(v)} stroke={v === lo2 ? AXIS : GRID} />
          <text x={left - 6} y={y(v) + 3.5} textAnchor="end" fontSize="11" fill={TICK}>
            {fmt(v, undefined, true)}
          </text>
        </g>
      ))}
      {spec.x.map((label, i) =>
        i % every === 0 || i === n - 1 ? (
          <text
            key={i}
            x={px(i)}
            y={top + H + 18}
            textAnchor={i === 0 ? "start" : i === n - 1 ? "end" : "middle"}
            fontSize="11"
            fill={INK2}
          >
            {clip(label, chars)}
          </text>
        ) : null,
      )}
      {spec.series.map((s, j) => {
        let d = "";
        let pen = false;
        s.values.forEach((v, i) => {
          if (v === null) pen = false;
          else {
            d += `${pen ? "L" : "M"}${px(i)},${y(v)}`;
            pen = true;
          }
        });
        return (
          <g key={j}>
            <path
              d={d}
              fill="none"
              stroke={COLORS[j]}
              strokeWidth="2"
              strokeLinejoin="round"
              strokeLinecap="round"
            />
            {s.values.map((v, i) =>
              v === null ? null : (
                <circle
                  key={i}
                  cx={px(i)}
                  cy={y(v)}
                  r="3.5"
                  fill={COLORS[j]}
                  stroke="#111114"
                  strokeWidth="2"
                >
                  <title>{`${s.name ? s.name + ", " : ""}${spec.x[i]}: ${fmt(v, spec.unit)}`}</title>
                </circle>
              ),
            )}
            {last[j] >= 0 && (
              <text
                x={Math.min(px(last[j]), left + plotW)}
                y={y(s.values[last[j]] as number) + (below[j] ? 17 : -9)}
                textAnchor="end"
                fontSize="11"
                fill="#ececef"
              >
                {fmt(s.values[last[j]] as number, spec.unit)}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
}

export default function Chart({ spec }: { spec: ChartSpec }) {
  const [ref, width] = useWidth();
  const multi = spec.series.length > 1;
  const hasData = allValues(spec).length > 0;
  return (
    <figure className="not-prose my-4 min-w-0 rounded-lg border border-line bg-panel px-3 py-3">
      <figcaption className="mb-2 space-y-1">
        <span className="block break-words text-[0.8125rem] font-medium leading-5 text-ink">
          {spec.title}
          {spec.unit && <span className="ml-1.5 font-normal text-ink-3">{spec.unit}</span>}
        </span>
        {multi && (
          <span className="flex flex-wrap gap-x-3 gap-y-0.5">
            {spec.series.map((s, j) => (
              <span key={j} className="inline-flex items-center gap-1.5 text-2xs text-ink-2">
                <span
                  aria-hidden
                  className="h-2 w-2 rounded-[2px]"
                  style={{ background: COLORS[j] }}
                />
                {s.name}
              </span>
            ))}
          </span>
        )}
      </figcaption>
      <div ref={ref} className="min-w-0" aria-hidden>
        {!hasData ? (
          <p className="text-xs text-ink-3">No data</p>
        ) : spec.type === "hbar" ? (
          <HorizontalBars spec={spec} />
        ) : width > 0 && spec.type === "bar" ? (
          <VerticalBars spec={spec} width={width} />
        ) : width > 0 ? (
          <Lines spec={spec} width={width} />
        ) : null}
      </div>
      <table className="sr-only">
        <caption>{spec.title}</caption>
        <thead>
          <tr>
            <th scope="col" />
            {spec.series.map((s, j) => (
              <th key={j} scope="col">
                {s.name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {spec.x.map((label, i) => (
            <tr key={i}>
              <th scope="row">{label}</th>
              {spec.series.map((s, j) => (
                <td key={j}>
                  {s.values[i] === null ? "n/a" : fmt(s.values[i] as number, spec.unit)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}

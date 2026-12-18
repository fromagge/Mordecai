import { useCallback, useEffect, useState } from "react";
import { Activity, Download, Pause, Play, Trash2 } from "lucide-react";
import { api } from "@/api/client";
import type { UsageEvent, UsageRow, UsageSummary } from "@/types";
import { confirmDialog, toastError } from "@/components/ui/Dialogs";
import { cn } from "@/lib/util";
import { flush, KNOWN_VIEWS, setUsagePaused, usagePaused } from "@/lib/usage";
import { Chart } from "@/features/overview/OverviewMetrics";
import { agoFromMs, duration } from "@/lib/format/time";

type Device = "" | "phone" | "tablet" | "desktop";

const minutes = (ms: number) => Math.round(ms / 60_000);

/** Every day from since to today, so quiet days show as gaps. */
function dayRange(since: string) {
  const out: string[] = [];
  for (
    let date = new Date(`${since}T00:00:00Z`);
    date.toISOString().slice(0, 10) <= new Date().toISOString().slice(0, 10);
    date.setUTCDate(date.getUTCDate() + 1)
  )
    out.push(date.toISOString().slice(0, 10));
  return out;
}

/** The integration a node method belongs to: "slack.history" -> "slack". */
const service = (method: string) => method.split(".")[0];

function Table({
  title,
  empty,
  head,
  rows,
}: {
  title: string;
  empty: string;
  head: string[];
  rows: (string | number)[][];
}) {
  return (
    <div className="min-w-0">
      <h3 className="mb-1.5 text-xs font-medium text-ink">{title}</h3>
      {rows.length === 0 ? (
        <p className="text-xs text-ink-3">{empty}</p>
      ) : (
        <table className="w-full table-fixed text-left text-xs text-ink-2">
          <thead className="text-3xs uppercase tracking-wide text-ink-3">
            <tr>
              {head.map((text, i) => (
                <th key={text} className={cn("py-1 font-normal", i ? "w-[5.5rem] text-right" : "")}>
                  {text}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => (
              <tr key={i} className="border-t border-white/[0.04]">
                {row.map((value, j) => (
                  <td
                    key={j}
                    className={cn(
                      "py-1.5",
                      j ? "text-right font-mono text-ink-3" : "truncate text-ink-2",
                    )}
                    title={j ? undefined : String(value)}
                  >
                    {value}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

/** Settings → Usage: how Mordecai gets used, from the trail the hub keeps (lib/usage.ts). */
export default function UsageSection() {
  const [days, setDays] = useState(30);
  const [device, setDevice] = useState<Device>("");
  const [sum, setSum] = useState<UsageSummary>();
  const [trail, setTrail] = useState<UsageEvent[]>([]);
  const [paused, setPaused] = useState(usagePaused);
  const [error, setError] = useState("");

  const load = useCallback(() => {
    setError("");
    Promise.all([api.usage(days, device || undefined), api.usageTrail(40)])
      .then(([usageSummary, events]) => {
        setSum(usageSummary);
        setTrail(events);
      })
      .catch((value) => setError(String(value?.message ?? value)));
  }, [days, device]);
  useEffect(() => {
    flush(); // what was just done here counts too
    const setTimeoutItem = window.setTimeout(load, 300);
    return () => window.clearTimeout(setTimeoutItem);
  }, [load]);

  const rows = sum?.rows ?? [];
  const views = rows
    .filter((row) => row.kind === "view")
    .sort((first, second) => second.ms - first.ms);
  const actions = rows.filter((row) => row.kind === "action" || row.kind === "key").slice(0, 20);
  const services = Object.values(
    rows
      .filter((row) => row.kind === "call")
      .reduce<Record<string, { name: string; count: number; views: Set<string>; last: number }>>(
        (acc, row) => {
          const data = (acc[service(row.name)] ??= {
            name: service(row.name),
            count: 0,
            views: new Set(),
            last: 0,
          });
          data.count += row.count;
          data.views.add(row.view.split("/")[0]);
          data.last = Math.max(data.last, row.last);
          return acc;
        },
        {},
      ),
  ).sort((first, second) => second.count - first.count);
  const seen = new Set(views.map((viewItem) => viewItem.view));
  const unused = KNOWN_VIEWS.filter((text) => !seen.has(text));
  const total = views.reduce((total, view) => total + view.ms, 0);
  const dates = sum ? dayRange(sum.since) : [];
  const perDay = new Map((sum?.days ?? []).map((data) => [data.day, data]));

  const exportAll = async () => {
    try {
      const [summary, events] = await Promise.all([api.usage(365), api.usageTrail(2000)]);
      const url = URL.createObjectURL(
        new Blob(
          [
            JSON.stringify(
              { exported_at: new Date().toISOString(), summary, trail: events },
              null,
              2,
            ),
          ],
          { type: "application/json" },
        ),
      );
      const assignItem = Object.assign(document.createElement("a"), {
        href: url,
        download: `mordecai-usage-${new Date().toISOString().slice(0, 10)}.json`,
      });
      assignItem.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      toastError(error);
    }
  };
  const clear = async () => {
    if (
      !(await confirmDialog({
        title: "Clear all usage history?",
        body:
          "The trail and the daily counts on the hub are deleted for every device. " +
          "Recording carries on unless paused.",
        confirmLabel: "Clear",
        danger: true,
      }))
    )
      return;
    api.clearUsage().then(load, toastError);
  };
  const togglePause = () => {
    setUsagePaused(!paused);
    setPaused(!paused);
  };

  return (
    <section className="space-y-3" aria-label="Usage" data-usage-off>
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-0 flex-1 basis-80">
          <h2 className="section-heading flex items-center gap-2">
            <Activity size={15} className="text-ink-3" />
            Usage
          </h2>
          <p className="text-xs text-ink-3">
            What you open and use here, kept only on the hub: views and time on screen, controls,
            shortcuts, which integrations each view calls. Never what's on screen or typed. The
            trail is kept 30 days, daily totals a year.
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <button
            className="btn btn-sm"
            onClick={togglePause}
            aria-pressed={paused}
            title="Applies to this browser"
          >
            {paused ? <Play size={12} /> : <Pause size={12} />}
            {paused ? "Resume here" : "Pause here"}
          </button>
          <button className="btn btn-sm" onClick={exportAll}>
            <Download size={12} />
            Export
          </button>
          <button className="btn btn-sm hover:text-err" onClick={clear}>
            <Trash2 size={12} />
            Clear
          </button>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex gap-1" aria-label="Usage range">
          {[7, 30, 90, 365].map((count) => (
            <button
              key={count}
              aria-pressed={days === count}
              className={`btn btn-sm ${days === count ? "bg-white/10 text-ink" : "btn-ghost"}`}
              onClick={() => setDays(count)}
            >
              {count === 365 ? "1 year" : `${count} days`}
            </button>
          ))}
        </div>
        <select
          aria-label="Device"
          className="input w-auto"
          value={device}
          onChange={(event) => setDevice(event.target.value as Device)}
        >
          <option value="">All devices</option>
          <option value="desktop">Desktop</option>
          <option value="tablet">Tablet</option>
          <option value="phone">Phone</option>
        </select>
        {paused && <span className="text-2xs text-warn">Paused in this browser</span>}
      </div>
      {error ? (
        <p role="alert" className="text-sm text-err">
          {error}
        </p>
      ) : !sum ? (
        <p className="text-sm text-ink-3">Loading usage…</p>
      ) : !rows.length ? (
        <p className="card px-4 py-3 text-sm text-ink-3">
          Nothing recorded {device ? `on ${device} ` : ""}in this range yet. Use Mordecai as usual;
          views and controls show up here as you go.
        </p>
      ) : (
        <div className="card space-y-5 p-4 max-md:p-3">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {[
              ["Days active", String(sum.days.length)],
              ["Time on screen", duration(total)],
              ["Views opened", String(views.reduce((total, view) => total + view.count, 0))],
              ["Actions", String(actions.reduce((total, action) => total + action.count, 0))],
            ].map(([label, value]) => (
              <div key={label} className="rounded-lg bg-white/[0.03] p-3">
                <div className="text-2xs text-ink-3">{label}</div>
                <div className="mt-1 truncate font-mono text-xl text-ink">{value}</div>
              </div>
            ))}
          </div>
          {dates.length > 1 && (
            <Chart
              title="Minutes on screen per day"
              days={dates}
              values={dates.map((date) => minutes(perDay.get(date)?.ms ?? 0))}
            />
          )}
          {Object.keys(sum.devices).length > 0 && (
            <p className="text-xs text-ink-3">
              Views by device:{" "}
              {Object.entries(sum.devices)
                .map(([key, count]) => `${key} ${count}`)
                .join(" · ")}
            </p>
          )}
          <div className="grid gap-5 md:grid-cols-2">
            <Table
              title="Views"
              empty="Nothing opened in this range."
              head={["View", "Visits", "Time"]}
              rows={views.map((viewItem: UsageRow) => [
                viewItem.view,
                viewItem.count,
                duration(viewItem.ms),
              ])}
            />
            <Table
              title="Most used controls"
              empty="No controls used in this range."
              head={["Control", "Uses", "Last"]}
              rows={actions.map((action) => [
                `${action.view} · ${action.name}`,
                action.count,
                agoFromMs(action.last),
              ])}
            />
            <Table
              title="Integrations"
              empty="No node calls in this range."
              head={["Service", "Visits", "Last"]}
              rows={services.map((serviceItem) => [
                `${serviceItem.name} (from ${[...serviceItem.views].join(", ")})`,
                serviceItem.count,
                agoFromMs(serviceItem.last),
              ])}
            />
            <div className="min-w-0">
              <h3 className="mb-1.5 text-xs font-medium text-ink">Not opened in this range</h3>
              {unused.length === 0 ? (
                <p className="text-xs text-ink-3">Every view was used.</p>
              ) : (
                <p className="flex flex-wrap gap-1">
                  {unused.map((text) => (
                    <span
                      key={text}
                      className={
                        "rounded bg-white/[0.04] px-1.5 " + "py-0.5 font-mono text-2xs text-ink-3"
                      }
                    >
                      {text}
                    </span>
                  ))}
                </p>
              )}
              <p className="mt-1.5 text-3xs text-ink-4">
                Candidates to improve or remove once a range of real use is in.
              </p>
            </div>
          </div>
          <div>
            <h3 className="mb-1.5 text-xs font-medium text-ink">Recent trail</h3>
            {trail.length === 0 ? (
              <p className="text-xs text-ink-3">Nothing recorded yet.</p>
            ) : (
              <ol className="max-h-72 space-y-0.5 overflow-y-auto font-mono text-2xs text-ink-3">
                {trail.map((event, i) => (
                  <li key={i} className="flex gap-2">
                    <time className="w-20 shrink-0">{agoFromMs(event.at)}</time>
                    <span className="w-12 shrink-0">{event.kind}</span>
                    <span className="min-w-0 truncate text-ink-2">
                      {event.view}
                      {event.name ? ` · ${event.name}` : ""}
                      {event.ms ? ` · ${duration(event.ms)}` : ""}
                    </span>
                    <span className="ml-auto shrink-0 max-sm:hidden">{event.device}</span>
                  </li>
                ))}
              </ol>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

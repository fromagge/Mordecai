import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight } from "lucide-react";
import { api } from "@/api/client";
import type { Investigation, InvestigationSummary } from "@/types";
import Chart, { parseChart, type ChartSpec } from "@/components/ui/Chart";
import { ComparisonTable, dateLabel, researchPath, sectionHeading } from "./researchParts";

const MAX_CHARTS = 4;

/** Pulls the ```chart blocks out of report markdown, and counts its markdown tables. */
function extractVisuals(md: string) {
  const charts: ChartSpec[] = [];
  const rest = md.replace(/^```chart[^\n]*\n([\s\S]*?)^```[ \t]*$/gm, (_, body: string) => {
    const spec = parseChart(body);
    if (spec) charts.push(spec);
    return "";
  });
  const tables = (rest.match(/^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/gm) ?? []).filter(
    (line) => line.includes("|"),
  ).length;
  return { charts, tables };
}

/** The newest finished report's comparison table and charts, so they show without opening it. */
export default function LatestFindings({
  slug,
  list,
}: {
  slug: string;
  list: InvestigationSummary[];
}) {
  const latest = useMemo(
    () =>
      list.filter((item) => item.status === "done").sort((a, b) => b.at.localeCompare(a.at))[0] ??
      null,
    [list],
  );
  const [report, setReport] = useState<Investigation | null | undefined>();
  useEffect(() => {
    setReport(undefined);
    if (!latest) return;
    let live = true;
    api.investigation(slug, latest.id).then(
      (value) => live && setReport(value),
      () => live && setReport(null),
    );
    return () => {
      live = false;
    };
  }, [slug, latest]);
  const visuals = useMemo(() => extractVisuals(report?.method_md ?? ""), [report]);

  if (!latest) return null;
  if (report === undefined)
    return (
      <div className="space-y-2" aria-hidden data-testid="latest-findings-loading">
        <div className="skeleton h-4 w-28 rounded" />
        <div className="skeleton h-40 rounded-lg" />
      </div>
    );
  const hasTable = !!report && report.rows.length > 0;
  if (!report || (!hasTable && visuals.charts.length === 0)) return null;

  const shown = visuals.charts.slice(0, MAX_CHARTS);
  const hiddenCharts = visuals.charts.length - shown.length;
  const remaining = [
    visuals.tables > 0 && `${visuals.tables} more ${visuals.tables === 1 ? "table" : "tables"}`,
    hiddenCharts > 0 && `${hiddenCharts} more ${hiddenCharts === 1 ? "chart" : "charts"}`,
  ].filter(Boolean);
  const href = researchPath(slug, report.id);

  return (
    <section className="space-y-2" aria-label="Latest findings" data-testid="latest-findings">
      <h2 className={sectionHeading}>Latest findings</h2>
      <div className="flex min-w-0 items-baseline gap-3 px-1 text-xs">
        <Link to={href} className="min-w-0 flex-1 truncate text-ink-2 hover:text-ink">
          <span className="text-ink-3">From: </span>
          {report.question}
        </Link>
        <span className="shrink-0 text-ink-3">{dateLabel(report.at)}</span>
      </div>
      {hasTable && <ComparisonTable columns={report.columns} rows={report.rows} />}
      {shown.length > 0 && (
        <div className="grid min-w-0 grid-cols-1 gap-3 lg:grid-cols-2 [&>figure]:my-0">
          {shown.map((spec, index) => (
            <Chart key={index} spec={spec} />
          ))}
        </div>
      )}
      <Link
        to={href}
        className="flex min-h-10 items-center gap-1.5 px-1 text-xs text-ink-3 hover:text-ink"
      >
        See full report
        {remaining.length > 0 && <span className="text-warn">{remaining.join(" and ")}</span>}
        <ArrowRight size={12} className="shrink-0" />
      </Link>
    </section>
  );
}

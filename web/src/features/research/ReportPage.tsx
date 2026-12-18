import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import {
  AlertTriangle,
  Ban,
  ExternalLink,
  Globe,
  MessageSquare,
  Play,
  Telescope,
} from "lucide-react";
import { api } from "@/api/client";
import type { Investigation } from "@/types";
import { Empty } from "@/components/ui/layout";
import Markdown from "@/components/ui/Markdown";
import { formatMoney } from "@/lib/format/number";
import { ToolPageFrame } from "@/features/toolbox/toolParts";
import {
  BackLink,
  ComparisonTable,
  InvestigateButton,
  PickChange,
  StatusMark,
  StepList,
  dateLabel,
  modelLabel,
  reportProse,
  researchPath,
  sectionHeading,
} from "./researchParts";

function Sources({ sources }: { sources: Investigation["sources"] }) {
  if (sources.length === 0)
    return (
      <section className="space-y-2" aria-label="Sources">
        <h2 className={sectionHeading}>Sources</h2>
        <p className="card px-4 py-3 text-sm text-ink-3 max-md:px-3">
          No sources were saved with this report.
        </p>
      </section>
    );
  return (
    <section className="space-y-2" aria-label="Sources">
      <h2 className={sectionHeading}>
        Sources
        <span className="ml-2 font-normal normal-case tracking-normal text-ink-4">
          {sources.length}
        </span>
      </h2>
      <ul className="card divide-y divide-line overflow-hidden">
        {sources.map((source, index) => (
          <li key={index}>
            <a
              href={source.url}
              target="_blank"
              rel="noreferrer"
              className="flex min-h-10 min-w-0 items-start gap-2.5 px-4 py-2 hover:bg-white/[0.03] max-md:px-3"
            >
              {source.blocked ? (
                <Ban size={13} className="mt-1 shrink-0 text-warn" />
              ) : source.kind === "video" ? (
                <Play size={13} className="mt-1 shrink-0 text-ink-3" />
              ) : (
                <Globe size={13} className="mt-1 shrink-0 text-ink-3" />
              )}
              <span className="min-w-0 flex-1">
                <span className="block break-words text-[0.8125rem] leading-5 text-ink-2">
                  {source.title}
                </span>
                <span className="block truncate text-2xs text-ink-3">
                  {source.blocked ? "Blocked · " : ""}
                  {source.detail}
                </span>
              </span>
              <ExternalLink size={11} className="mt-1.5 shrink-0 text-ink-4" />
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}

export default function ReportPage() {
  const { slug = "", id = "" } = useParams();
  const [report, setReport] = useState<Investigation | null>();
  useEffect(() => {
    setReport(undefined);
    api.investigation(slug, id).then(setReport, () => setReport(null));
  }, [slug, id]);

  if (report === undefined)
    return (
      <ToolPageFrame testId="research-report">
        <BackLink to={researchPath(slug)}>Back</BackLink>
        <div className="skeleton h-14 rounded" />
        <div className="skeleton h-32 rounded-lg" />
      </ToolPageFrame>
    );
  if (report === null)
    return (
      <ToolPageFrame testId="research-report">
        <BackLink to={researchPath(slug)}>Back</BackLink>
        <Empty icon={Telescope} title="Investigation not found">
          It may have been deleted.
        </Empty>
      </ToolPageFrame>
    );

  const running = report.status === "running";
  return (
    <ToolPageFrame testId="research-report">
      <BackLink to={researchPath(report.slug)}>{report.topic_name}</BackLink>
      <header className="min-w-0 space-y-2">
        <h1 className="break-words font-hoves text-xl font-normal leading-7 tracking-tight text-ink max-md:text-[1.0625rem] max-md:leading-6">
          {report.question}
        </h1>
        <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 text-2xs text-ink-3">
          <StatusMark status={report.status} at={report.at} durationS={report.duration_s} />
          <span>{dateLabel(report.at)}</span>
          <span>{modelLabel(report.model)}</span>
          <span>{formatMoney(report.cost_usd)}</span>
        </div>
        {report.changed_pick && (
          <PickChange from={report.changed_pick.from} to={report.changed_pick.to} />
        )}
        <div className="flex flex-wrap gap-2 pt-1">
          {report.chat_id && (
            <Link to={`/s/${report.chat_id}`} className="btn max-md:min-h-9">
              <MessageSquare size={12} />
              Open as chat
            </Link>
          )}
          <InvestigateButton topic={report.topic_name} />
        </div>
      </header>

      {running ? (
        <section className="space-y-2" aria-label="Progress">
          <h2 className={sectionHeading}>
            Working
            <span className="ml-2 font-normal normal-case tracking-normal text-ink-4">
              Report appears here when done
            </span>
          </h2>
          <div className="card overflow-hidden">
            <StepList steps={report.steps} />
          </div>
        </section>
      ) : (
        <>
          <section className="space-y-2" aria-label="Summary">
            <h2 className={sectionHeading}>Summary</h2>
            <p className="break-words px-1 text-sm leading-6 text-ink">{report.answer}</p>
          </section>
          {report.rows.length === 0 && (
            <section className="space-y-2" aria-label="Comparison">
              <h2 className={sectionHeading}>Comparison</h2>
              <p className="card px-4 py-3 text-sm text-ink-3 max-md:px-3">
                No comparison table was saved with this report.
              </p>
            </section>
          )}
          {report.rows.length > 0 && (
            <section className="space-y-2" aria-label="Comparison">
              <h2 className={sectionHeading}>Comparison</h2>
              <ComparisonTable columns={report.columns} rows={report.rows} />
            </section>
          )}
          {report.method_md && (
            <section className="space-y-2" aria-label="Details">
              <h2 className={sectionHeading}>Details</h2>
              <div className="min-w-0 overflow-hidden px-1">
                <Markdown text={report.method_md} className={reportProse} />
              </div>
            </section>
          )}
          <Sources sources={report.sources} />
          {report.not_verified.length > 0 && (
            <section
              className="space-y-1.5 rounded-lg border border-warn/30 bg-warn/[0.06] px-4 py-3 max-md:px-3"
              aria-label="Not verified"
              data-testid="not-verified"
            >
              <h2 className="flex items-center gap-2 text-2xs font-medium uppercase tracking-[0.08em] text-warn">
                <AlertTriangle size={12} />
                Not verified
              </h2>
              <ul className="space-y-1">
                {report.not_verified.map((text) => (
                  <li key={text} className="flex gap-2 text-[0.8125rem] leading-5 text-ink-2">
                    <span className="text-warn">•</span>
                    <span className="min-w-0 break-words">{text}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {report.folded.length > 0 && (
            <section className="space-y-2" aria-label="Folded into notes">
              <h2 className={sectionHeading}>
                Folded into the topic
                <span className="ml-2 font-normal normal-case tracking-normal text-ink-4">
                  {report.folded.length}
                </span>
              </h2>
              <ul className="card divide-y divide-line overflow-hidden">
                {report.folded.map((fact, index) => (
                  <li key={index} className="flex items-start gap-2.5 px-4 py-2.5 max-md:px-3">
                    <span className="mt-0.5 w-14 shrink-0 text-2xs text-ink-3">{fact.section}</span>
                    <span className="min-w-0 break-words text-[0.8125rem] leading-5 text-ink-2">
                      {fact.text}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}
    </ToolPageFrame>
  );
}

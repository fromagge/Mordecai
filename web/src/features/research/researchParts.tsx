import { useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, ArrowRight, Check, CircleAlert, MessageSquarePlus } from "lucide-react";
import type {
  Confidence,
  InvestigationModel,
  InvestigationStatus,
  InvestigationSummary,
  ReportRow,
  StepState,
} from "@/types";
import { useStore } from "@/store/storeContext";
import { capitalize } from "@/lib/format/text";
import { duration } from "@/lib/format/time";
import { cn } from "@/lib/util";

export const researchPath = (slug: string, id?: string) =>
  id
    ? `/research/${encodeURIComponent(slug)}/investigations/${encodeURIComponent(id)}`
    : `/research/${encodeURIComponent(slug)}`;

/** "9 Oct 2026". */
export const dateLabel = (iso: string) =>
  new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

export const modelLabel = (model: InvestigationModel) => capitalize(model);

/** Markdown inside a report or the notes: small headings, tight lists, nothing oversized. */
export const reportProse =
  "break-words prose-p:my-1.5 prose-p:!leading-6 prose-li:my-0.5 prose-ul:my-2 prose-ol:my-2 " +
  "prose-headings:font-hoves prose-headings:text-ink prose-headings:font-medium " +
  "prose-h1:mb-2 prose-h1:mt-5 prose-h1:!text-base prose-h2:mb-1.5 prose-h2:mt-5 prose-h2:!text-[0.9375rem] " +
  "prose-h3:mb-1 prose-h3:mt-4 prose-h3:!text-sm prose-h4:mb-1 prose-h4:mt-3 prose-h4:!text-sm " +
  "[&>:first-child]:!mt-0 [&>:last-child]:!mb-0";

export const sectionHeading = "px-1 text-2xs font-medium uppercase tracking-[0.08em] text-ink-3";

/** Re-renders every second while something is running, so elapsed times tick. */
export function useNow(active: boolean) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);
  return now;
}

export function BackLink({ to, children }: { to: string; children: ReactNode }) {
  return (
    <Link
      to={to}
      className="flex h-8 w-fit max-w-full items-center gap-1.5 text-sm text-ink-3 hover:text-ink max-md:min-h-10"
    >
      <ArrowLeft size={14} className="shrink-0" />
      <span className="truncate">{children}</span>
    </Link>
  );
}

/** Amber dot that pulses while a job runs. */
export function PulseDot({ className }: { className?: string }) {
  return (
    <span className={cn("relative inline-flex h-2 w-2 shrink-0", className)}>
      <span className="absolute inset-0 animate-ping rounded-full bg-warn/50" />
      <span className="relative h-2 w-2 rounded-full bg-warn" />
    </span>
  );
}

/** Running (amber pulse and elapsed), done (green tick) or failed (red). */
export function StatusMark({
  status,
  at,
  durationS,
}: {
  status: InvestigationStatus;
  at: string;
  durationS: number | null;
}) {
  const now = useNow(status === "running");
  if (status === "running")
    return (
      <span className="inline-flex items-center gap-1.5 text-warn">
        <PulseDot />
        Running · {duration(now - new Date(at).getTime())}
      </span>
    );
  if (status === "failed")
    return (
      <span className="inline-flex items-center gap-1 text-err">
        <CircleAlert size={12} />
        Failed
      </span>
    );
  return (
    <span className="inline-flex items-center gap-1 text-ok">
      <Check size={12} />
      Done{durationS ? ` · ${duration(durationS * 1000)}` : ""}
    </span>
  );
}

const CONFIDENCE: Record<Confidence, { label: string; tone: string }> = {
  high: { label: "High", tone: "text-ok" },
  med: { label: "Med", tone: "text-ink-2" },
  low: { label: "Low", tone: "text-warn" },
};

/** Confidence as a quiet word with a dot; low is amber, never red. */
export function ConfidenceTag({ level, label }: { level: Confidence; label?: boolean }) {
  const { label: text, tone } = CONFIDENCE[level];
  return (
    <span
      className={cn("inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap text-2xs", tone)}
    >
      <span className="h-1.5 w-1.5 rounded-full bg-current" />
      {text}
      {label && <span className="text-ink-3">confidence</span>}
    </span>
  );
}

export function PickChange({ from, to }: { from: string; to: string }) {
  return (
    <span
      className="flex min-w-0 items-center gap-1.5 text-2xs text-accent-hover"
      data-testid="pick-change"
    >
      <span className="shrink-0 font-medium">Changed the pick</span>
      <span className="min-w-0 truncate text-ink-2">{from}</span>
      <ArrowRight size={11} className="shrink-0" />
      <span className="min-w-0 truncate text-ink">{to}</span>
    </span>
  );
}

const STEP_TONE: Record<StepState, string> = {
  done: "text-ink-3",
  running: "text-ink",
  blocked: "text-warn",
};

/** Compact live progress, like tool cards in a chat. */
export function StepList({ steps }: { steps: { text: string; state: StepState }[] }) {
  return (
    <ul className="divide-y divide-white/[0.05]" data-testid="steps">
      {steps.map((step, index) => (
        <li
          key={index}
          className={cn("flex items-start gap-2 px-3 py-2 text-[0.8125rem]", STEP_TONE[step.state])}
        >
          <span className="mt-1.5 flex w-3 shrink-0 justify-center">
            {step.state === "running" ? (
              <PulseDot />
            ) : step.state === "done" ? (
              <Check size={12} className="text-ok" />
            ) : (
              <CircleAlert size={12} />
            )}
          </span>
          <span className="min-w-0 break-words font-mono text-xs leading-6">{step.text}</span>
        </li>
      ))}
    </ul>
  );
}

/** The topic's history: newest first, a rail down the left, one marker per report. */
export function Timeline({ slug, items }: { slug: string; items: InvestigationSummary[] }) {
  return (
    <ol className="relative ml-[0.4375rem] border-l border-line" data-testid="timeline">
      {items.map((item) => (
        <li key={item.id} className="relative" data-testid="investigation-row">
          <span className="absolute -left-[0.5625rem] top-[1.0625rem] flex h-[1.0625rem] w-[1.0625rem] items-center justify-center rounded-full bg-canvas">
            {item.status === "running" ? (
              <PulseDot />
            ) : item.status === "failed" ? (
              <span className="h-2 w-2 rounded-full bg-err" />
            ) : (
              <Check size={12} className="text-ok" strokeWidth={3} />
            )}
          </span>
          <Link
            to={researchPath(slug, item.id)}
            className="block min-w-0 rounded-md py-3 pl-5 pr-2 hover:bg-white/[0.03] max-md:pr-1"
          >
            <p className="line-clamp-3 text-sm leading-5 text-ink">{item.question}</p>
            <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-0.5 text-2xs text-ink-3">
              <StatusMark status={item.status} at={item.at} durationS={item.duration_s} />
              <span>{dateLabel(item.at)}</span>
              <span>{modelLabel(item.model)}</span>
            </div>
            {item.summary && (
              <p className="mt-1.5 line-clamp-2 text-[0.8125rem] leading-5 text-ink-2">
                {item.summary}
              </p>
            )}
            {item.status === "running" && (
              <p className="mt-1.5 text-[0.8125rem] text-ink-3">Working in the background…</p>
            )}
            {item.changed_pick && (
              <div className="mt-1.5">
                <PickChange from={item.changed_pick.from} to={item.changed_pick.to} />
              </div>
            )}
          </Link>
        </li>
      ))}
    </ol>
  );
}

/** Investigations run in a chat (yt-investigate), so the only action is opening one in Personal. */
export function InvestigateButton({ topic, className }: { topic?: string; className?: string }) {
  const { state, startChatWith } = useStore();
  const personal = state.projects.find((item) => item.name.trim().toLowerCase() === "personal");
  if (!personal) return null;
  const prompt = `Investigate: ${topic || "<topic>"} — use yt-investigate and save with research_add`;
  return (
    <button
      className={className ?? "btn max-md:min-h-9"}
      onClick={() => startChatWith(personal.id, prompt)}
    >
      <MessageSquarePlus size={12} />
      {topic ? "Investigate in a chat" : "New research"}
    </button>
  );
}

const cell =
  "border border-line-strong px-2.5 py-1.5 text-left align-top text-[0.8125rem] leading-5";

/** Wide screens: a real table, scrolling inside its own box. */
function WideTable({ columns, rows }: { columns: string[]; rows: ReportRow[] }) {
  return (
    <div className="overflow-x-auto max-md:hidden">
      <table className="w-full min-w-[40rem] border-collapse" data-testid="report-table">
        <thead>
          <tr>
            {[...columns, "Confidence"].map((name) => (
              <th
                key={name}
                className={cell + " whitespace-nowrap bg-white/[0.03] font-semibold text-ink"}
              >
                {name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={index}>
              {row.cells.map((text, col) => (
                <td
                  key={col}
                  className={cell + (col === 0 ? " font-medium text-ink" : " text-ink-2")}
                >
                  {text}
                </td>
              ))}
              <td className={cell + " min-w-[11rem]"}>
                <ConfidenceTag level={row.confidence} />
                <p className="mt-0.5 text-2xs leading-4 text-ink-3">{row.note}</p>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Phones: each row reflows to a stacked block, so nothing scrolls sideways. */
function StackedRows({ columns, rows }: { columns: string[]; rows: ReportRow[] }) {
  return (
    <ul
      className="divide-y divide-line overflow-hidden rounded-lg border border-line md:hidden"
      data-testid="report-stack"
    >
      {rows.map((row, index) => (
        <li key={index} className="space-y-1.5 px-3 py-2.5">
          <div className="flex items-start justify-between gap-3">
            <p className="min-w-0 break-words text-sm font-medium leading-5 text-ink">
              {row.cells[0]}
            </p>
            <ConfidenceTag level={row.confidence} />
          </div>
          <dl className="space-y-1">
            {row.cells.slice(1).map((text, col) => (
              <div key={col}>
                <dt className="text-3xs uppercase tracking-[0.08em] text-ink-4">
                  {columns[col + 1]}
                </dt>
                <dd className="break-words text-[0.8125rem] leading-5 text-ink-2">{text}</dd>
              </div>
            ))}
          </dl>
          <p className="break-words text-2xs leading-4 text-ink-3">{row.note}</p>
        </li>
      ))}
    </ul>
  );
}

/** The report's main comparison table: a real table on wide screens, stacked rows on phones. */
export function ComparisonTable({ columns, rows }: { columns: string[]; rows: ReportRow[] }) {
  return (
    <>
      <WideTable columns={columns} rows={rows} />
      <StackedRows columns={columns} rows={rows} />
    </>
  );
}

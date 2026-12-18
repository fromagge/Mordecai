import { MemoryJob } from "@/features/memory/MemoryJob";
import { useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { ChevronRight, Loader2, Lock, RotateCw } from "lucide-react";
import { api } from "@/api/client";
import type { Session, SessionAnalysis } from "@/types";
import { cn } from "@/lib/util";
import PlainText, { plain } from "@/components/ui/PlainText";
import { capitalize } from "@/lib/format/text";
import { ColorDot } from "@/components/ui/indicators";
import { ago } from "@/lib/format/time";
import { useStore } from "@/store/storeContext";
import { analyze, moveSessions } from "@/lib/actions/sessionActions";
import { newWorkstream } from "@/lib/actions/workstreamActions";

export function Block({
  title,
  right,
  children,
  defaultOpen = true,
  count,
}: {
  title: string;
  right?: ReactNode;
  children: ReactNode;
  defaultOpen?: boolean;
  count?: number;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className="border-b border-white/[0.05] last:border-b-0">
      <div className="flex h-9 items-center gap-2 pl-3 pr-2">
        <button
          className="group/blk flex h-full min-w-0 flex-1 items-center gap-1.5 text-left"
          onClick={() => setOpen(!open)}
          aria-expanded={open}
        >
          <span className="truncate text-xs font-medium text-ink-2 group-hover/blk:text-ink">
            {title}
          </span>
          {count ? <span className="text-2xs tabular-nums text-ink-4">{count}</span> : null}
          <ChevronRight
            size={11}
            className={cn(
              "shrink-0 text-ink-4 opacity-0 transition-[transform,opacity] group-hover/blk:opacity-100",
              open && "rotate-90",
              !open && "opacity-100",
            )}
          />
        </button>
        {right}
      </div>
      {open && <div className="px-3 pb-3.5">{children}</div>}
    </section>
  );
}
function List({ items, mono }: { items?: string[]; mono?: boolean }) {
  if (!items?.length) return null;
  return (
    <ul className="space-y-1">
      {items.map((item, i) => (
        <li
          key={i}
          className={cn(
            "break-words text-xs leading-5 text-ink-2",
            mono && "truncate font-mono text-2xs text-ink-3",
          )}
          title={mono ? item : undefined}
        >
          {mono ? item : <PlainText text={item} />}
        </li>
      ))}
    </ul>
  );
}
type SummaryPart = { label?: string; text?: string; items?: string[] };

// Splits an analysis summary into short labelled paragraphs and bullet groups so it scans on a
// phone: "Goal: …" becomes a small label over its text, "- …" lines become a tight list.
export function summaryParts(md: string): SummaryPart[] {
  const parts: SummaryPart[] = [];
  for (const raw of md.split(/\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const bullet = line.match(/^(?:[-*+]|\d+[.)])\s+(.*)$/);
    const last = parts[parts.length - 1];
    if (bullet) {
      if (last?.items) last.items.push(bullet[1]);
      else parts.push({ items: [bullet[1]] });
      continue;
    }
    const head = line.match(/^(?:\*\*)?([A-Z][\w ]{0,22}?)(?:\*\*)?:(?:\*\*)?\s+(.+)$/);
    if (head && head[1].split(" ").length <= 3)
      parts.push({ label: head[1], text: head[2].charAt(0).toUpperCase() + head[2].slice(1) });
    else parts.push({ text: line });
  }
  return parts;
}

// Ticket status tone from its Jira status name: green when finished, amber while moving.
export function ticketTone(status: string) {
  if (/done|closed|resolved|merged|released/i.test(status)) return "text-ok";
  if (/progress|review|qa|test|develop|block/i.test(status)) return "text-warn";
  return "text-ink-3";
}

// A summary reads as a few short labelled points ("Done: …") in the same label column as the
// properties above. Older prose summaries have no labels: they span the row, and collapsed only
// the first paragraph shows, clamped to three lines.
function SummaryText({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const points = summaryParts(text).flatMap((part) =>
    part.items ? part.items.map((item) => ({ text: item }) as SummaryPart) : [part],
  );
  const labelled = points.filter((part) => part.label);
  const brief = labelled.length >= 2 ? labelled.slice(0, 4) : points.slice(0, 1);
  const shown = open ? points : brief;
  const clipped =
    !open && (points.length > brief.length || (!labelled.length && text.length > 200));
  return (
    <div>
      <div className="grid grid-cols-[5.25rem_minmax(0,1fr)] gap-x-2 gap-y-1 text-xs leading-5">
        {shown.map((part, i) =>
          part.label ? (
            <div key={i} className="contents">
              <span className="text-ink-3">{part.label}</span>
              <PlainText
                text={part.text ?? ""}
                className={cn("text-ink-2", !open && "line-clamp-2 whitespace-normal")}
              />
            </div>
          ) : (
            <PlainText
              key={i}
              text={part.text ?? ""}
              className={cn("col-span-2 text-ink-2", !open && "line-clamp-3 whitespace-normal")}
            />
          ),
        )}
      </div>
      {(clipped || open) && (
        <button
          className="mt-2 flex items-center gap-1 text-2xs text-ink-3 hover:text-ink-2"
          onClick={() => setOpen(!open)}
        >
          {open ? "Show less" : "Show more"}
          <ChevronRight size={10} className={cn("transition-transform", open && "-rotate-90")} />
        </button>
      )}
    </div>
  );
}
const outcomeTone: Record<string, string> = {
  done: "text-ok",
  in_progress: "text-ink-3",
  blocked: "text-err",
  abandoned: "text-ink-4",
  question: "text-warn",
};
const quietField =
  "quiet-field -ml-1 h-7 rounded-md bg-transparent px-1 text-xs text-ink-2 outline-none !min-h-0 " +
  "[@media(hover:hover)]:hover:bg-white/[0.06] [@media(hover:hover)]:hover:text-ink " +
  "[@media(hover:hover)]:focus-visible:bg-white/[0.06]";

// Workstream and ticket rows for the Context panel's property grid
// (two columns: label, value).
export function Classification({ session: session }: { session: Session }) {
  const store = useStore();
  const wss = store.state.workstreams
    .filter((workstream) => workstream.project_id === session.project_id)
    .sort((first, second) => first.sort - second.sort || first.name.localeCompare(second.name));
  const tickets = store.ticketsOf(session.project_id);
  const keys = session.ticket_keys ?? [];
  const workstreamItem = store.workstream(session.workstream_id);
  const ticketLink = (key: string) => `/k/${encodeURIComponent(`${session.project_id}:${key}`)}`;
  return (
    <>
      <span className="text-ink-3">Workstream</span>
      <div className="flex min-w-0 items-center gap-1.5">
        {workstreamItem && <ColorDot color={workstreamItem.color} square />}
        <select
          className={cn(
            quietField,
            "min-w-0 max-w-full cursor-pointer truncate pr-0 [field-sizing:content]",
            !workstreamItem && "text-ink-3",
          )}
          value={workstreamItem ? session.workstream_id : ""}
          aria-label="Workstream"
          onChange={(event) => {
            const valueItem = event.target.value;
            if (valueItem === "__new")
              newWorkstream(store, session.project_id, (workstream) =>
                moveSessions(store, [session.id], workstream.id),
              );
            else moveSessions(store, [session.id], valueItem);
          }}
        >
          <option value="">Unsorted</option>
          {wss.map((workstream) => (
            <option key={workstream.id} value={workstream.id}>
              {workstream.name}
            </option>
          ))}
          <option value="__new">New workstream…</option>
        </select>
        {session.classification_locked && (
          <Lock
            size={10}
            className="shrink-0 text-ink-4"
            aria-label="Set manually; analysis won't change it"
          />
        )}
      </div>
      {keys.length > 0 && (
        <>
          <span className="self-start py-1 text-ink-3">
            {keys.length > 1 ? "Tickets" : "Ticket"}
          </span>
          <div className="min-w-0 space-y-0.5 py-1">
            {keys.map((keyItem, i) => {
              const status = tickets.get(keyItem)?.status;
              return (
                <Link
                  key={keyItem}
                  to={ticketLink(keyItem)}
                  title={tickets.get(keyItem)?.summary}
                  className="group/tk flex min-w-0 items-center gap-2"
                >
                  <span
                    className={cn(
                      "tabular-nums group-hover/tk:underline",
                      i === 0 ? "font-medium text-ink" : "text-ink-2",
                    )}
                  >
                    {keyItem}
                  </span>
                  {status && (
                    <span className={cn("truncate text-2xs", ticketTone(status))}>
                      {capitalize(status.toLowerCase())}
                    </span>
                  )}
                </Link>
              );
            })}
          </div>
        </>
      )}
    </>
  );
}
export function Analysis({ session: session }: { session: Session }) {
  const store = useStore();
  const [sessionAnalysis, setA] = useState<SessionAnalysis | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    api
      .analysis(session.id)
      .then((sessionAnalysis) => {
        if (live) setA(sessionAnalysis ?? null);
      })
      .catch(() => {
        if (live) setA(null);
      });
    return () => {
      live = false;
    };
  }, [session.id, session.analysis_status]);
  const resultItem = sessionAnalysis?.result;
  const status = session.analysis_status || sessionAnalysis?.status;
  const busy = status === "pending" || status === "running" || status === "paused";
  const outcome = resultItem?.outcome;
  const oneLine = resultItem?.one_line?.trim() ?? "";
  const summary = resultItem?.summary_md?.trim() ?? "";
  // Older summaries open by restating one_line; drop that paragraph so it isn't shown twice.
  const repeats = !!oneLine && plain(summary).startsWith(oneLine.replace(/[.\s]+$/, ""));
  const body = repeats ? summary.replace(/^[^\n]*\n*/, "").trim() : summary;
  return (
    <Block
      title="Summary"
      right={
        <div className="flex items-center gap-1.5">
          {outcome && !busy && (
            <span className={cn("text-2xs", outcomeTone[outcome])}>
              {capitalize(outcome.replace("_", " "))}
            </span>
          )}
          {busy ? (
            <span className="flex h-6 items-center gap-1 px-1 text-2xs text-ink-3">
              <Loader2 size={11} className="animate-spin" />
              {status === "pending" ? "Queued" : status === "paused" ? "Paused" : "Analyzing"}
            </span>
          ) : (
            <button
              className="icon-btn"
              aria-label={resultItem ? "Re-analyze" : "Analyze"}
              title={resultItem ? "Re-analyze" : "Analyze"}
              onClick={() => analyze(store, [session.id])}
            >
              <RotateCw size={11} />
            </button>
          )}
        </div>
      }
    >
      {status === "paused" && (
        <MemoryJob
          job={{
            id: session.id,
            kind: "analyze",
            project_id: session.project_id,
            status: "paused",
            done: 0,
            total: 1,
            agent: session.agent,
            retry_at: sessionAnalysis?.retry_at,
            message: sessionAnalysis?.error,
          }}
        />
      )}
      {sessionAnalysis === undefined ? (
        <div className="space-y-2">
          <div className="skeleton h-3 w-3/4" />
          <div className="skeleton h-3 w-1/2" />
        </div>
      ) : !resultItem ? (
        status === "error" ? (
          <p className="text-xs text-err">
            Analysis failed{sessionAnalysis?.error ? `: ${sessionAnalysis.error}` : ""}
          </p>
        ) : (
          <p className="text-xs leading-5 text-ink-3">
            Not analyzed yet.{" "}
            {!busy && (
              <button
                className="text-ink-2 underline decoration-white/20 underline-offset-2 hover:text-ink"
                onClick={() => analyze(store, [session.id])}
              >
                Analyze
              </button>
            )}
          </p>
        )
      ) : (
        <div className="space-y-3">
          <div className="space-y-3">
            {oneLine && <p className="text-sm leading-snug text-ink">{oneLine}</p>}
            {body && <SummaryText text={body} />}
          </div>
          {!!resultItem.open_questions?.length && (
            <div>
              <div className="mb-1 text-2xs text-ink-3">Open questions</div>
              <List items={resultItem.open_questions} />
            </div>
          )}
          {!!(
            resultItem.decisions?.length ||
            resultItem.learnings?.length ||
            resultItem.files?.length
          ) && (
            <details className="group/more">
              <summary
                className={
                  "flex cursor-pointer list-none items-center gap-1 text-2xs text-ink-3 " +
                  "hover:text-ink-2 [&::-webkit-details-marker]:hidden"
                }
              >
                Decisions, learnings & files
                <ChevronRight
                  size={10}
                  className="transition-transform group-open/more:rotate-90"
                />
              </summary>
              <div className="mt-2 space-y-3">
                {!!resultItem.decisions?.length && (
                  <div>
                    <div className="mb-1 text-2xs text-ink-3">Decisions</div>
                    <List items={resultItem.decisions} />
                  </div>
                )}
                {!!resultItem.learnings?.length && (
                  <div>
                    <div className="mb-1 text-2xs text-ink-3">Learnings</div>
                    <List items={resultItem.learnings} />
                  </div>
                )}
                {!!resultItem.files?.length && (
                  <div>
                    <div className="mb-1 text-2xs text-ink-3">Files</div>
                    <List items={resultItem.files.slice(0, 12)} mono />
                  </div>
                )}
                <div className="font-mono text-3xs text-ink-4">
                  {sessionAnalysis?.model ?? ""}
                  {sessionAnalysis?.updated_at ? ` · ${ago(sessionAnalysis.updated_at)}` : ""}
                </div>
              </div>
            </details>
          )}
        </div>
      )}
    </Block>
  );
}

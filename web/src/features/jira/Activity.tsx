import { orderActivity } from "./activityOrder";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import type { JiraComment, Session } from "@/types";
import { api } from "@/api/client";
import { hardBreaks } from "@/features/github/mdText";
import Markdown from "@/components/ui/Markdown";
import { Avatar } from "./index";
import { HistoryRow, type HistoryEntry } from "./History";
import { ago } from "@/lib/format/time";
import { capitalize } from "@/lib/format/text";

interface HistoryPage {
  total: number;
  entries: HistoryEntry[];
}
interface LoadedHistory extends HistoryPage {
  nextStart: number;
}
interface Worklog {
  author: string;
  started: string;
  time_spent: string;
  comment: string;
}
export default function Activity({
  nodeId,
  issueKey,
  tab,
  comments,
  chats,
}: {
  nodeId: string;
  issueKey: string;
  tab: string;
  comments: JiraComment[];
  chats: Session[];
}) {
  const [history, setHistory] = useState<LoadedHistory | null>(null);
  const [logs, setLogs] = useState<Worklog[] | null>(null);
  const [busy, setBusy] = useState(false),
    [errors, setErrors] = useState({ history: "", worklog: "" });
  const kind = tab === "Work log" ? "worklog" : "history";
  const error = tab === "Work log" || tab === "History" || tab === "All" ? errors[kind] : "";
  const [newest, setNewest] = useState(true);
  const generation = useRef(0);
  const inFlight = useRef(false);
  useEffect(() => {
    generation.current++;
    inFlight.current = false;
    setHistory(null);
    setLogs(null);
    setBusy(false);
    setErrors({ history: "", worklog: "" });
    setNewest(true);
    return () => {
      generation.current++;
    };
  }, [nodeId, issueKey]);
  const load = async (worklog = false) => {
    if (inFlight.current) return;
    inFlight.current = true;
    const gen = generation.current;
    setBusy(true);
    const requestedKind = worklog ? "worklog" : "history";
    setErrors((old) => ({ ...old, [requestedKind]: "" }));
    try {
      if (worklog) {
        const result = await api.rpc<{ entries: Worklog[] }>(nodeId, "jira.worklog", {
          key: issueKey,
        });
        if (gen === generation.current) setLogs(result.entries);
      } else {
        const result = await api.rpc<HistoryPage>(nodeId, "jira.history", {
          key: issueKey,
          start_at: history?.nextStart || 0,
          max: 100,
        });
        if (gen === generation.current)
          setHistory((old) => ({
            total: result.total,
            nextStart: (old?.nextStart || 0) + result.entries.length,
            entries: [
              ...new Map(
                [...(old?.entries || []), ...result.entries].map((historyEntry) => [
                  historyEntry.id,
                  historyEntry,
                ]),
              ).values(),
            ],
          }));
      }
    } catch (error: any) {
      if (gen === generation.current)
        setErrors((old) => ({
          ...old,
          [requestedKind]: error.message || "Could not load activity",
        }));
    } finally {
      if (gen === generation.current) {
        inFlight.current = false;
        setBusy(false);
      }
    }
  };
  useEffect(() => {
    if (
      !busy &&
      !error &&
      (((tab === "History" || tab === "All") && !history) || (tab === "Work log" && !logs))
    )
      void load(tab === "Work log");
  }, [tab, history, logs, busy, error, nodeId, issueKey]);
  type Row = { at: string; key: string; content: React.ReactNode };
  const rows: Row[] = [];
  if (tab === "Comments" || tab === "All")
    for (const jiraComment of comments)
      rows.push({
        at: jiraComment.created,
        key: `comment:${jiraComment.id}`,
        content: (
          <article className="flex gap-3">
            <Avatar name={jiraComment.author} size={32} />
            <div className="min-w-0 flex-1">
              <div className="mb-1 flex gap-3 text-xs">
                <strong>{jiraComment.author}</strong>
                <span className="text-zinc-400">commented</span>
                <time className="text-zinc-500" title={jiraComment.created}>
                  {capitalize(ago(jiraComment.created))}
                </time>
              </div>
              <Markdown
                className="jr-doc"
                text={hardBreaks(jiraComment.body_md || jiraComment.body || "")}
              />
            </div>
          </article>
        ),
      });
  if (tab === "History" || tab === "All")
    for (const historyEntry of history?.entries || [])
      rows.push({
        at: historyEntry.created,
        key: `history:${historyEntry.id}`,
        content: <HistoryRow entry={historyEntry} />,
      });
  if (tab === "Mordecai chats" || tab === "All")
    for (const session of chats)
      rows.push({
        at: session.updated_at || session.created_at || "",
        key: `chat:${session.id}`,
        content: (
          <Link to={`/s/${session.id}`} className="block rounded p-3 hover:bg-white/5">
            <div className="flex justify-between text-sm">
              {session.title}
              <span className="text-xs text-zinc-500">{capitalize(session.status)}</span>
            </div>
            <p className="mt-1 text-xs text-zinc-400">{session.summary}</p>
            <time
              title={session.updated_at || session.created_at}
              className="text-xs text-zinc-500"
            >
              {capitalize(ago(session.updated_at || session.created_at || ""))}
            </time>
          </Link>
        ),
      });
  if (tab === "Work log")
    for (const [i, worklog] of (logs || []).entries())
      rows.push({
        at: worklog.started,
        key: `work:${i}`,
        content: (
          <article className="flex gap-3 text-xs">
            <Avatar name={worklog.author} size={32} />
            <div>
              <strong>{worklog.author}</strong> logged {worklog.time_spent}
              <time title={worklog.started} className="ml-2 text-zinc-500">
                {capitalize(ago(worklog.started))}
              </time>
              <p className="mt-2 whitespace-pre-wrap">{worklog.comment}</p>
            </div>
          </article>
        ),
      });
  return (
    <div className="space-y-5" role="tabpanel" aria-label={tab}>
      <button className="btn text-xs" onClick={() => setNewest((flag) => !flag)}>
        {newest ? "Newest first" : "Oldest first"} ↕
      </button>
      {error && (
        <div role="alert" className="text-xs text-red-300">
          {error}
          <button className="btn ml-2" onClick={() => void load(tab === "Work log")}>
            Retry
          </button>
        </div>
      )}
      {orderActivity(rows, newest).map((row) => (
        <div key={row.key} data-activity-time={row.at}>
          {row.content}
        </div>
      ))}
      {busy && (
        <p role="status" className="text-xs text-zinc-500">
          Loading activity…
        </p>
      )}
      {!busy && !error && !rows.length && (
        <p className="text-xs text-zinc-500">
          {tab === "Mordecai chats" ? "No linked chats yet." : `No ${tab.toLowerCase()} yet.`}
        </p>
      )}
      {(tab === "History" || tab === "All") && history && history.nextStart < history.total && (
        <button className="btn" disabled={busy} onClick={() => void load()}>
          Load more
        </button>
      )}
    </div>
  );
}

import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { ChevronLeft, ChevronRight, ScrollText } from "lucide-react";
import { api } from "@/api/client";
import type { ChatLogEntry, ChatLogRole } from "@/types";
import Markdown from "@/components/ui/Markdown";
import { agentLabel } from "@/lib/format/agent";
import { ago } from "@/lib/format/time";
import { cn } from "@/lib/util";
import { SettingsLink, SettingsSubpage } from "./SettingsSubpage";

const PAGE = 50;

/** The role a chat ended with, or none when it was cleared or never set. */
function lastRole(history: ChatLogRole[]) {
  return history.length ? history[history.length - 1].role_name : "";
}

function roleLine(row: ChatLogEntry) {
  return [lastRole(row.role_history) || "No role", row.workstream_name || "No workstream"].join(
    " · ",
  );
}

function when(iso: string) {
  return new Date(iso).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function EndMarker({ kind }: { kind: ChatLogEntry["end_kind"] }) {
  return (
    <span className="shrink-0 text-2xs text-ink-3">
      {kind === "incinerate" ? "Incinerated" : "Deleted"}
    </span>
  );
}

/** Settings → Chat log: a permanent record of every deleted or incinerated chat. */
export function ChatLogLink() {
  const [total, setTotal] = useState<number>();
  useEffect(() => {
    api.chatLog(undefined, 1).then(
      (data) => setTotal(data.total),
      () => setTotal(0),
    );
  }, []);
  return (
    <SettingsLink
      id="chat-log"
      heading="Chat log"
      to="/settings/chat-log"
      icon={<ScrollText size={14} />}
      title="Deleted and incinerated chats"
      detail={
        total === undefined
          ? "Loading…"
          : total
            ? `${total} kept for improving roles and processes`
            : "Nothing yet"
      }
    />
  );
}

export default function ChatLogPage() {
  const { id } = useParams();
  return <SettingsSubpage title="Chat log">{id ? <Detail id={id} /> : <List />}</SettingsSubpage>;
}

function List() {
  const [rows, setRows] = useState<ChatLogEntry[]>();
  const [total, setTotal] = useState(0);
  const [error, setError] = useState("");
  const load = (offset: number) =>
    api.chatLog(undefined, PAGE, offset).then(
      (data) => {
        setRows((old) => (offset ? [...(old ?? []), ...data.items] : data.items));
        setTotal(data.total);
      },
      (value) => setError(String(value?.message ?? value)),
    );
  useEffect(() => {
    load(0);
  }, []);
  if (error)
    return (
      <p role="alert" className="text-sm text-err">
        {error}
      </p>
    );
  if (!rows) return <p className="text-sm text-ink-3">Loading…</p>;
  return (
    <section className="space-y-3" aria-label="Chat log">
      <p className="text-sm text-ink-3">
        Every chat you delete or incinerate leaves one row here, kept for good: its role changes,
        workstream, tickets and what it did. Incinerated chats keep no summary.
      </p>
      {!rows.length ? (
        <p className="text-sm text-ink-3">No deleted chats yet.</p>
      ) : (
        <ul>
          {rows.map((row) => (
            <li key={row.session_id} className="border-b border-line last:border-b-0">
              <Link
                to={`/settings/chat-log/${encodeURIComponent(row.session_id)}`}
                className="flex min-h-10 min-w-0 items-center gap-2 py-2 hover:bg-white/[0.03]"
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm text-ink">
                    {row.title || "Untitled chat"}
                  </span>
                  <span className="block truncate text-2xs text-ink-3">
                    {roleLine(row)}
                    {row.role_history.length > 1 && " · role changed"}
                  </span>
                </span>
                <span className="flex shrink-0 flex-col items-end gap-0.5">
                  <EndMarker kind={row.end_kind} />
                  <time className="text-2xs text-ink-3" title={when(row.ended_at)}>
                    {ago(row.ended_at)}
                  </time>
                </span>
                <ChevronRight size={14} className="shrink-0 text-ink-4" />
              </Link>
            </li>
          ))}
        </ul>
      )}
      {rows.length < total && (
        <button className="btn btn-sm" onClick={() => load(rows.length)}>
          Show more
        </button>
      )}
    </section>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex min-h-8 items-baseline gap-3 border-b border-line py-1.5 text-sm">
      <dt className="w-24 shrink-0 text-2xs text-ink-3">{label}</dt>
      <dd className="min-w-0 flex-1 break-words text-ink-2">{children}</dd>
    </div>
  );
}

function Detail({ id }: { id: string }) {
  const [row, setRow] = useState<ChatLogEntry>();
  const [error, setError] = useState("");
  useEffect(() => {
    api.chatLogEntry(id).then(setRow, (value) => setError(String(value?.message ?? value)));
  }, [id]);
  if (error)
    return (
      <p role="alert" className="text-sm text-err">
        {error}
      </p>
    );
  if (!row) return <p className="text-sm text-ink-3">Loading…</p>;
  return (
    <article className="space-y-4" aria-label="Chat log entry">
      <Link
        to="/settings/chat-log"
        className="inline-flex items-center gap-1 text-xs text-ink-3 hover:text-ink"
      >
        <ChevronLeft size={13} />
        All chats
      </Link>
      <div className="space-y-1">
        <h2 className="break-words text-lg text-ink">{row.title || "Untitled chat"}</h2>
        <div className="flex items-center gap-2 text-2xs text-ink-3">
          <EndMarker kind={row.end_kind} />
          <span>{when(row.ended_at)}</span>
        </div>
      </div>
      {row.one_line && <p className="text-sm text-ink-2">{row.one_line}</p>}
      {row.summary_md ? (
        <Markdown variant="transcript" text={row.summary_md} />
      ) : (
        row.end_kind === "incinerate" && (
          <p className="text-sm text-ink-3">Incinerated chats keep no summary.</p>
        )
      )}
      <dl>
        <Fact label="Workstream">{row.workstream_name || "None"}</Fact>
        <Fact label="Agent">
          {[agentLabel(row.agent), row.model].filter(Boolean).join(" · ") || "Unknown"}
        </Fact>
        <Fact label="Started">{when(row.created_at)}</Fact>
        <Fact label="Your messages">{row.user_turns}</Fact>
        <Fact label="Cost">${row.cost_usd.toFixed(2)}</Fact>
        {row.outcome && <Fact label="Outcome">{row.outcome}</Fact>}
        {row.ticket_keys.length > 0 && <Fact label="Tickets">{row.ticket_keys.join(", ")}</Fact>}
        {row.tags.length > 0 && <Fact label="Tags">{row.tags.join(", ")}</Fact>}
      </dl>
      <section className="space-y-1">
        <h3 className="section-heading">Roles</h3>
        {row.role_history.length ? (
          <ol>
            {row.role_history.map((step, index) => (
              <li
                key={index}
                className="flex min-h-8 items-baseline gap-3 border-b border-line py-1.5 text-sm"
              >
                <span
                  className={cn(
                    "min-w-0 flex-1 truncate",
                    step.role_name ? "text-ink-2" : "text-ink-3",
                  )}
                >
                  {step.role_name || "Role cleared"}
                </span>
                <span className="shrink-0 text-2xs text-ink-3">
                  {step.by === "start" ? "at start" : step.by} · {when(step.at)}
                </span>
              </li>
            ))}
          </ol>
        ) : (
          <p className="text-sm text-ink-3">No role was set.</p>
        )}
      </section>
      {row.files.length > 0 && (
        <section className="space-y-1">
          <h3 className="section-heading">Files</h3>
          <ul className="space-y-0.5 font-mono text-2xs text-ink-3">
            {row.files.map((file) => (
              <li key={file} className="break-all">
                {file}
              </li>
            ))}
          </ul>
        </section>
      )}
      {row.first_message && (
        <section className="space-y-1">
          <h3 className="section-heading">First message</h3>
          <p className="whitespace-pre-wrap break-words text-sm text-ink-3">{row.first_message}</p>
        </section>
      )}
    </article>
  );
}

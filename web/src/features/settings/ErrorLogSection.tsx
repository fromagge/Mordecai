import { useCallback, useEffect, useState } from "react";
import { Bug, ChevronRight, Copy, RefreshCw, Trash2 } from "lucide-react";
import { api } from "@/api/client";
import type { ErrorGroup, LogEntry } from "@/types";
import { confirmDialog, toastError } from "@/components/ui/Dialogs";
import { cn } from "@/lib/util";
import { agoFromMs } from "@/lib/format/time";
import { SettingsLink, SettingsSubpage } from "./SettingsSubpage";

type Source = "" | "hub" | "browser";

function Occurrences({ fingerprint }: { fingerprint: string }) {
  const [list, setList] = useState<LogEntry[]>();
  useEffect(() => {
    api.errorOccurrences(fingerprint).then(setList, toastError);
  }, [fingerprint]);
  if (!list) return <p className="px-3 pb-3 text-xs text-ink-3">Loading…</p>;
  const copy = (logEntry: LogEntry) =>
    navigator.clipboard
      ?.writeText(
        `${logEntry.message}\n${new Date(logEntry.at).toISOString()}` +
          `${logEntry.view ? ` · ${logEntry.view}` : ""}${logEntry.device ? ` · ${logEntry.device}` : ""}` +
          `\n\n${logEntry.detail ?? ""}`,
      )
      .catch(toastError);
  return (
    <ol className="space-y-2 px-3 pb-3">
      {list.map((logEntry, i) => (
        <li key={i} className="rounded-md bg-black/20 p-2">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-2xs text-ink-3">
            <time title={new Date(logEntry.at).toLocaleString()}>
              {new Date(logEntry.at).toLocaleString(undefined, {
                month: "short",
                day: "numeric",
                hour: "numeric",
                minute: "2-digit",
                second: "2-digit",
              })}
            </time>
            {logEntry.view && <span className="font-mono">{logEntry.view}</span>}
            {logEntry.device && <span>{logEntry.device}</span>}
            <button
              className="btn btn-ghost btn-sm ml-auto"
              onClick={() => copy(logEntry)}
              aria-label="Copy this occurrence"
            >
              <Copy size={11} />
              Copy
            </button>
          </div>
          {i === 0 || logEntry.message !== list[0].message ? (
            <p className="mt-1 break-words text-xs text-ink-2">{logEntry.message}</p>
          ) : null}
          {logEntry.detail && (
            <pre
              className={
                "mt-1.5 max-h-72 overflow-auto whitespace-pre-wrap " +
                "break-all font-mono text-3xs leading-relaxed text-ink-3"
              }
            >
              {logEntry.detail}
            </pre>
          )}
        </li>
      ))}
    </ol>
  );
}

/** Settings → Error log: what went wrong on the hub and in browsers, grouped by error. */
export function ErrorLogLink() {
  const [groups, setGroups] = useState<ErrorGroup[]>();
  useEffect(() => {
    api.errors(7).then(
      (data) => setGroups(data.groups),
      () => setGroups([]),
    );
  }, []);
  const errors = groups?.filter((group) => group.level === "error").length ?? 0;
  const warns = (groups?.length ?? 0) - errors;
  return (
    <SettingsLink
      id="error-log"
      heading="Error log"
      to="/settings/errors"
      icon={<Bug size={14} />}
      title="Hub and browser errors"
      detail={
        !groups
          ? "Loading…"
          : groups.length
            ? `Last 7 days · ${groups.length} distinct`
            : "Nothing in the last 7 days"
      }
      badge={
        groups &&
        groups.length > 0 && (
          <span className="shrink-0 text-xs text-ink-3">
            {errors > 0 && (
              <span className="text-err">
                {errors} error{errors === 1 ? "" : "s"}
              </span>
            )}
            {errors > 0 && warns > 0 && " · "}
            {warns > 0 && (
              <span className="text-warn">
                {warns} warning{warns === 1 ? "" : "s"}
              </span>
            )}
          </span>
        )
      }
    />
  );
}

export default function ErrorLogPage() {
  return (
    <SettingsSubpage title="Error log">
      <ErrorLogSection />
    </SettingsSubpage>
  );
}

function ErrorLogSection() {
  const [days, setDays] = useState(7);
  const [source, setSource] = useState<Source>("");
  const [groups, setGroups] = useState<ErrorGroup[]>();
  const [open, setOpen] = useState("");
  const [error, setError] = useState("");

  const load = useCallback(() => {
    setError("");
    api.errors(days, source || undefined).then(
      (data) => setGroups(data.groups),
      (value) => setError(String(value?.message ?? value)),
    );
  }, [days, source]);
  useEffect(load, [load]);

  const clear = async () => {
    if (
      !(await confirmDialog({
        title: "Clear the error log?",
        body: "Every entry, from the hub and from browsers, is deleted.",
        confirmLabel: "Clear",
        danger: true,
      }))
    )
      return;
    api.clearErrors().then(load, toastError);
  };

  return (
    <section className="space-y-3" aria-label="Error log" data-usage-off>
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-0 flex-1 basis-80">
          <p className="text-sm text-ink-3">
            What went wrong, kept only on the hub for 30 days: the hub's warnings and errors
            (crashes, a frozen hub and what held it) and errors in your browsers, with their stack.
            The same error counts on one row.
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <button className="btn btn-sm" onClick={load}>
            <RefreshCw size={12} />
            Refresh
          </button>
          <button className="btn btn-sm hover:text-err" onClick={clear}>
            <Trash2 size={12} />
            Clear
          </button>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex gap-1" aria-label="Error log range">
          {[1, 7, 30].map((count) => (
            <button
              key={count}
              aria-pressed={days === count}
              className={`btn btn-sm ${days === count ? "bg-white/10 text-ink" : "btn-ghost"}`}
              onClick={() => setDays(count)}
            >
              {count === 1 ? "Today" : `${count} days`}
            </button>
          ))}
        </div>
        <select
          aria-label="Source"
          className="input w-auto"
          value={source}
          onChange={(event) => setSource(event.target.value as Source)}
        >
          <option value="">Hub and browsers</option>
          <option value="hub">Hub</option>
          <option value="browser">Browsers</option>
        </select>
      </div>
      {error ? (
        <p role="alert" className="text-sm text-err">
          {error}
        </p>
      ) : !groups ? (
        <p className="text-sm text-ink-3">Loading errors…</p>
      ) : !groups.length ? (
        <p className="card px-4 py-3 text-sm text-ink-3">No errors in this range.</p>
      ) : (
        <ul className="card divide-y divide-white/[0.04] overflow-hidden">
          {groups.map((group) => {
            const expanded = open === group.fingerprint;
            return (
              <li key={group.fingerprint}>
                <button
                  className={
                    "flex w-full items-start gap-2.5 px-3 py-2.5 text-left " +
                    "hover:bg-white/[0.03]"
                  }
                  aria-expanded={expanded}
                  onClick={() => setOpen(expanded ? "" : group.fingerprint)}
                >
                  <ChevronRight
                    size={13}
                    className={cn(
                      "mt-0.5 shrink-0 text-ink-3 transition-transform",
                      expanded && "rotate-90",
                    )}
                  />
                  <span
                    className={cn(
                      "mt-1.5 size-1.5 shrink-0 rounded-full",
                      group.level === "warn" ? "bg-warn" : "bg-err",
                    )}
                    aria-label={group.level}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="line-clamp-2 break-words text-xs text-ink">
                      {group.message}
                    </span>
                    <span className="mt-0.5 flex flex-wrap gap-x-2 text-2xs text-ink-3">
                      <span className="rounded bg-white/[0.05] px-1">
                        {group.source === "hub" ? "Hub" : "Browser"}
                      </span>
                      <span>Last {agoFromMs(group.last)}</span>
                      {group.count > 1 && <span>First {agoFromMs(group.first)}</span>}
                      {group.views && (
                        <span className="truncate font-mono">
                          {group.views.split(",").join(", ")}
                        </span>
                      )}
                    </span>
                  </span>
                  <span
                    className="shrink-0 font-mono text-xs text-ink-2"
                    title={`${group.count} times`}
                  >
                    ×{group.count}
                  </span>
                </button>
                {expanded && <Occurrences fingerprint={group.fingerprint} />}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

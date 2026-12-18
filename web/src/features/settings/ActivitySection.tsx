import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Bot, Cog, History, Search, User } from "lucide-react";
import { api } from "@/api/client";
import type { ActivityEntry } from "@/types";
import { toastError } from "@/components/ui/Dialogs";
import { ago } from "@/lib/format/time";
import { SettingsLink, SettingsSubpage } from "./SettingsSubpage";

const PAGE = 50;

/** [past-tense verb, whether the verb already names the thing]. */
const VERBS: Record<string, [string, boolean]> = {
  create: ["Created", false],
  delete: ["Deleted", false],
  incinerate: ["Incinerated", false],
  archive: ["Archived", false],
  unarchive: ["Unarchived", false],
  rename: ["Renamed", false],
  update: ["Updated", false],
  merge: ["Merged", false],
  restore: ["Restored", false],
  stop: ["Stopped", false],
  approve: ["Approved a request in", false],
  deny: ["Denied a request in", false],
  switch_model: ["Switched the model of", false],
  switch_agent: ["Switched the agent of", false],
  handoff: ["Handed off", false],
  split: ["Split", false],
  remember: ["Remembered", true],
  update_memory: ["Updated memory", true],
  forget_memory: ["Forgot memory", true],
  share_note: ["Shared a note", true],
  todo_add: ["Added todo", true],
  todo_update: ["Updated todo", true],
  todo_complete: ["Completed todo", true],
  todo_delete: ["Deleted todo", true],
  routine_add: ["Added routine", true],
  routine_update: ["Updated routine", true],
  routine_delete: ["Deleted routine", true],
  routine_run: ["Ran routine", true],
  tool_save: ["Saved tool", true],
  tool_delete: ["Deleted tool", true],
  settings_change: ["Changed settings", true],
  hub_version: ["Hub updated to", true],
  node_version: ["Node updated:", true],
};

export function describe(entry: ActivityEntry) {
  const [verb, implied] = VERBS[entry.action] ?? [entry.action.replace(/_/g, " "), false];
  const noun = implied || !entry.target_kind ? "" : ` ${entry.target_kind}`;
  return { text: `${verb}${noun}`, title: entry.target_title };
}

function Who({ entry }: { entry: ActivityEntry }) {
  if (entry.actor_kind === "agent")
    return (
      <span className="flex min-w-0 items-center gap-1 text-ink-3">
        <Bot size={11} className="shrink-0" />
        {entry.actor_id ? (
          <Link to={`/s/${entry.actor_id}`} className="truncate hover:text-ink hover:underline">
            {entry.actor || "Chat"}
          </Link>
        ) : (
          <span className="truncate">{entry.actor}</span>
        )}
      </span>
    );
  if (entry.actor_kind === "system")
    return (
      <span className="flex items-center gap-1 text-ink-3">
        <Cog size={11} className="shrink-0" />
        Hub · {entry.actor}
      </span>
    );
  const parts = entry.actor.split(" · ");
  return (
    <span className="flex min-w-0 items-center gap-1 text-ink-3" title={entry.actor}>
      <User size={11} className="shrink-0" />
      <span className="truncate">
        {parts.length > 2 ? parts.slice(1, 3).join(" · ") : entry.actor}
      </span>
    </span>
  );
}

function Row({ entry }: { entry: ActivityEntry }) {
  const { text, title } = describe(entry);
  const gone = entry.action === "delete" || entry.action === "incinerate";
  const linked = entry.target_kind === "chat" && entry.target_id && !gone;
  return (
    <li className="flex items-start gap-3 px-3 py-2">
      <time
        className="w-14 shrink-0 pt-0.5 text-2xs text-ink-3"
        dateTime={entry.at}
        title={new Date(entry.at).toLocaleString()}
      >
        {ago(entry.at)}
      </time>
      <div className="min-w-0 flex-1">
        <p className="break-words text-xs text-ink">
          {text}
          {title &&
            (linked ? (
              <>
                {" "}
                <Link to={`/s/${entry.target_id}`} className="text-ink-2 hover:underline">
                  “{title}”
                </Link>
              </>
            ) : (
              <span className="text-ink-2"> “{title}”</span>
            ))}
        </p>
        <div className="mt-0.5 text-2xs">
          <Who entry={entry} />
        </div>
      </div>
    </li>
  );
}

export function ActivityLink() {
  return (
    <SettingsLink
      id="activity"
      heading="Activity"
      to="/settings/activity"
      icon={<History size={14} />}
      title="What was done, and by whom"
      detail="Deletes, renames, approvals and more, kept 180 days"
    />
  );
}

export default function ActivityPage() {
  return (
    <SettingsSubpage title="Activity">
      <ActivitySection />
    </SettingsSubpage>
  );
}

function ActivitySection() {
  const [text, setText] = useState("");
  const [kind, setKind] = useState("");
  const [query, setQuery] = useState("");
  const [rows, setRows] = useState<ActivityEntry[]>();
  const [more, setMore] = useState(false);
  const loading = useRef(false);
  const sentinel = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const timer = setTimeout(() => setQuery(text.trim()), 250);
    return () => clearTimeout(timer);
  }, [text]);

  useEffect(() => {
    let live = true;
    setRows(undefined);
    api.activity({ limit: PAGE, q: query || undefined, kind: kind || undefined }).then((page) => {
      if (!live) return;
      setRows(page.entries);
      setMore(page.more);
    }, toastError);
    return () => {
      live = false;
    };
  }, [query, kind]);

  const loadMore = useCallback(() => {
    if (loading.current || !rows?.length) return;
    loading.current = true;
    api
      .activity({
        before: rows[rows.length - 1].id,
        limit: PAGE,
        q: query || undefined,
        kind: kind || undefined,
      })
      .then((page) => {
        setRows((current) => [...(current ?? []), ...page.entries]);
        setMore(page.more);
      }, toastError)
      .finally(() => {
        loading.current = false;
      });
  }, [rows, query, kind]);

  useEffect(() => {
    const node = sentinel.current;
    if (!node || !more || typeof IntersectionObserver === "undefined") return;
    const watcher = new IntersectionObserver((hits) => hits[0]?.isIntersecting && loadMore(), {
      rootMargin: "200px",
    });
    watcher.observe(node);
    return () => watcher.disconnect();
  }, [more, loadMore]);

  return (
    <section className="space-y-3" aria-label="Activity" data-usage-off>
      <p className="text-sm text-ink-3">
        Every change made from a browser, by an agent or by the hub itself. Reads are not logged.
      </p>
      <div className="flex gap-2">
        <label className="relative min-w-0 flex-1">
          <Search
            size={13}
            className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-3"
          />
          <input
            className="input !h-8 !py-0 pl-8 text-xs"
            placeholder="Filter: chat, device, action"
            aria-label="Filter activity"
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
        </label>
        <select
          aria-label="Who"
          className="input !h-8 !min-h-0 w-auto !py-0 text-xs max-md:!min-h-8"
          value={kind}
          onChange={(event) => setKind(event.target.value)}
        >
          <option value="">Everyone</option>
          <option value="user">People</option>
          <option value="agent">Agents</option>
          <option value="system">Hub</option>
        </select>
      </div>
      {!rows ? (
        <p className="text-sm text-ink-3">Loading…</p>
      ) : !rows.length ? (
        <p className="card px-4 py-3 text-sm text-ink-3">
          {query || kind ? "Nothing matches." : "Nothing yet."}
        </p>
      ) : (
        <ul className="card divide-y divide-white/[0.04] overflow-hidden" data-testid="activity">
          {rows.map((entry) => (
            <Row key={entry.id} entry={entry} />
          ))}
        </ul>
      )}
      {more && (
        <div ref={sentinel} className="flex justify-center py-2">
          <button className="btn btn-sm btn-ghost" onClick={loadMore}>
            Load more
          </button>
        </div>
      )}
    </section>
  );
}

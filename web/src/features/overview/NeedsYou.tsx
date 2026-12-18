import { useEffect, useState } from "react";
import { AlertTriangle, Check, ChevronRight, ExternalLink } from "lucide-react";
import { Link } from "react-router-dom";
import { api } from "@/api/client";
import type { JiraIssueSummary, NodeInfo, Project, Session } from "@/types";
import { menuAt } from "@/components/ui/ContextMenu";
import { GitHubIcon, JiraIcon, SlackIcon } from "@/components/ui/BrandIcons";
import { cn } from "@/lib/util";
import { confirmDialog, toast } from "@/components/ui/Dialogs";
import { useStore } from "@/store/storeContext";
import { type SessionMeta } from "@/types/store";
import { sessionMenu } from "@/lib/actions/sessionActions";
import { Count, StatusDot } from "@/components/ui/status";
import { ProjectAvatar, WorkstreamAvatar } from "@/components/ui/avatars";

const JIRA_TTL = 5 * 60_000;
export const JIRA_MAX = 100;
const jiraCache = new Map<string, { at: number; issues: JiraIssueSummary[] }>();
export function useJira(node: NodeInfo | undefined) {
  const enabled = !!node?.online && !!node.features?.includes("jira");
  const id = node?.id ?? "";
  const [data, setData] = useState<{ issues: JiraIssueSummary[] } | { error: string } | null>(
    () => {
      const data = jiraCache.get(id);
      return data ? { issues: data.issues } : null;
    },
  );
  useEffect(() => {
    if (!enabled) return;
    const data = jiraCache.get(id);
    if (data && Date.now() - data.at < JIRA_TTL) {
      setData({ issues: data.issues });
      return;
    }
    let live = true;
    api
      .rpc<{ issues: JiraIssueSummary[] }>(id, "jira.search", { max: JIRA_MAX })
      .then((data) => {
        const issues = data?.issues ?? [];
        jiraCache.set(id, { at: Date.now(), issues });
        if (live) setData({ issues });
      })
      .catch((value: any) => {
        if (live) setData({ error: value?.message ?? "Jira failed" });
      });
    return () => {
      live = false;
    };
  }, [enabled, id]);
  return enabled ? data : null;
}
export function elapsed(ms: number) {
  const maxItem = Math.max(0, Math.floor(ms / 1000));
  if (maxItem < 60) return `${maxItem}s`;
  if (maxItem < 3600) return `${Math.floor(maxItem / 60)}m`;
  return `${Math.floor(maxItem / 3600)}h ${Math.floor((maxItem % 3600) / 60)}m`;
}
export function lastAt(session: Session, sessionMeta?: SessionMeta): number | undefined {
  for (const value of [session.updated_at, sessionMeta?.at, session.created_at]) {
    if (typeof value === "number" && value) return value;
    const count = typeof value === "string" && value ? Date.parse(value) : NaN;
    if (!Number.isNaN(count)) return count;
  }
  return undefined;
}
export function LinkIcon({
  url,
  label,
  size = 14,
}: {
  url: string;
  label?: string;
  size?: number;
}) {
  const toLowerCaseItem = `${url} ${label ?? ""}`.toLowerCase();
  if (/atlassian|jira/.test(toLowerCaseItem)) return <JiraIcon size={size} />;
  if (/slack/.test(toLowerCaseItem)) return <SlackIcon size={size} />;
  if (/github/.test(toLowerCaseItem)) return <GitHubIcon size={size} className="text-ink-2" />;
  return <ExternalLink size={size - 1} />;
}
function NeedRow({
  session: session,
  project: project,
  meta,
  perms,
  now,
  kind,
  onRead,
}: {
  session: Session;
  project: Project;
  meta?: SessionMeta;
  perms: number;
  now: number;
  kind: "perm" | "unread" | "running";
  onRead?: () => void;
}) {
  const store = useStore();
  const note =
    kind === "perm"
      ? `${perms} permission request${perms > 1 ? "s" : ""}`
      : kind === "running"
        ? meta?.since
          ? `Running ${elapsed(now - meta.since)}`
          : "Running"
        : "Finished its turn";
  const workstreamItem = store.workstream(session.workstream_id);
  return (
    <li className="flex items-center">
      <Link
        to={`/s/${session.id}`}
        onContextMenu={(event) => menuAt(event, sessionMenu(store, session))}
        className="list-row min-w-0 flex-1"
      >
        {kind === "running" ? (
          <StatusDot status={session.status} background={session.background_tasks} />
        ) : (
          <ProjectAvatar pick={project} size="xs" />
        )}
        {/* Phones put the state under the title, so the title keeps the row's width. */}
        <span
          className={
            "flex min-w-0 flex-1 items-center gap-x-2 " + "max-sm:flex-col max-sm:items-start"
          }
        >
          <span className="min-w-0 max-w-full flex-1 truncate text-ink">{session.title}</span>
          {workstreamItem && (
            <span
              className={
                "hidden min-w-0 max-w-[10rem] shrink items-center " +
                "gap-1.5 truncate text-2xs text-ink-3 sm:flex"
              }
            >
              <WorkstreamAvatar pick={workstreamItem} />
              {workstreamItem.name}
            </span>
          )}
          <span
            className={cn(
              "shrink-0 text-xs max-sm:text-2xs",
              kind === "perm" ? "text-warn" : kind === "unread" ? "text-info" : "text-ink-3",
            )}
          >
            {note}
          </span>
        </span>
      </Link>
      {onRead && (
        <button
          className="btn btn-ghost btn-sm shrink-0"
          aria-label="Mark as read"
          title="Mark as read"
          onClick={onRead}
        >
          <Check size={15} className="sm:hidden" />
          <span className="max-sm:hidden">Mark as read</span>
        </button>
      )}
    </li>
  );
}
export function NeedsYou({ now }: { now: number }) {
  const { state, permCount, unread, meta, project, patchSession } = useStore();
  const [saving, setSaving] = useState(false);
  const markRead = async (items: Session[]) => {
    if (
      saving ||
      !(await confirmDialog({
        title: `Mark ${items.length} items as read?`,
        body: "They won’t notify again. Permission requests still need an answer in the chat.",
        confirmLabel: "Mark as read",
      }))
    )
      return;
    setSaving(true);
    try {
      const rows = await api.readNotifications(
        items.map((item) => ({ id: item.id, seq: item.attention_seq ?? 0 })),
      );
      rows.forEach((row) => patchSession(row.id, row));
    } catch (error) {
      toast(String(error), "error");
    } finally {
      setSaving(false);
    }
  };
  const [showRunning, setShowRunning] = useState(false);
  const live = state.sessions.filter((session) => !session.archived && project(session.project_id));
  const byPerm = live.filter((session) => permCount(session) > 0);
  const seen = new Set(byPerm.map((session) => session.id));
  const byUnread = live.filter(
    (session) =>
      !seen.has(session.id) && unread[`session:${session.id}`] && session.status !== "running",
  );
  byUnread.forEach((session) => seen.add(session.id));
  const running = live.filter((session) => !seen.has(session.id) && session.status === "running");
  const attention = byPerm.length + byUnread.length;
  return (
    <section aria-label="Needs you" className={cn("card", byPerm.length > 0 && "border-warn/20")}>
      <header className="card-header">
        <AlertTriangle size={14} className={attention ? "text-warn" : "text-ink-4"} />
        <h2 className="text-sm font-medium text-ink">Needs you</h2>
        <Count count={attention} tone={byPerm.length ? "amber" : "muted"} />
        {attention > 0 && (
          <button
            disabled={saving}
            className="btn btn-ghost btn-sm ml-auto"
            onClick={() => markRead([...byPerm, ...byUnread])}
          >
            Mark all as read
          </button>
        )}
      </header>
      <div className="p-1.5">
        {attention === 0 && (
          <div className="px-2 py-1.5 text-sm text-ink-3">Nothing waiting — all quiet.</div>
        )}
        {attention > 0 && (
          <ul>
            {byPerm.map((sessionItem) => (
              <NeedRow
                key={sessionItem.id}
                session={sessionItem}
                project={project(sessionItem.project_id)!}
                meta={meta[sessionItem.id]}
                perms={permCount(sessionItem)}
                kind="perm"
                now={now}
                onRead={() => markRead([sessionItem])}
              />
            ))}
            {byUnread.map((sessionItem) => (
              <NeedRow
                key={sessionItem.id}
                session={sessionItem}
                project={project(sessionItem.project_id)!}
                meta={meta[sessionItem.id]}
                perms={0}
                kind="unread"
                now={now}
                onRead={() => markRead([sessionItem])}
              />
            ))}
          </ul>
        )}
        {running.length > 0 && (
          <>
            <button
              type="button"
              aria-expanded={showRunning}
              onClick={() => setShowRunning(!showRunning)}
              className="list-row w-full text-left text-xs text-ink-3"
            >
              <ChevronRight
                size={13}
                className={cn("shrink-0 transition-transform", showRunning && "rotate-90")}
              />
              <span className="h-1.5 w-1.5 rounded-full bg-warn" />
              {running.length} chat{running.length === 1 ? "" : "s"} running
            </button>
            {showRunning && (
              <ul>
                {running.map((sessionItem) => (
                  <NeedRow
                    key={sessionItem.id}
                    session={sessionItem}
                    project={project(sessionItem.project_id)!}
                    meta={meta[sessionItem.id]}
                    perms={0}
                    kind="running"
                    now={now}
                  />
                ))}
              </ul>
            )}
          </>
        )}
      </div>
    </section>
  );
}

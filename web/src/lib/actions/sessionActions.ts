import {
  Archive,
  ArchiveRestore,
  Star,
  StarOff,
  Copy,
  FolderInput,
  Columns2,
  MessageSquarePlus,
  Pencil,
  Plus,
  Sparkles,
  SquareTerminal,
  Tag,
  Trash2,
  X,
  ShieldCheck,
  ShieldOff,
  Flame,
  FoldVertical,
} from "lucide-react";
import { api } from "@/api/client";
import type { Session } from "@/types";
import { confirmDialog, promptDialog, toast } from "@/components/ui/Dialogs";
import type { MenuItem } from "@/components/ui/ContextMenu";
import { tabKey } from "@/lib/layout";
import { MOBILE_QUERY } from "@/lib/media";
import { type Store, run, plural, TICKET_RE } from "./actionHelpers";
import { newWorkstream } from "./workstreamActions";

// Auto-approve: the hub answers every permission request with "allow" (still logged in the
// transcript).
export async function setChatAutoApprove(ctx: Store, session: Session, on: boolean) {
  ctx.patchSession(session.id, { auto_approve: on });
  await run(
    "Could not change auto-approve",
    () => api.updateSession(session.id, { auto_approve: on }),
    on
      ? "Tool requests in this chat are now approved automatically"
      : "This chat asks before using tools again",
  );
}
export async function renameSession(ctx: Store, session: Session) {
  const title = await promptDialog({
    title: "Rename chat",
    initial: session.title,
    confirmLabel: "Rename",
  });
  if (!title || title === session.title) return;
  ctx.patchSession(session.id, { title, title_locked: true });
  await run("Rename failed", () => api.updateSession(session.id, { title }));
}
export async function moveSessions(ctx: Store, ids: string[], workstreamId: string) {
  ids.forEach((id) =>
    ctx.patchSession(id, { workstream_id: workstreamId, classification_locked: true }),
  );
  const name = workstreamId ? (ctx.workstream(workstreamId)?.name ?? "workstream") : "Unsorted";
  if (ids.length === 1)
    await run(
      "Move failed",
      () => api.updateSession(ids[0], { workstream_id: workstreamId }),
      `Moved to ${name}`,
    );
  else
    await bulk(
      ctx,
      ids,
      "move",
      { workstream_id: workstreamId },
      `Moved ${plural(ids.length, "chat")} to ${name}`,
    );
  ids.forEach((id) => {
    const sessionItem = ctx.session(id);
    if (sessionItem) ctx.loadKnowledge(sessionItem.project_id);
  });
}
export async function setTicket(ctx: Store, ids: string[], projectId: string, current?: string) {
  const known = [...ctx.ticketsOf(projectId).values()];
  const key = await promptDialog({
    title: ids.length > 1 ? `Set ticket for ${plural(ids.length, "chat")}` : "Set ticket",
    label: "Jira key",
    initial: current ?? "",
    placeholder: "MP-724",
    mono: true,
    confirmLabel: "Set ticket",
    suggestions: known.map((ticket) => ({ value: ticket.key, hint: ticket.summary })),
    validate: (text) => (TICKET_RE.test(text.toUpperCase()) ? null : "Use a Jira key like MP-724"),
  });
  if (!key) return;
  await applyTickets(ctx, ids, [key.toUpperCase()]);
}
export async function applyTickets(ctx: Store, ids: string[], keys: string[]) {
  ids.forEach((id) => ctx.patchSession(id, { ticket_keys: keys, classification_locked: true }));
  if (ids.length === 1)
    await run("Could not set ticket", () => api.updateSession(ids[0], { ticket_keys: keys }));
  else await bulk(ctx, ids, "move", { ticket_keys: keys });
  const pid = ctx.session(ids[0])?.project_id;
  if (pid) ctx.loadKnowledge(pid);
}
export async function analyze(ctx: Store, ids: string[]) {
  if (!ids.length) return;
  ids.forEach((id) => ctx.patchSession(id, { analysis_status: "pending" }));
  if (ids.length === 1)
    await run("Analysis failed to start", () => api.analyze(ids[0]), "Analysis queued");
  else await bulk(ctx, ids, "analyze", {}, `Queued ${ids.length} analyses`);
}
export async function star(ctx: Store, ids: string[], starred: boolean) {
  if (!ids.length) return;
  ids.forEach((id) => ctx.patchSession(id, { starred }));
  await Promise.all(ids.map((id) => run("Star failed", () => api.updateSession(id, { starred }))));
}
export async function archive(ctx: Store, ids: string[], archived: boolean) {
  if (!ids.length) return;
  ids.forEach((id) => ctx.patchSession(id, { archived }));
  if (archived)
    ctx.updateLayout((layout) =>
      ids.reduce(
        (acc, id) => ({
          ...acc,
          groups: acc.groups.map((group) => ({
            ...group,
            tabs: group.tabs.filter((tab) => tabKey(tab) !== `session:${id}`),
          })),
        }),
        layout,
      ),
    );
  if (ids.length === 1) await run("Archive failed", () => api.updateSession(ids[0], { archived }));
  else
    await bulk(
      ctx,
      ids,
      archived ? "archive" : "unarchive",
      {},
      `${archived ? "Archived" : "Unarchived"} ${plural(ids.length, "chat")}`,
    );
}
// Compress: one fresh chat with a brief replaces this chat and its sub-chats. Nothing is
// interrupted; if any is busy it waits (shown as a banner in the chat).
export async function compressSession(ctx: Store, session: Session) {
  const kids = descendants(ctx.state.sessions, [session.id]).length;
  const ok = await confirmDialog({
    title: `Compress “${session.title}”?`,
    body: `Compress ${session.title} and its ${plural(kids, "sub-chat")} into one fresh chat? They move to Deleted (restorable for a week).`,
    confirmLabel: "Compress",
  });
  if (!ok) return;
  const res = await run("Could not compress", () => api.compress(session.id));
  if (!res) return;
  ctx.patchSession(session.id, { compress_state: "queued" });
  toast(
    res.busy ? `Compress queued, waiting for ${plural(res.busy, "busy chat")}` : "Compressing…",
    "ok",
  );
}
export async function cancelCompress(ctx: Store, id: string) {
  ctx.patchSession(id, { compress_state: undefined });
  await run("Could not cancel", () => api.cancelCompress(id));
}
// Incinerate is delete for test chats: no last analysis, no archive, and what
// the chat added (its memories, notes, todos) is forgotten.
export async function deleteSessions(ctx: Store, ids: string[], what?: string, incinerate = false) {
  if (!ids.length) return;
  const one = ids.length === 1 ? ctx.session(ids[0]) : undefined;
  const verb = incinerate ? "Incinerate" : "Delete";
  // The hub deletes every chat started from these too (handoffs, split tasks).
  const kids = descendants(ctx.state.sessions, ids);
  const kidsNote = kids.length
    ? ` ${plural(kids.length, "chat")} started from ${one ? "it" : "them"} ${kids.length === 1 ? "goes" : "go"} too.`
    : "";
  const ok = await confirmDialog({
    title: one
      ? `${verb} “${one.title}”?`
      : `${verb} ${plural(ids.length, "chat")}${what ? ` in ${what}` : ""}?`,
    body: incinerate
      ? "Removed completely, with the memories only it produced. Nothing is archived." + kidsNote
      : "Key parts are archived for memory, then the chat is removed." + kidsNote,
    confirmLabel: one ? `${verb} chat` : `${verb} ${plural(ids.length, "chat")}`,
    danger: true,
  });
  if (!ok) return;
  if (ids.length === 1) {
    const runItem = await run(`${verb} failed`, () =>
      api.deleteSession(ids[0], incinerate).then(() => true),
    );
    if (runItem) ctx.forgetSessions([...ids, ...kids]);
  } else {
    const bulkItem = await bulk(ctx, ids, incinerate ? "incinerate" : "delete", {});
    if (bulkItem) {
      const failed = new Set(bulkItem.failed.map((data) => data.id));
      ctx.forgetSessions(ids.filter((id) => !failed.has(id)));
    }
  }
}
// descendants lists every chat started from ids, at any depth, excluding ids themselves.
export function descendants(sessions: Session[], ids: string[]): string[] {
  const seen = new Set(ids);
  const out: string[] = [];
  for (let frontier = ids; frontier.length;) {
    const parents = new Set(frontier);
    frontier = sessions
      .filter((s) => s.parent_id && parents.has(s.parent_id) && !seen.has(s.id))
      .map((s) => s.id);
    frontier.forEach((id) => (seen.add(id), out.push(id)));
  }
  return out;
}
async function bulk(
  ctx: Store,
  ids: string[],
  action: Parameters<typeof api.bulk>[1],
  extra: Parameters<typeof api.bulk>[2],
  ok?: string,
) {
  const runItem = await run("Bulk action failed", () => api.bulk(ids, action, extra));
  if (!runItem) {
    ctx.refresh();
    return undefined;
  }
  if (runItem.failed?.length)
    toast(
      `${runItem.ok} done, ${runItem.failed.length} failed: ${runItem.failed[0].error}`,
      "error",
    );
  else if (ok) toast(ok, "ok");
  if (action !== "delete" && action !== "incinerate") ctx.refresh();
  return runItem;
}
export const copy = (text: string) =>
  navigator.clipboard?.writeText(text).then(
    () => toast("Copied", "ok"),
    () => toast("Copy failed", "error"),
  );
function moveSubmenu(ctx: Store, projectId: string, ids: string[], current?: string): MenuItem[] {
  const wss = ctx.state.workstreams
    .filter((workstream) => workstream.project_id === projectId)
    .sort((first, second) => first.sort - second.sort || first.name.localeCompare(second.name));
  return [
    ...wss.map((workstream): MenuItem => ({
      label: workstream.name,
      swatch: workstream.color,
      checked: workstream.id === current,
      disabled: ids.length === 1 && workstream.id === current,
      onSelect: () => moveSessions(ctx, ids, workstream.id),
    })),
    {
      label: "Unsorted",
      disabled: ids.length === 1 && !current,
      onSelect: () => moveSessions(ctx, ids, ""),
    },
    { type: "separator" },
    {
      label: "New workstream…",
      icon: Plus,
      onSelect: () =>
        newWorkstream(ctx, projectId, (workstream) => moveSessions(ctx, ids, workstream.id)),
    },
  ];
}
export function sessionMenu(ctx: Store, session: Session): MenuItem[] {
  const ticket = (session.ticket_keys ?? [])[0];
  return [
    {
      label: "Open",
      icon: MessageSquarePlus,
      onSelect: () => ctx.openTab({ kind: "session", id: session.id }),
    },
    {
      label: "Open to the side",
      icon: Columns2,
      hint: "Ctrl+\\",
      onSelect: () => ctx.openTab({ kind: "session", id: session.id }, { side: true }),
    },
    { type: "separator" },
    { label: "Rename…", icon: Pencil, onSelect: () => renameSession(ctx, session) },
    {
      label: "Move to workstream",
      icon: FolderInput,
      submenu: moveSubmenu(ctx, session.project_id, [session.id], session.workstream_id),
    },
    {
      label: ticket ? `Ticket: ${ticket}…` : "Set ticket…",
      icon: Tag,
      onSelect: () => setTicket(ctx, [session.id], session.project_id, ticket),
    },
    ...(ticket
      ? [
          {
            label: "Clear ticket",
            icon: X,
            onSelect: () => applyTickets(ctx, [session.id], []),
          } as MenuItem,
        ]
      : []),
    {
      label: "Analyze now",
      icon: Sparkles,
      disabled: session.analysis_status === "running",
      onSelect: () => analyze(ctx, [session.id]),
    },
    session.auto_approve
      ? {
          label: "Stop auto-approving tools",
          icon: ShieldOff,
          onSelect: () => setChatAutoApprove(ctx, session, false),
        }
      : {
          label: "Always approve tools in this chat",
          icon: ShieldCheck,
          onSelect: () => setChatAutoApprove(ctx, session, true),
        },
    {
      label: "Open shell beside",
      icon: SquareTerminal,
      hint: "Ctrl+Shift+`",
      disabled: !ctx.state.nodes.some((node) => node.id === session.node_id && node.online),
      onSelect: () => ctx.openSideShell(session),
    },
    // A terminal TUI isn't used on a phone (a tablet still gets it).
    ...(window.matchMedia(MOBILE_QUERY).matches
      ? []
      : [
          {
            label: "Open in TUI",
            icon: SquareTerminal,
            disabled: !session.cli_session_id || session.status === "tui",
            onSelect: () => ctx.openTui(session),
          } satisfies MenuItem,
        ]),
    {
      label: "Copy id",
      icon: Copy,
      hint: session.id.slice(0, 8),
      onSelect: () => copy(session.id),
    },
    { type: "separator" },
    session.starred
      ? { label: "Unstar", icon: StarOff, onSelect: () => star(ctx, [session.id], false) }
      : { label: "Star", icon: Star, onSelect: () => star(ctx, [session.id], true) },
    session.archived
      ? {
          label: "Unarchive",
          icon: ArchiveRestore,
          onSelect: () => archive(ctx, [session.id], false),
        }
      : { label: "Archive", icon: Archive, onSelect: () => archive(ctx, [session.id], true) },
    {
      label: "Compress…",
      icon: FoldVertical,
      disabled: !!session.compress_state,
      onSelect: () => compressSession(ctx, session),
    },
    {
      label: "Delete…",
      icon: Trash2,
      danger: true,
      onSelect: () => deleteSessions(ctx, [session.id]),
    },
    {
      label: "Incinerate…",
      icon: Flame,
      danger: true,
      onSelect: () => deleteSessions(ctx, [session.id], undefined, true),
    },
  ];
}
export function bulkMenu(ctx: Store, ids: string[]): MenuItem[] {
  const sessions = ids
    .map((id) => ctx.session(id))
    .filter((session): session is Session => !!session);
  const pid = sessions[0]?.project_id ?? "";
  const sameProject = sessions.every((session) => session.project_id === pid);
  const lengthItem = sessions.length;
  return [
    { type: "header", label: `${plural(lengthItem, "chat")} selected` },
    {
      label: "Open all",
      icon: MessageSquarePlus,
      disabled: lengthItem > 8,
      onSelect: () =>
        sessions.forEach((session) => ctx.openTab({ kind: "session", id: session.id })),
    },
    {
      label: "Move to workstream",
      icon: FolderInput,
      disabled: !sameProject,
      submenu: sameProject ? moveSubmenu(ctx, pid, ids) : [],
    },
    {
      label: "Set ticket…",
      icon: Tag,
      disabled: !sameProject,
      onSelect: () => setTicket(ctx, ids, pid),
    },
    { label: "Analyze", icon: Sparkles, onSelect: () => analyze(ctx, ids) },
    { type: "separator" },
    {
      label: "Archive",
      icon: Archive,
      onSelect: () =>
        archive(
          ctx,
          ids.filter((id) => !ctx.session(id)?.archived),
          true,
        ),
    },
    {
      label: "Unarchive",
      icon: ArchiveRestore,
      disabled: !sessions.some((session) => session.archived),
      onSelect: () =>
        archive(
          ctx,
          sessions.filter((session) => session.archived).map((session) => session.id),
          false,
        ),
    },
    {
      label: `Delete ${plural(lengthItem, "chat")}…`,
      icon: Trash2,
      danger: true,
      onSelect: () => deleteSessions(ctx, ids),
    },
    {
      label: `Incinerate ${plural(lengthItem, "chat")}…`,
      icon: Flame,
      danger: true,
      onSelect: () => deleteSessions(ctx, ids, undefined, true),
    },
  ];
}

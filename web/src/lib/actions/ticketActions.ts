import {
  Archive,
  Copy,
  ExternalLink,
  MessageSquarePlus,
  Sparkles,
  Trash2,
  FilePlus2,
} from "lucide-react";
import { api } from "@/api/client";
import { toast } from "@/components/ui/Dialogs";
import type { MenuItem } from "@/components/ui/ContextMenu";
import { safeHref } from "@/lib/safeUrl";
import { type Store, errMsg } from "./actionHelpers";
import { sessionsIn } from "./workstreamActions";
import { copy, analyze, archive, deleteSessions } from "./sessionActions";

export async function openJira(ctx: Store, projectId: string, key: string) {
  const projectItem = ctx.project(projectId);
  const link = (projectItem?.links ?? []).find(
    (link) => /atlassian\.net|jira/i.test(link.url) || /jira/i.test(link.label),
  );
  if (link) {
    try {
      window.open(`${new URL(link.url).origin}/browse/${key}`, "_blank", "noopener");
      return;
    } catch {}
  }
  const node = ctx.state.nodes.find((node) => node.id === projectItem?.node_id);
  if (!node?.features?.includes("jira")) {
    toast("No Jira link for this project — add one in its settings", "error");
    return;
  }
  const openItem = window.open("about:blank", "_blank");
  if (openItem) openItem.opener = null; // the Jira page must not be able to steer this tab
  try {
    const issue = await api.rpc<{ url?: string }>(node.id, "jira.issue", { key });
    const url = issue?.url && /^https:/i.test(issue.url) ? safeHref(issue.url) : undefined;
    if (url && openItem) openItem.location.href = url;
    else openItem?.close();
  } catch (error) {
    openItem?.close();
    toast(`Jira: ${errMsg(error)}`, "error");
  }
}
export function ticketMenu(
  ctx: Store,
  projectId: string,
  key: string,
  workstreamId?: string,
): MenuItem[] {
  const mine = sessionsIn(ctx, projectId, (session) => (session.ticket_keys ?? [])[0] === key);
  const live = mine.filter((session) => !session.archived);
  return [
    {
      label: "New chat for ticket",
      icon: MessageSquarePlus,
      onSelect: () =>
        ctx.openNewChat({ projectId, workstream_id: workstreamId, ticket_keys: [key] }),
    },
    {
      label: "Open overview",
      icon: FilePlus2,
      onSelect: () => ctx.openTab({ kind: "ticket", id: `${projectId}:${key}` }),
    },
    { label: "Open in Jira", icon: ExternalLink, onSelect: () => openJira(ctx, projectId, key) },
    { label: "Copy key", icon: Copy, onSelect: () => copy(key) },
    { type: "separator" },
    {
      label: `Analyze all (${live.length})`,
      icon: Sparkles,
      disabled: !live.length,
      onSelect: () =>
        analyze(
          ctx,
          live.map((session) => session.id),
        ),
    },
    {
      label: `Archive all (${live.length})`,
      icon: Archive,
      disabled: !live.length,
      onSelect: () =>
        archive(
          ctx,
          live.map((session) => session.id),
          true,
        ),
    },
    {
      label: `Delete all (${mine.length})…`,
      icon: Trash2,
      danger: true,
      disabled: !mine.length,
      onSelect: () =>
        deleteSessions(
          ctx,
          mine.map((session) => session.id),
          key,
        ),
    },
  ];
}

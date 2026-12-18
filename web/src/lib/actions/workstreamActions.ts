import {
  Archive,
  FolderInput,
  MessageSquarePlus,
  Palette,
  Pencil,
  Sparkles,
  SquareTerminal,
  Trash2,
  FilePlus2,
} from "lucide-react";
import { api } from "@/api/client";
import type { Project, Session, Workstream } from "@/types";
import { confirmDialog, promptDialog } from "@/components/ui/Dialogs";
import type { MenuItem } from "@/components/ui/ContextMenu";
import { tabKey } from "@/lib/layout";
import { type Store, WS_COLORS, run, plural } from "@/lib/actions/actionHelpers";
import { analyze, archive, deleteSessions } from "@/lib/actions/sessionActions";

export async function newWorkstream(
  ctx: Store,
  projectId: string,
  then?: (workstream: Workstream) => void,
) {
  const name = await promptDialog({
    title: "New workstream",
    label: "Name",
    placeholder: "e.g. Sample Tracker",
    confirmLabel: "Create",
  });
  if (!name) return;
  const used = new Set(
    ctx.state.workstreams
      .filter((workstream) => workstream.project_id === projectId)
      .map((workstream) => workstream.color),
  );
  const color = WS_COLORS.find((text) => !used.has(text)) ?? WS_COLORS[0];
  const runItem = await run("Could not create workstream", () =>
    api.createWorkstream(projectId, { name, color }),
  );
  if (!runItem) return;
  await ctx.refresh();
  then?.(runItem);
}
export function workstreamCwd(
  project: Project | undefined,
  workstream?: Workstream,
): string | undefined {
  const text = workstream?.match_paths?.find(
    (match_path) => match_path && !/[*?[]/.test(match_path),
  );
  if (!text) return project?.default_cwd;
  if (text.startsWith("/") || text.startsWith("~")) return text;
  return project ? `${project.default_cwd.replace(/\/+$/, "")}/${text.replace(/^\.\//, "")}` : text;
}
export const sessionsIn = (ctx: Store, pid: string, callback: (session: Session) => boolean) =>
  ctx.state.sessions.filter((session) => session.project_id === pid && callback(session));
export async function renameWorkstream(ctx: Store, workstream: Workstream) {
  const name = await promptDialog({
    title: "Rename workstream",
    initial: workstream.name,
    confirmLabel: "Rename",
  });
  if (!name || name === workstream.name) return;
  await run("Rename failed", () => api.updateWorkstream(workstream.id, { name }));
  ctx.refresh();
}
export async function deleteWorkstream(ctx: Store, workstream: Workstream) {
  const lengthItem = sessionsIn(
    ctx,
    workstream.project_id,
    (session) => session.workstream_id === workstream.id,
  ).length;
  const ok = await confirmDialog({
    title: `Delete workstream “${workstream.name}”?`,
    body: lengthItem
      ? `Its ${plural(lengthItem, "chat")} move to Unsorted. Nothing else is deleted.`
      : "It has no chats.",
    confirmLabel: "Delete workstream",
    danger: true,
  });
  if (!ok) return;
  await run("Delete failed", () => api.deleteWorkstream(workstream.id), "Workstream deleted");
  ctx.updateLayout((layout) => ({
    ...layout,
    groups: layout.groups.map((group) => ({
      ...group,
      tabs: group.tabs.filter((tab) => tabKey(tab) !== `workstream:${workstream.id}`),
    })),
  }));
  ctx.refresh();
  ctx.loadKnowledge(workstream.project_id);
}
export function workstreamMenu(
  ctx: Store,
  projectId: string,
  workstreamItem?: Workstream,
): MenuItem[] {
  const inWs = (session: Session) =>
    workstreamItem
      ? session.workstream_id === workstreamItem.id
      : !session.workstream_id || !ctx.workstream(session.workstream_id);
  const all = sessionsIn(ctx, projectId, inWs);
  const live = all.filter((session) => !session.archived);
  const name = workstreamItem?.name ?? "Unsorted";
  const projectItem = ctx.project(projectId);
  return [
    {
      label: "New chat here",
      icon: MessageSquarePlus,
      onSelect: () =>
        ctx.openNewChat({
          projectId,
          workstream_id: workstreamItem?.id,
          cwd: workstreamItem ? workstreamCwd(projectItem, workstreamItem) : undefined,
        }),
    },
    {
      label: "New terminal here",
      icon: SquareTerminal,
      onSelect: () =>
        ctx.newTerminal(projectId, {
          cwd: workstreamCwd(projectItem, workstreamItem),
          title: workstreamItem ? `${workstreamItem.name} shell` : undefined,
        }),
    },
    ...(workstreamItem
      ? [
          {
            label: "Open overview",
            icon: FilePlus2,
            onSelect: () => ctx.openTab({ kind: "workstream", id: workstreamItem.id }),
          } as MenuItem,
        ]
      : []),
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
    ...(workstreamItem
      ? [
          { type: "separator" } as MenuItem,
          {
            label: "Rename…",
            icon: Pencil,
            onSelect: () => renameWorkstream(ctx, workstreamItem),
          } as MenuItem,
          {
            label: "Edit aliases…",
            icon: Pencil,
            onSelect: async () => {
              const value = await promptDialog({
                title: "Edit aliases",
                label: "Aliases (comma separated)",
                initial: (workstreamItem.aliases ?? []).join(", "),
                confirmLabel: "Save",
              });
              if (value === undefined || value === null) return;
              await run("Could not edit aliases", () =>
                api.updateWorkstream(workstreamItem.id, {
                  aliases: value
                    .split(",")
                    .map((text) => text.trim())
                    .filter(Boolean),
                }),
              );
              ctx.refresh();
            },
          } as MenuItem,
          {
            label: "Merge into",
            icon: FolderInput,
            submenu: ctx.state.workstreams
              .filter((other) => other.project_id === projectId && other.id !== workstreamItem.id)
              .map((other): MenuItem => ({
                label: other.name,
                swatch: other.color,
                onSelect: async () => {
                  if (
                    !(await confirmDialog({
                      title: `Merge “${workstreamItem.name}” into “${other.name}”?`,
                      body:
                        "Chats, tickets and notes move to the target. The old " +
                        "name becomes an alias.",
                      confirmLabel: "Merge",
                    }))
                  )
                    return;
                  await run("Merge failed", () => api.mergeWorkstream(workstreamItem.id, other.id));
                  await ctx.refresh();
                  ctx.loadKnowledge(projectId);
                },
              })),
          } as MenuItem,
          {
            label: "Color",
            icon: Palette,
            submenu: WS_COLORS.map((text): MenuItem => ({
              label: text,
              swatch: text,
              checked: text === workstreamItem.color,
              onSelect: async () => {
                await run("Could not change color", () =>
                  api.updateWorkstream(workstreamItem.id, { color: text }),
                );
                ctx.refresh();
              },
            })),
          } as MenuItem,
        ]
      : []),
    { type: "separator" },
    {
      label: `Archive all chats (${live.length})`,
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
      label: `Delete all chats (${all.length})…`,
      icon: Trash2,
      danger: true,
      disabled: !all.length,
      onSelect: () =>
        deleteSessions(
          ctx,
          all.map((session) => session.id),
          name,
        ),
    },
    ...(workstreamItem
      ? [
          {
            label: "Delete workstream…",
            icon: Trash2,
            danger: true,
            onSelect: () => deleteWorkstream(ctx, workstreamItem),
          } as MenuItem,
        ]
      : []),
  ];
}

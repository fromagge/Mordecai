import {
  Archive,
  MessageSquarePlus,
  Pencil,
  Plus,
  Settings,
  Sparkles,
  SquareTerminal,
  Trash2,
  Download,
  ImagePlus,
  ImageOff,
  Power,
  ShieldCheck,
  ShieldOff,
} from "lucide-react";
import { api } from "@/api/client";
import type { Project } from "@/types";
import { confirmDialog, promptDialog, toast } from "@/components/ui/Dialogs";
import type { MenuItem } from "@/components/ui/ContextMenu";
import { removeEverywhere, tabKey } from "@/lib/layout";
import { type Store, run, plural } from "./actionHelpers";
import { sessionsIn, newWorkstream } from "./workstreamActions";
import { analyze, archive, deleteSessions } from "./sessionActions";

export async function setProjectAutoApprove(ctx: Store, project: Project, on: boolean) {
  if (
    on &&
    !(await confirmDialog({
      title: `Always approve in ${project.name}?`,
      body:
        "Every tool request in this project's chats — file " +
        "writes, shell commands, Slack/GitHub/Jira posts — is " +
        "allowed without asking. Approvals still show in each " +
        "transcript.",
      confirmLabel: "Always approve",
    }))
  )
    return;
  if (
    await run(
      "Could not change auto-approve",
      () => api.updateProject(project.id, { auto_approve: on }),
      on
        ? `Tool requests in ${project.name} are now approved automatically`
        : `${project.name} chats ask before using tools again`,
    )
  )
    await ctx.refresh();
}
export async function importHistory(ctx: Store, project: Project) {
  const j = await run(
    "Import failed to start",
    () => api.importHistory(project.id),
    `Importing CLI history for ${project.name}…`,
  );
  if (j) ctx.refresh();
}
export async function renameProject(ctx: Store, project: Project, name?: string) {
  const next = (
    name ??
    (await promptDialog({ title: "Rename project", initial: project.name, confirmLabel: "Rename" }))
  )?.trim();
  if (!next || next === project.name) return;
  if (await run("Rename failed", () => api.updateProject(project.id, { name: next })))
    await ctx.refresh();
}
export const LOGO_MAX_BYTES = 2 * 1024 * 1024;
export async function setProjectLogo(ctx: Store, project: Project, file: File) {
  if (!file.type.startsWith("image/")) {
    toast("Pick an image file (PNG, JPEG, SVG, WebP…)", "error");
    return;
  }
  if (file.size > LOGO_MAX_BYTES) {
    toast(`Logo is too large (${(file.size / 1048576).toFixed(1)} MB, max 2 MB)`, "error");
    return;
  }
  if (await run("Logo upload failed", () => api.uploadLogo(project.id, file), "Logo updated"))
    await ctx.refresh();
}
export function pickProjectLogo(ctx: Store, project: Project) {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = "image/*";
  input.onchange = () => {
    const filesItem = input.files?.[0];
    if (filesItem) setProjectLogo(ctx, project, filesItem);
  };
  input.click();
}
export async function removeProjectLogo(ctx: Store, project: Project) {
  if (await run("Could not remove logo", () => api.removeLogo(project.id), "Logo removed"))
    await ctx.refresh();
}
export async function deleteProject(ctx: Store, project: Project) {
  const chats = sessionsIn(ctx, project.id, () => true).length;
  const terms = ctx.state.terminals.filter((terminal) => terminal.project_id === project.id).length;
  const ok = await confirmDialog({
    title: `Delete project “${project.name}”?`,
    body:
      `Its ${chats ? `${plural(chats, "chat")}, ` : ""}` +
      `${terms ? `${plural(terms, "terminal")}, ` : ""}` +
      `workstreams, notes and memory are removed from Mordecai` +
      `${chats ? "; running chats are stopped" : ""}. ` +
      `Files on the node are not touched. This cannot be undone.`,
    confirmLabel: "Delete project",
    danger: true,
  });
  if (!ok) return;
  const keys = ctx.layout.groups
    .flatMap((group) => group.tabs)
    .filter((tabRef) => ctx.projectOfTab(tabRef) === project.id)
    .map(tabKey);
  if (
    !(await run(
      "Delete failed",
      () => api.deleteProject(project.id).then(() => true),
      `Deleted ${project.name}`,
    ))
  )
    return;
  if (keys.length) ctx.updateLayout((layout) => removeEverywhere(layout, keys));
  await ctx.refresh();
}
export async function powerOffNode(ctx: Store, nodeId: string) {
  const nodeInfo = ctx.state.nodes.find((node) => node.id === nodeId);
  if (!nodeInfo) return;
  const running = ctx.state.sessions.filter(
    (session) => session.node_id === nodeId && session.status === "running",
  ).length;
  const ok = await confirmDialog({
    title: `Turn off ${nodeInfo.hostname}?`,
    body:
      `${
        running
          ? `${plural(running, "running chat")} will be stopped (their history is kept). `
          : ""
      }` + `The worker shuts down and goes offline; start it again from Proxmox when you need it.`,
    confirmLabel: "Turn off",
    danger: true,
  });
  if (!ok) return;
  if (await run("Turn off failed", () => api.rpc(nodeId, "node.poweroff").then(() => true)))
    toast(`${nodeInfo.hostname} is shutting down`, "ok");
}
export async function powerOnNode(ctx: Store, nodeId: string) {
  const nodeInfo = ctx.state.nodes.find((node) => node.id === nodeId);
  if (!nodeInfo) return;
  const name = nodeInfo.hostname || nodeInfo.id;
  toast(`Turning on ${name}…`, "info");
  if (!(await run("Turn on failed", () => api.wakeNode(nodeId).then(() => true)))) return;
  toast(`${name} is on`, "ok");
  await ctx.refresh();
}
export function projectMenu(ctx: Store, project: Project): MenuItem[] {
  const all = sessionsIn(ctx, project.id, () => true);
  const live = all.filter((session) => !session.archived);
  return [
    {
      label: "New chat",
      icon: MessageSquarePlus,
      hint: "Alt N",
      onSelect: () => ctx.openNewChat({ projectId: project.id }),
    },
    {
      label: "New terminal",
      icon: SquareTerminal,
      hint: "Alt T",
      onSelect: () => ctx.newTerminal(project.id),
    },
    { label: "New workstream…", icon: Plus, onSelect: () => newWorkstream(ctx, project.id) },
    { type: "separator" },
    { label: "Import history", icon: Download, onSelect: () => importHistory(ctx, project) },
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
      label: "Settings",
      icon: Settings,
      onSelect: () => ctx.openTab({ kind: "project", id: project.id }),
    },
    ...workerPowerItems(ctx, project.node_id),
    { type: "separator" },
    { label: "Rename…", icon: Pencil, onSelect: () => renameProject(ctx, project) },
    {
      label: project.logo ? "Change logo…" : "Add logo…",
      icon: ImagePlus,
      onSelect: () => pickProjectLogo(ctx, project),
    },
    project.auto_approve
      ? {
          label: "Stop auto-approving tools",
          icon: ShieldOff,
          onSelect: () => setProjectAutoApprove(ctx, project, false),
        }
      : {
          label: "Always approve tools in this project…",
          icon: ShieldCheck,
          onSelect: () => setProjectAutoApprove(ctx, project, true),
        },
    ...(project.logo
      ? [
          {
            label: "Remove logo",
            icon: ImageOff,
            onSelect: () => removeProjectLogo(ctx, project),
          } as MenuItem,
        ]
      : []),
    { type: "separator" },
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
      label: `Delete all chats (${all.length})…`,
      icon: Trash2,
      danger: true,
      disabled: !all.length,
      onSelect: () =>
        deleteSessions(
          ctx,
          all.map((session) => session.id),
          project.name,
        ),
    },
    {
      label: "Delete project…",
      icon: Trash2,
      danger: true,
      onSelect: () => deleteProject(ctx, project),
    },
  ];
}

function workerPowerItems(ctx: Store, nodeId: string): MenuItem[] {
  const node = ctx.state.nodes.find((item) => item.id === nodeId);
  if (!node) return [];
  if (!node.online && node.wakeable)
    return [{ label: "Turn on worker", icon: Power, onSelect: () => powerOnNode(ctx, nodeId) }];
  if (node.features?.includes("poweroff"))
    return [
      {
        label: "Turn off worker…",
        icon: Power,
        disabled: !node.online,
        onSelect: () => powerOffNode(ctx, nodeId),
      },
    ];
  return [];
}

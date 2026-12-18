import { Columns2, Pencil, TerminalSquare, Trash2, X, PanelRight } from "lucide-react";
import { api } from "@/api/client";
import type { Terminal } from "@/types";
import { promptDialog } from "@/components/ui/Dialogs";
import type { MenuItem } from "@/components/ui/ContextMenu";
import { type Store, run } from "@/lib/actions/actionHelpers";

export async function renameTerminal(ctx: Store, terminal: Terminal) {
  const title = await promptDialog({
    title: "Rename terminal",
    initial: terminal.title,
    confirmLabel: "Rename",
  });
  if (!title || title === terminal.title) return;
  ctx.patchTerminal(terminal.id, { title });
  await api.updateTerminal(terminal.id, { title }).catch(() => {});
}
export async function deleteTerminal(ctx: Store, terminal: Terminal) {
  if (terminal.status === "open") ctx.closeTerminal(terminal.id);
  const runItem = await run("Delete failed", () =>
    api.deleteTerminal(terminal.id).then(() => true),
  );
  if (runItem) ctx.forgetTerminal(terminal.id);
}
export async function deleteTerminals(ctx: Store, ts: Terminal[]) {
  for (const terminal of ts) await deleteTerminal(ctx, terminal);
}
export function terminalMenu(ctx: Store, terminal: Terminal): MenuItem[] {
  return [
    {
      label: "Open",
      icon: TerminalSquare,
      onSelect: () => ctx.openTab({ kind: "term", id: terminal.id }),
    },
    {
      label: "Open to the side",
      icon: Columns2,
      onSelect: () => ctx.openTab({ kind: "term", id: terminal.id }, { side: true }),
    },
    {
      label: "Show in panel",
      icon: PanelRight,
      disabled: terminal.status !== "open",
      onSelect: () =>
        ctx.setPanel((panelState) => ({
          ...panelState,
          open: true,
          maximized: false,
          byProject: {
            ...panelState.byProject,
            [terminal.project_id]: {
              terms: [
                ...new Set([
                  ...(panelState.byProject[terminal.project_id]?.terms ?? []),
                  terminal.id,
                ]),
              ],
              active: terminal.id,
            },
          },
        })),
    },
    { type: "separator" },
    { label: "Rename…", icon: Pencil, onSelect: () => renameTerminal(ctx, terminal) },
    {
      label: "Close",
      icon: X,
      disabled: terminal.status !== "open",
      onSelect: () => ctx.closeTerminal(terminal.id),
    },
    { label: "Delete", icon: Trash2, danger: true, onSelect: () => deleteTerminal(ctx, terminal) },
  ];
}

import { Columns2, SquareTerminal, Trash2, X } from "lucide-react";
import type { MenuItem } from "@/components/ui/ContextMenu";
import { closeGroup, closeOthers, closeToRight, moveTab, tabKey, type TabRef } from "@/lib/layout";
import { type Store } from "./actionHelpers";
import { deleteSessions } from "./sessionActions";

export function tabMenu(ctx: Store, tabRef: TabRef, count: number): MenuItem[] {
  const key = tabKey(tabRef);
  const group = ctx.layout.groups[count];
  const idx = group?.tabs.findIndex((tab) => tabKey(tab) === key) ?? -1;
  const sessionItem = tabRef.kind === "session" ? ctx.session(tabRef.id) : undefined;
  const other = ctx.layout.groups.length > 1 ? 1 - count : 1;
  return [
    { label: "Close", icon: X, hint: "Alt W", onSelect: () => ctx.closeTab(tabRef, count) },
    {
      label: "Close others",
      disabled: (group?.tabs.length ?? 0) < 2,
      onSelect: () => ctx.updateLayout((layout) => closeOthers(layout, key, count)),
    },
    {
      label: "Close to the right",
      disabled: idx < 0 || idx === (group?.tabs.length ?? 0) - 1,
      onSelect: () => ctx.updateLayout((layout) => closeToRight(layout, key, count)),
    },
    { label: "Close all", onSelect: () => ctx.updateLayout((layout) => closeGroup(layout, count)) },
    { type: "separator" },
    {
      label: count === 0 ? "Move to the right" : "Move to the left",
      icon: Columns2,
      disabled: ctx.layout.groups.length === 1 && (group?.tabs.length ?? 0) < 2,
      onSelect: () => ctx.updateLayout((layout) => moveTab(layout, key, count, other)),
    },
    {
      label: "Split right",
      icon: Columns2,
      hint: "Ctrl+\\",
      onSelect: () => ctx.openTab(tabRef, { group: other }),
    },
    ...(sessionItem
      ? [
          {
            label: "Open shell beside",
            icon: SquareTerminal,
            onSelect: () => ctx.openSideShell(sessionItem),
          } as MenuItem,
          { type: "separator" } as MenuItem,
          {
            label: "Delete chat…",
            icon: Trash2,
            danger: true,
            onSelect: () => deleteSessions(ctx, [sessionItem.id]),
          } as MenuItem,
        ]
      : []),
  ];
}

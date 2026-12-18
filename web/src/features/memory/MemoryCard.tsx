import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Star, Pencil, Trash2, MoreHorizontal, MoveRight } from "lucide-react";
import { menuBelow, type MenuItem } from "@/components/ui/ContextMenu";
import { api } from "@/api/client";
import type { Memory } from "@/types";
import { scopePatch, bodyIncludesTitle, memoryUsage } from "./memory";
import { cn } from "@/lib/util";
import Markdown from "@/components/ui/Markdown";
import { confirmDialog } from "@/components/ui/Dialogs";
import { kindIcons, reportMemoryError } from "./MemoryShared";
import { kindTint, sources, Confidence, Toggle } from "./memoryParts";
import { useStore } from "@/store/storeContext";

export function MemoryCard({
  memory: memory,
  onEdit,
  reload,
  titleOf,
}: {
  memory: Memory;
  titleOf?: (id: string) => string | undefined;
  onEdit: () => void;
  reload: () => Promise<unknown>;
}) {
  const store = useStore(),
    Icon = kindIcons[memory.kind];
  const [enabled, setEnabled] = useState(memory.enabled);
  useEffect(() => setEnabled(memory.enabled), [memory.enabled]);
  const toggle = async () => {
    setEnabled(!enabled);
    try {
      await api.updateMemory(memory.id, { enabled: !enabled });
      await reload();
    } catch (error) {
      setEnabled(memory.enabled);
      reportMemoryError(error);
    }
  };
  const update = (partial: Partial<Memory>) =>
    api.updateMemory(memory.id, partial).then(reload).catch(reportMemoryError);
  const remove = async () => {
    if (await confirmDialog({ title: "Delete memory?", body: memory.title, danger: true }))
      api.deleteMemory(memory.id).then(reload).catch(reportMemoryError);
  };
  const scopeName =
    memory.scope === "workstream"
      ? (store.workstream(memory.workstream_id)?.name ?? "Workstream")
      : memory.scope === "chat"
        ? "Chat"
        : "Project";
  const moveItems: MenuItem[] = [
    {
      label: "Project",
      checked: memory.scope === "project",
      onSelect: () => update(scopePatch("project")),
    },
    ...store.state.workstreams
      .filter((workstream) => workstream.project_id === memory.project_id)
      .map((workstream) => ({
        label: workstream.name,
        checked: memory.scope === "workstream" && memory.workstream_id === workstream.id,
        onSelect: () => update(scopePatch(workstream.id)),
      })),
    ...store.state.sessions
      .filter((session) => session.project_id === memory.project_id)
      .slice(0, 30)
      .map((session) => ({
        label: `Chat · ${session.title}`,
        checked: memory.scope === "chat" && memory.session_id === session.id,
        onSelect: () => update(scopePatch(`chat:${session.id}`)),
      })),
  ];
  const usage = memoryUsage(memory);
  const flags = [
    ...(memory.conflict_ids ?? []).map((id) => ({ id, conflict: true })),
    ...(memory.similar_ids ?? []).map((id) => ({ id, conflict: false })),
  ];
  const showTitle = !(memory.scope === "chat" && bodyIncludesTitle(memory));
  const more = (el: Element) =>
    menuBelow(el, [
      { label: "Edit", icon: Pencil, onSelect: onEdit },
      {
        label: memory.pinned ? "Unpin" : "Pin",
        icon: Star,
        onSelect: () => update({ pinned: !memory.pinned }),
      },
      { label: "Move to", icon: MoveRight, submenu: moveItems },
      { type: "separator" },
      { label: "Delete", icon: Trash2, danger: true, onSelect: remove },
    ]);
  return (
    <article
      id={`memory-${memory.id}`}
      data-testid="memory-card"
      className={cn(
        "group flex gap-3 px-4 py-3 transition-colors hover:bg-white/[0.015] " +
          "target:bg-accent/[0.06] max-md:px-3",
        !enabled && "opacity-50",
      )}
    >
      <Icon
        size={14}
        className={cn("mt-[0.1875rem] shrink-0", kindTint[memory.kind])}
        aria-hidden
      />
      <div className="min-w-0 flex-1">
        {showTitle && <h3 className="text-sm font-medium leading-snug text-ink">{memory.title}</h3>}
        <div className={cn("min-w-0", showTitle && "mt-0.5")}>
          <Markdown
            text={memory.body_md}
            className={
              "text-[0.8125rem] text-ink-2 prose-p:my-0.5 prose-p:leading-relaxed " +
              "prose-ul:my-0.5 prose-li:my-0 prose-code:text-[0.75rem] " +
              "prose-code:text-ink-2"
            }
          />
        </div>
        {flags.length > 0 && (
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {flags.map(({ id, conflict }) => (
              <a
                key={id}
                href={`#memory-${id}`}
                onClick={(event) => {
                  event.preventDefault();
                  document
                    .getElementById(`memory-${id}`)
                    ?.scrollIntoView({ behavior: "smooth", block: "center" });
                }}
                className={cn(
                  "inline-flex min-w-0 max-w-full items-center gap-1 rounded border px-1.5 text-2xs",
                  conflict
                    ? "border-warn/30 bg-warn/10 text-warn"
                    : "border-white/10 text-ink-3 hover:text-ink-2",
                )}
              >
                <span className="shrink-0">{conflict ? "May conflict" : "Similar"}</span>
                <span className="truncate">· {titleOf?.(id) ?? "memory"}</span>
              </a>
            ))}
          </div>
        )}
        <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-2xs text-ink-3">
          <span className="capitalize">{memory.kind}</span>
          <span className="text-ink-4">·</span>
          <span>{scopeName}</span>
          <span className="text-ink-4">·</span>
          <span>
            {memory.scope === "chat" && memory.source === "generated"
              ? "From chat"
              : sources[memory.source]}
          </span>
          {memory.source === "generated" && <Confidence value={memory.confidence} />}
          <span className="text-ink-4">·</span>
          <span>{usage.label}</span>
          {usage.stale && (
            <span className="rounded border border-white/10 px-1.5 text-3xs text-ink-4">Stale</span>
          )}
          {memory.updated_upstream && <span className="text-warn">Updated upstream</span>}
          {memory.source_session_ids.slice(0, 2).map((id) => (
            <Link
              className={
                "max-w-40 truncate text-ink-3 underline decoration-white/15 " +
                "underline-offset-2 hover:text-ink-2"
              }
              key={id}
              to={`/s/${id}`}
            >
              {store.state.sessions.find((session) => session.id === id)?.title ?? "Source chat"}
            </Link>
          ))}
          {memory.source_session_ids.length > 2 && (
            <span>+{memory.source_session_ids.length - 2}</span>
          )}
          {memory.source_path && (
            <span
              title={memory.source_path}
              className="max-w-56 truncate font-mono text-3xs text-ink-4"
            >
              {memory.source_path}
            </span>
          )}
          <span className="ml-auto flex items-center gap-2 md:hidden">
            {memory.pinned && (
              <Star size={12} className="text-warn" fill="currentColor" aria-label="Pinned" />
            )}
            <button
              className="icon-btn h-8 w-8"
              aria-label={`More actions for ${memory.title}`}
              onClick={(event) => more(event.currentTarget)}
            >
              <MoreHorizontal size={15} />
            </button>
            <Toggle on={enabled} label={`Enable ${memory.title}`} onChange={toggle} />
          </span>
        </div>
      </div>
      <div className="flex shrink-0 items-start gap-0.5 max-md:hidden">
        <button
          className={cn(
            "icon-btn h-6 w-6",
            memory.pinned
              ? "text-warn"
              : "opacity-0 focus-visible:opacity-100 group-hover:opacity-100",
          )}
          aria-label={memory.pinned ? "Unpin memory" : "Pin memory"}
          title={memory.pinned ? "Pinned: always included first" : "Pin"}
          onClick={() => update({ pinned: !memory.pinned })}
        >
          <Star size={13} fill={memory.pinned ? "currentColor" : "none"} />
        </button>
        <button
          className="icon-btn h-6 w-6 opacity-0 focus-visible:opacity-100 group-hover:opacity-100"
          aria-label={`Edit ${memory.title}`}
          title="Edit"
          onClick={onEdit}
        >
          <Pencil size={13} />
        </button>
        <button
          className={
            "icon-btn h-6 w-6 opacity-0 focus-visible:opacity-100 " +
            "group-hover:opacity-100 [@media(pointer:coarse)]:opacity-100"
          }
          aria-label={`More actions for ${memory.title}`}
          title="More"
          onClick={(event) => more(event.currentTarget)}
        >
          <MoreHorizontal size={14} />
        </button>
        <span className="ml-1.5 mt-1">
          <Toggle on={enabled} label={`Enable ${memory.title}`} onChange={toggle} />
        </span>
      </div>
    </article>
  );
}

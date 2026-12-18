import { createContext, useContext, useEffect, useState } from "react";
import { ArrowUpRight, Brain, ChevronRight, X } from "lucide-react";
import { Link } from "react-router-dom";
import { api } from "@/api/client";
import type { InjectedPreview, Memory, Session } from "@/types";
import {
  budgetLabel,
  bodyIncludesTitle,
  defaultRole,
  groupInjected,
  scopePatch,
} from "@/features/memory/memory";
import { confirmDialog } from "@/components/ui/Dialogs";
import {
  MEMORY_RELOAD_DEBOUNCE_MS,
  reportMemoryError,
  RoleSelect,
  useMemory,
} from "@/features/memory/MemoryShared";
import PlainText from "@/components/ui/PlainText";
import { useStore } from "@/store/storeContext";
import { ProgressBar } from "@/components/ui/indicators";
import { getHub } from "@/api/wsHub";

export const InjectionProject = createContext("");
export function ChatRole({ session: session }: { session: Session }) {
  const store = useStore(),
    { roles } = useMemory(session.project_id),
    [open, setOpen] = useState(false);
  const role =
    roles.find((role) => role.enabled && role.id === session.role_id) ??
    defaultRole(roles, session.workstream_id);
  return (
    <div className="relative min-w-0">
      <button
        className={
          "-ml-1 flex h-7 max-w-full items-center rounded-md px-1 !min-h-0 !min-w-0 text-xs " +
          "text-ink-2 hover:bg-white/[0.06] hover:text-ink"
        }
        title="Change role"
        onClick={() => setOpen(!open)}
      >
        <span className="truncate">
          {role?.name ?? "Automatic"}
          {session.memory_off ? " · memory off" : ""}
        </span>
      </button>
      {open && (
        <div
          className={
            "absolute left-0 top-full z-30 mt-2 w-72 space-y-3 rounded-xl border border-white/10 " +
            "bg-panel p-4 shadow-xl"
          }
        >
          <RoleSelect
            roles={roles}
            value={session.role_id ?? ""}
            workstreamId={session.workstream_id}
            onChange={(role_id) =>
              api
                .updateSession(session.id, { role_id })
                .then(() => store.refresh())
                .catch(reportMemoryError)
            }
          />
          <label className="flex items-center gap-2 text-xs">
            <input
              type="checkbox"
              checked={!session.memory_off}
              onChange={(event) =>
                api
                  .updateSession(session.id, { memory_off: !event.target.checked })
                  .then(() => store.refresh())
                  .catch(reportMemoryError)
              }
            />
            Include memory
          </label>
          <p className="text-xs text-ink-3">Changes apply on next start/resume.</p>
          <button className="btn" onClick={() => setOpen(false)}>
            Done
          </button>
        </div>
      )}
    </div>
  );
}
export function InjectionChip({
  roleId,
  memoryIds,
  bytes,
}: {
  roleId: string;
  memoryIds: string[];
  bytes: number;
}) {
  const projectId = useContext(InjectionProject);
  const { memories, roles } = useMemory(projectId);
  const roleName =
    roles.find((role) => role.id === roleId)?.name ?? (roleId ? "Selected role" : "None");
  const count = `${memoryIds.length} ${memoryIds.length === 1 ? "memory" : "memories"}`;
  return (
    <details className="group/inj text-2xs text-ink-3">
      <summary
        className={
          "flex min-w-0 cursor-pointer list-none items-center gap-2 px-1.5 hover:text-ink-2 " +
          "[&::-webkit-details-marker]:hidden"
        }
      >
        <span className="flex w-[13px] shrink-0 items-center justify-center">
          <ChevronRight size={10} className="transition-transform group-open/inj:rotate-90" />
        </span>
        <Brain size={12} className="shrink-0" />
        <span className="min-w-0 truncate">
          <span className="text-ink-2">{roleName}</span>
          <span className="text-ink-4"> · </span>
          {count}
        </span>
      </summary>
      <div className="ml-[13px] mt-1.5 space-y-0.5 border-l border-white/[0.08] py-0.5 pl-3">
        <p className="text-ink-4">{bytes.toLocaleString()} bytes · snapshot at start/resume</p>
        {memoryIds.map((id) => (
          <div key={id} className="truncate">
            {memories.find((memory) => memory.id === id)?.title ?? id}
          </div>
        ))}
      </div>
    </details>
  );
}
export function ChatMemory({ session: sessionItem }: { session: Session }) {
  const { memories, roles, error, reload } = useMemory(sessionItem.project_id),
    [preview, setPreview] = useState<InjectedPreview | null>(null),
    [previewError, setPreviewError] = useState("");
  useEffect(() => {
    let alive = true;
    const load = () =>
      api
        .injected(sessionItem.id)
        .then((injectedPreview) => {
          if (alive) {
            setPreview(injectedPreview);
            setPreviewError("");
          }
        })
        .catch((value) => {
          if (alive) setPreviewError(value.message);
        });
    let timer: ReturnType<typeof setTimeout> | undefined;
    void load();
    const unsub = getHub().subscribe("sessions", (serverMsg) => {
      if (
        ((serverMsg.type === "memory.updated" || serverMsg.type === "roles.updated") &&
          (serverMsg.project_id === sessionItem.project_id || !serverMsg.project_id)) ||
        (serverMsg.type === "session.updated" && serverMsg.session.id === sessionItem.id)
      ) {
        clearTimeout(timer);
        timer = setTimeout(() => void load(), MEMORY_RELOAD_DEBOUNCE_MS);
      }
    });
    return () => {
      alive = false;
      clearTimeout(timer);
      unsub();
    };
  }, [sessionItem.id, sessionItem.role_id, sessionItem.memory_off, sessionItem.workstream_id]);
  const change = (memory: Memory, patch: Partial<Memory>) =>
    api.updateMemory(memory.id, patch).then(reload).catch(reportMemoryError);
  const used = preview ? memories.filter((memory) => preview.memory_ids.includes(memory.id)) : [];
  const leftOut = preview
    ? memories.filter(
        (memory) =>
          memory.enabled &&
          !preview.memory_ids.includes(memory.id) &&
          groupInjected(memories, preview).some((data) => data.items.includes(memory)),
      ).length
    : 0;
  const youCount = preview?.scopes?.find((item) => item.scope === "you")?.included ?? 0;
  const mine = memories.filter(
    (memory) => memory.scope === "chat" && memory.session_id === sessionItem.id,
  );
  const pct = preview ? Math.min(100, Math.round((preview.bytes / 11500) * 100)) : 0;
  return (
    <details className="group/mem border-b border-white/[0.05] text-xs">
      <summary
        className={
          "group/blk flex h-9 cursor-pointer list-none items-center gap-1.5 pl-3 pr-3 " +
          "[&::-webkit-details-marker]:hidden"
        }
      >
        <span className="text-xs font-medium text-ink-2 group-hover/blk:text-ink">Memory</span>
        {preview && !sessionItem.memory_off && (
          <span className="font-mono text-3xs tabular-nums text-ink-4">
            {used.length + youCount}
          </span>
        )}
        <ChevronRight
          size={11}
          className="shrink-0 text-ink-4 transition-transform group-open/mem:rotate-90"
        />
        <span className="min-w-0 flex-1 truncate text-right text-2xs text-ink-4">
          {sessionItem.memory_off ? "Off" : preview ? `${pct}% of budget` : ""}
        </span>
      </summary>
      <div className="space-y-2 px-3 pb-3">
        {(error || previewError) && (
          <p role="alert" className="text-err">
            {error || previewError}
          </p>
        )}
        {sessionItem.memory_off && <p className="text-warn">Memory is off for this chat.</p>}
        {!preview ? (
          <p className="text-ink-3">Loading…</p>
        ) : (
          <>
            <ProgressBar
              label="Memory budget"
              total={11500}
              done={preview.bytes}
              tone={preview.bytes > 10500 ? "bg-warn/70" : "bg-ink-3/60"}
            />
            <ul className="space-y-0.5">
              {youCount > 0 && (
                <li>
                  <Link to="/settings/about-you" className="text-ink-2 hover:text-white">
                    About you · {youCount}
                  </Link>
                </li>
              )}
              {used.map((memory) => (
                <li key={memory.id} className="group/row flex items-center gap-1.5">
                  <Link
                    to={`/p/${sessionItem.project_id}/memory#memory-${memory.id}`}
                    className="min-w-0 flex-1 truncate text-ink-2 hover:text-white"
                  >
                    {memory.title}
                  </Link>
                  <button
                    className="icon-btn h-5 w-5 opacity-0 group-hover/row:opacity-100"
                    aria-label={`Exclude ${memory.title}`}
                    title="Turn this memory off everywhere"
                    onClick={async () => {
                      if (
                        await confirmDialog({
                          title: "Disable this memory globally?",
                          body: "It will be excluded from every chat on its next start/resume.",
                        })
                      )
                        change(memory, { enabled: false });
                    }}
                  >
                    <X size={11} />
                  </button>
                </li>
              ))}
            </ul>
            {leftOut > 0 && <p className="text-ink-3">{leftOut} more left out for size</p>}
          </>
        )}
        {mine.length > 0 && (
          <div className="space-y-2 pt-1">
            <div className="text-2xs text-ink-3">Saved from this chat</div>
            {mine.map((memory) => (
              <div key={memory.id}>
                {!bodyIncludesTitle(memory) && <p className="mb-0.5 text-ink">{memory.title}</p>}
                <PlainText text={memory.body_md} className="line-clamp-4 leading-5 text-ink-2" />
                <div className="mt-1.5 flex flex-wrap gap-3 text-2xs">
                  {sessionItem.workstream_id && (
                    <button
                      className="text-ink-3 hover:text-ink"
                      onClick={() => change(memory, scopePatch(sessionItem.workstream_id!))}
                    >
                      Promote to workstream
                    </button>
                  )}
                  <button
                    className="text-ink-3 hover:text-ink"
                    onClick={() => change(memory, scopePatch("project"))}
                  >
                    Promote to project
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
        <Link
          to={`/p/${sessionItem.project_id}/memory`}
          className="inline-flex items-center gap-0.5 text-2xs text-ink-3 hover:text-ink"
        >
          Memory & roles
          <ArrowUpRight size={10} />
        </Link>
      </div>
    </details>
  );
}

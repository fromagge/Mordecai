import { useEffect, useRef } from "react";
import { flushSync } from "react-dom";
import { cn } from "@/lib/util";
import { beginDrag, lockAxis, type Drag } from "@/lib/gesture/drag";
import { sheetSurface } from "@/lib/gesture/surfaces";
import { agentKind, ModelSelect } from "./ModelSelect";
import { ChatMemory, ChatRole } from "./ChatMemory";
import { X } from "lucide-react";
import type { Session } from "@/types";
import { ChatPrs, Related } from "./ChatPrs";
import { ChatMedia } from "./ChatMedia";
import { ChatProducts } from "./ChatProducts";
import { Analysis, Classification } from "./AnalysisView";
import { Board } from "./ChatBoard";
import { Injected } from "./Injected";
import { useStore } from "@/store/storeContext";

export default function ContextPanel({
  session: sessionItem,
  onClose,
  sheet,
  leaving,
  model,
  cwd,
  permissionMode,
  onModel,
}: {
  session: Session;
  onClose: (dragged?: boolean) => void;
  sheet?: boolean;
  leaving?: boolean;
  model?: string;
  cwd?: string;
  permissionMode?: string;
  onModel?: (text: string) => void;
}) {
  const store = useStore();
  const sheetRef = useRef<HTMLElement>(null);
  const backdropRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  // Dragging the header down takes the sheet with the finger and dismisses it past the threshold.
  useEffect(() => {
    const sheetEl = sheetRef.current,
      header = sheetEl?.firstElementChild as HTMLElement | null;
    if (!sheet || !sheetEl || !header) return;
    let from: { x: number; y: number } | null = null;
    let drag: Drag | null = null;
    const start = (event: TouchEvent) => {
      const touch = event.touches[0];
      from = event.touches.length === 1 ? { x: touch.clientX, y: touch.clientY } : null;
    };
    const move = (event: TouchEvent) => {
      const touch = event.touches[0];
      if (!from || !touch) return;
      const dx = touch.clientX - from.x,
        dy = touch.clientY - from.y;
      if (!drag) {
        const axis = lockAxis(dx, dy);
        if (!axis) return;
        if (axis === "x" || dy < 0) return void (from = null);
        drag = beginDrag(sheetSurface(sheetEl, backdropRef.current), 1, (complete) => {
          if (complete) flushSync(() => onCloseRef.current(true));
          drag = null;
        });
        from = { x: touch.clientX, y: touch.clientY };
        return;
      }
      if (event.cancelable) event.preventDefault();
      drag.move(touch.clientY - from.y, event.timeStamp);
    };
    const end = () => {
      drag?.end();
      from = null;
    };
    header.addEventListener("touchstart", start, { passive: true });
    header.addEventListener("touchmove", move, { passive: false });
    header.addEventListener("touchend", end, { passive: true });
    header.addEventListener("touchcancel", end, { passive: true });
    return () => {
      header.removeEventListener("touchstart", start);
      header.removeEventListener("touchmove", move);
      header.removeEventListener("touchend", end);
      header.removeEventListener("touchcancel", end);
    };
  }, [sheet]);
  const kind = agentKind(store.state, sessionItem.node_id, sessionItem.agent);
  return (
    <>
      {sheet && (
        <div
          ref={backdropRef}
          data-leaving={leaving || undefined}
          className="ctx-backdrop fixed inset-0 z-40 bg-black/50"
          onClick={() => onClose()}
          aria-hidden="true"
        />
      )}
      <aside
        ref={sheetRef}
        data-leaving={leaving || undefined}
        className={
          sheet
            ? "ctx-panel ctx-sheet fixed inset-x-0 bottom-0 z-50 flex max-h-[80vh] " +
              "flex-col rounded-t-xl border-t border-white/[0.08] " +
              "bg-panel pb-[env(safe-area-inset-bottom)] shadow-2xl"
            : "ctx-panel flex w-[21.25rem] shrink-0 flex-col border-l " +
              "border-white/[0.06] bg-panel max-[1100px]:w-[18.75rem]"
        }
        aria-label="Chat context"
      >
        <div className="flex h-10 shrink-0 items-center gap-2 border-b border-white/[0.06] px-3 max-md:h-12 max-md:px-5">
          <span className="text-sm font-medium text-ink">Context</span>
          <div className="flex-1" />
          <kbd className="kbd max-md:hidden" title="Keyboard shortcut: toggles this panel">
            Ctrl I
          </kbd>
          <button aria-label="Close context panel" className="icon-btn" onClick={() => onClose()}>
            <X size={13} />
          </button>
        </div>
        <div className={cn("min-h-0 flex-1 overflow-y-auto", sheet && "px-2")}>
          <div
            className={
              "grid grid-cols-[5.25rem_minmax(0,1fr)] items-center gap-x-2 gap-y-0.5 " +
              "border-b border-white/[0.05] px-3 py-2.5 text-xs"
            }
          >
            {onModel && (
              <>
                <span className="text-ink-3">Model</span>
                <ModelSelect
                  value={model ?? ""}
                  onChange={onModel}
                  kind={kind}
                  quiet
                  className="-ml-1 min-w-0 justify-self-start"
                />
              </>
            )}
            <span className="text-ink-3">Role</span>
            <ChatRole session={sessionItem} />
            <Classification session={sessionItem} />
            {cwd && (
              <>
                <span className="text-ink-3">Folder</span>
                <span className="min-w-0 truncate py-1 text-ink-2" title={cwd}>
                  {cwd.replace(/^\/(home|Users)\/[^/]+/, "~").replace(/^~\/projects\//, "")}
                </span>
              </>
            )}
            {permissionMode && (
              <>
                <span className="text-ink-3">Access</span>
                <span className="min-w-0 truncate py-1 text-ink-2">
                  {accessLabel(permissionMode)[0]}
                  {accessLabel(permissionMode)[1] && (
                    <span className="text-ink-4"> · {accessLabel(permissionMode)[1]}</span>
                  )}
                </span>
              </>
            )}
          </div>
          <Analysis session={sessionItem} />
          <Board session={sessionItem} />
          <ChatPrs session={sessionItem} />
          <Related session={sessionItem} />
          <ChatMedia session={sessionItem} />
          <ChatProducts session={sessionItem} />
          <ChatMemory session={sessionItem} />
          <Injected session={sessionItem} />
        </div>
      </aside>
    </>
  );
}

// What the agent may do without asking, in words rather than the Claude Code mode name.
function accessLabel(mode: string): [string, string?] {
  switch (mode) {
    case "bypassPermissions":
      return ["Full access"];
    case "acceptEdits":
      return ["Edits files", "asks before commands"];
    case "plan":
      return ["Read only", "plan mode"];
    case "auto":
      return ["Auto", "risky steps ask"];
    case "default":
      return ["Asks before changes"];
    default:
      return [mode];
  }
}

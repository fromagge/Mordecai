import { useEffect, useRef, useState, type ReactNode } from "react";
import { useNavigate, useLocation } from "react-router-dom";
import { ArrowLeft, ChevronDown, ExternalLink } from "lucide-react";
import { cn } from "@/lib/util";
import { useMedia } from "@/lib/media";
import { StatusDot } from "@/components/ui/status";
import type { RunStatus } from "@/types";
import type { Block, SharedMedia } from "@/types/trace";
import { type RowCtx, Rows } from "./ChatRows";
import { clearViewUpdated, useViewUpdatedAt } from "./viewTrack";

const SANDBOX = "allow-scripts allow-popups allow-popups-to-escape-sandbox";

// A shared view on its own screen over the chat: the page fills the space, new versions swap
// in place, and the chat's replies and composer stay within reach.
export function ViewScreen({
  sessionId,
  item,
  title,
  blocks,
  ctx,
  status,
  statusText,
  background,
  composer,
  chatPath,
}: {
  sessionId: string;
  item: SharedMedia | undefined;
  title: string;
  blocks: Block[];
  ctx: RowCtx;
  status: RunStatus;
  statusText: string;
  background?: number;
  composer: ReactNode;
  chatPath: string;
}) {
  const navigate = useNavigate();
  const location = useLocation();
  const wide = useMedia("(min-width: 1024px)");
  const [loaded, setLoaded] = useState(false);
  const [flash, setFlash] = useState(false);
  const updatedAt = useViewUpdatedAt(sessionId, item?.view);
  const shown = useRef(updatedAt);
  useEffect(() => setLoaded(false), [item?.src]);
  useEffect(() => {
    if (item?.view) clearViewUpdated(sessionId, item.view);
  }, [sessionId, item?.view]);
  useEffect(() => {
    if (!updatedAt || updatedAt === shown.current) return;
    shown.current = updatedAt;
    setFlash(true);
    if (item?.view) clearViewUpdated(sessionId, item.view);
    const timer = setTimeout(() => setFlash(false), 2000);
    return () => clearTimeout(timer);
  }, [updatedAt, sessionId, item?.view]);
  const back = () => (location.key === "default" ? navigate(chatPath) : navigate(-1));
  useEffect(() => {
    const callback = (event: KeyboardEvent) => {
      const el = event.target as HTMLElement | null;
      if (event.key !== "Escape" || el?.tagName === "TEXTAREA" || el?.tagName === "INPUT") return;
      event.stopPropagation();
      back();
    };
    window.addEventListener("keydown", callback, true);
    return () => window.removeEventListener("keydown", callback, true);
  });
  const external = item && !item.src.startsWith("data:") ? item.src : undefined;
  return (
    <div className="absolute inset-0 z-20 flex flex-col bg-panel animate-fade-in">
      <header className="flex h-12 shrink-0 items-center gap-1 border-b border-line px-1.5">
        <button
          type="button"
          className="icon-btn h-10 w-10"
          aria-label="Back to the chat"
          onClick={back}
        >
          <ArrowLeft size={18} />
        </button>
        <span className="min-w-0 truncate text-sm text-ink" title={title}>
          {title}
        </span>
        {item && <span className="shrink-0 text-2xs text-ink-3">v{item.version ?? 1}</span>}
        {flash && <span className="shrink-0 text-2xs text-warn">Updated</span>}
        <span className="flex-1" />
        {external && (
          <a
            href={external}
            target="_blank"
            rel="noreferrer"
            className="icon-btn h-10 w-10"
            aria-label="Open in a new tab"
            title="Open in a new tab"
          >
            <ExternalLink size={16} />
          </a>
        )}
      </header>
      <div className="flex min-h-0 flex-1">
        <div className="flex min-w-0 flex-1 flex-col">
          {item ? (
            <iframe
              src={item.src}
              title={title}
              sandbox={SANDBOX}
              onLoad={() => setLoaded(true)}
              className={cn(
                "min-h-0 w-full flex-1 border-0",
                loaded ? "bg-white" : "bg-transparent",
              )}
            />
          ) : (
            <div className="flex-1 p-6 text-sm text-ink-3">This view is not in the chat.</div>
          )}
          {!wide && (
            <>
              <ReplyStrip
                blocks={blocks}
                status={status}
                statusText={statusText}
                background={background}
              />
              {composer}
            </>
          )}
        </div>
        {wide && (
          <aside className="flex w-[380px] shrink-0 flex-col border-l border-line">
            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
              <Rows blocks={blocks.slice(-20)} ctx={ctx} />
            </div>
            <div className="flex shrink-0 items-center gap-2 px-3 py-1 text-2xs text-ink-3">
              <StatusDot status={status} background={background} />
              {statusText}
            </div>
            {composer}
          </aside>
        )}
      </div>
    </div>
  );
}

// Chat status and the first line of the newest reply on one line; tap to read it all.
function ReplyStrip({
  blocks,
  status,
  statusText,
  background,
}: {
  blocks: Block[];
  status: RunStatus;
  statusText: string;
  background?: number;
}) {
  const [open, setOpen] = useState(false);
  const reply = [...blocks].reverse().find((block) => block.kind === "assistant");
  const text = reply && reply.kind === "assistant" ? reply.text.trim() : "";
  const firstLine = text.split("\n").find((line) => line.trim()) ?? "";
  return (
    <div className="shrink-0 border-t border-line">
      <button
        type="button"
        onClick={() => text && setOpen(!open)}
        aria-expanded={open}
        className="flex h-[30px] w-full items-center gap-2 px-3 text-left text-2xs text-ink-3"
      >
        <StatusDot status={status} background={background} />
        <span className="shrink-0">{statusText}</span>
        {text && !open && <span className="min-w-0 flex-1 truncate text-ink-2">· {firstLine}</span>}
        {text && (
          <ChevronDown
            size={14}
            className={cn("ml-auto shrink-0 transition-transform", open && "rotate-180")}
          />
        )}
      </button>
      {open && (
        <div className="max-h-48 overflow-y-auto whitespace-pre-wrap break-words px-3 pb-2 text-xs text-ink-2">
          {text}
        </div>
      )}
    </div>
  );
}

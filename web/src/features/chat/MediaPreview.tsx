import { useEffect } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router-dom";
import { ChevronLeft, ChevronRight, Download, MessageSquare, X } from "lucide-react";
import { ModelView } from "./ModelView";
import { ZoomImage } from "@/components/ui/ZoomImage";
import type { SharedMedia } from "@/types/trace";

export interface PreviewItem {
  m: SharedMedia;
  label: string;
  href?: string;
}

// Full-size look at a shared screenshot or video, with arrows through the rest,
// instead of jumping to where it sits in the transcript.
export function MediaPreview({
  items,
  index,
  onIndex,
  onClose,
}: {
  items: PreviewItem[];
  index: number;
  onIndex: (i: number) => void;
  onClose: () => void;
}) {
  const it = items[index];
  const go = (count: number) => onIndex((index + count + items.length) % items.length);
  useEffect(() => {
    const callback = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onClose();
      }
      if (event.key === "ArrowRight" && items.length > 1) go(1);
      if (event.key === "ArrowLeft" && items.length > 1) go(-1);
    };
    window.addEventListener("keydown", callback, true);
    return () => window.removeEventListener("keydown", callback, true);
  });
  if (!it) return null;
  return createPortal(
    <div
      role="dialog"
      aria-label="Media preview"
      className="fixed inset-0 z-50 flex flex-col bg-black/85 animate-fade-in"
      onClick={onClose}
    >
      <header
        className="flex shrink-0 items-center gap-2 px-4 py-3 text-sm text-ink"
        onClick={(event) => event.stopPropagation()}
      >
        <span className="min-w-0 flex-1 truncate" title={it.label}>
          {it.label}
        </span>
        {items.length > 1 && (
          <span className="shrink-0 text-xs text-ink-2">
            {index + 1} / {items.length}
          </span>
        )}
        {it.href && (
          <Link to={it.href} onClick={onClose} className="btn btn-sm">
            <MessageSquare size={13} />
            Show in chat
          </Link>
        )}
        <a href={it.m.src} download={it.m.name ?? it.label} className="btn btn-sm">
          <Download size={13} />
          Download
        </a>
        <button className="icon-btn h-8 w-8" aria-label="Close preview" onClick={onClose}>
          <X size={16} />
        </button>
      </header>
      <div className="relative flex min-h-0 flex-1 items-center justify-center px-3 pb-6 md:px-14">
        {it.m.kind === "video" ? (
          <video
            key={it.m.src}
            src={it.m.src}
            controls
            autoPlay
            className="max-h-full max-w-full rounded bg-black"
            onClick={(event) => event.stopPropagation()}
          />
        ) : it.m.kind === "audio" ? (
          <audio
            key={it.m.src}
            src={it.m.src}
            controls
            autoPlay
            className="w-[min(32rem,100%)]"
            onClick={(event) => event.stopPropagation()}
          />
        ) : it.m.kind === "model" ? (
          <div
            key={it.m.src}
            className="h-full w-full max-w-4xl overflow-hidden rounded"
            onClick={(event) => event.stopPropagation()}
          >
            <ModelView src={it.m.src} interactive />
          </div>
        ) : (
          <ZoomImage key={it.m.src} src={it.m.src} alt={it.label} />
        )}
        {items.length > 1 && (
          <>
            <button
              aria-label="Previous"
              className={
                "absolute left-3 flex h-10 w-10 items-center justify-center rounded-full " +
                "bg-white/10 text-white hover:bg-white/20"
              }
              onClick={(event) => {
                event.stopPropagation();
                go(-1);
              }}
            >
              <ChevronLeft size={20} />
            </button>
            <button
              aria-label="Next"
              className={
                "absolute right-3 flex h-10 w-10 items-center justify-center rounded-full " +
                "bg-white/10 text-white hover:bg-white/20"
              }
              onClick={(event) => {
                event.stopPropagation();
                go(1);
              }}
            >
              <ChevronRight size={20} />
            </button>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}

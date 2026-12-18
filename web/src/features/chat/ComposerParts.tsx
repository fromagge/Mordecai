import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Camera, FileText, Image as ImageIcon, Mic, X } from "lucide-react";
import { FileViewer, viewable } from "./FileViewer";
import { fmtBytes } from "./images";
import { cn } from "@/lib/util";

/** A non-image attachment: name and size, a download link once sent. */
export function FileChip({
  name,
  size,
  href,
  className,
  mediaType,
}: {
  name: string;
  size?: number;
  href?: string;
  className?: string;
  mediaType?: string;
}) {
  const [viewing, setViewing] = useState(false);
  const kind = href ? viewable(name, mediaType) : undefined;
  const body = (
    <>
      <FileText size={18} className="shrink-0 text-ink-3" />
      <span className="min-w-0">
        <span className="block truncate text-xs text-ink">{name}</span>
        {size != null && <span className="block text-3xs text-ink-4">{fmtBytes(size)}</span>}
      </span>
    </>
  );
  const cls = cn(
    "flex max-w-[14rem] items-center gap-2 rounded-md border " +
      "border-line-strong bg-white/[0.03] px-2.5 py-1.5",
    className,
  );
  if (href && kind)
    return (
      <>
        <button
          type="button"
          onClick={() => setViewing(true)}
          title={`Open ${name}`}
          className={cn(cls, "text-left hover:border-accent/50 hover:bg-white/[0.06]")}
        >
          {body}
        </button>
        {viewing && (
          <FileViewer name={name} href={href} kind={kind} onClose={() => setViewing(false)} />
        )}
      </>
    );
  return href ? (
    <a
      href={href}
      download={name}
      title={`Download ${name}`}
      className={cn(cls, "hover:border-accent/50 hover:bg-white/[0.06]")}
    >
      {body}
    </a>
  ) : (
    <div className={cls} title={name}>
      {body}
    </div>
  );
}

export const ROUND =
  "flex h-[1.875rem] w-[1.875rem] !min-h-0 !min-w-0 shrink-0 items-center justify-center rounded-full";
export const GHOST =
  "bg-white/[0.06] text-ink-2 transition-colors hover:bg-white/[0.12] hover:text-ink " +
  "disabled:opacity-40";

/** Live bars of the mic level, newest on the right, older ones fading out to the left. */
export function Waveform({ level, active }: { level: number; active: boolean }) {
  // Keep enough history for a wide desktop bar; show as many as fit (one bar per 6px).
  const [bars, setBars] = useState<number[]>(() => Array(MAX_BARS).fill(0));
  const [fit, setFit] = useState(56);
  const box = useRef<HTMLDivElement>(null);
  const latest = useRef(level);
  latest.current = level;
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => setFit(Math.max(8, Math.min(MAX_BARS, Math.floor(el.clientWidth / 6))));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    if (!active) return;
    const id = window.setInterval(() => setBars((old) => [...old.slice(1), latest.current]), 70);
    return () => window.clearInterval(id);
  }, [active]);
  const shown = bars.slice(-fit);
  return (
    <div
      ref={box}
      aria-label="Recording"
      className="voice-live flex h-8 min-w-0 flex-1 items-center justify-end gap-[3px] overflow-hidden"
    >
      {shown.map((bar, index) => (
        <span
          key={index}
          className={cn(
            "w-[3px] shrink-0 rounded-full transition-[height] duration-100 ease-out",
            index === shown.length - 1 ? "bg-white" : "bg-ink-2",
          )}
          style={{ height: `${Math.max(3, Math.round(Math.min(1, bar * 1.3) * 32))}px` }}
        />
      ))}
    </div>
  );
}

const MAX_BARS = 240;

/** Shows the mic is live and hearing you: it reacts to the voice level. */
export function RecDot({ level }: { level: number }) {
  const v = Math.min(1, level);
  return (
    <span
      aria-hidden
      className="relative ml-0.5 flex h-[1.875rem] w-[1.875rem] shrink-0 items-center justify-center"
    >
      <span
        className="absolute inset-0 rounded-full bg-accent/20 transition-transform duration-100"
        style={{ transform: `scale(${1 + v * 0.45})` }}
      />
      <span className="absolute inset-0 rounded-full bg-accent" />
      <Mic size={15} strokeWidth={2.2} className="relative text-white" />
    </span>
  );
  return (
    <span
      aria-hidden
      className="relative ml-0.5 flex h-[1.875rem] w-[1.875rem] shrink-0 items-center justify-center"
    >
      <span
        className="absolute inset-0 rounded-full bg-err/20 transition-transform duration-100"
        style={{ transform: `scale(${1 + v * 0.45})` }}
      />
      <span className="absolute inset-0 rounded-full bg-err/15 ring-1 ring-err/40" />
      <Mic size={15} strokeWidth={2.2} className="relative text-err" />
    </span>
  );
}

export function AttachSheet({
  onClose,
  onPick,
}: {
  onClose: () => void;
  onPick: (which: "camera" | "photos" | "files") => void;
}) {
  useEffect(() => {
    const key = (event: KeyboardEvent) => event.key === "Escape" && onClose();
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onClose]);
  const tiles = [
    { id: "camera", label: "Camera", icon: Camera },
    { id: "photos", label: "Photos", icon: ImageIcon },
    { id: "files", label: "Files", icon: FileText },
  ] as const;
  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-end bg-black/50 animate-fade-in"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-label="Attach"
        className={
          "w-full rounded-t-[22px] border-t border-line-strong bg-overlay px-5 pt-2 " +
          "shadow-sheet animate-sheet-up"
        }
        style={{ paddingBottom: "max(1.25rem, env(safe-area-inset-bottom))" }}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="mx-auto mb-3 h-1 w-9 rounded-full bg-white/20" />
        <div className="mb-4 flex items-center justify-between">
          <span className="text-sm font-medium text-ink">Attach</span>
          <button type="button" aria-label="Close" className={cn(ROUND, GHOST)} onClick={onClose}>
            <X size={16} />
          </button>
        </div>
        <div className="grid grid-cols-3 gap-3">
          {tiles.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              className="flex flex-col items-center gap-2 rounded-2xl bg-white/[0.04] py-3 hover:bg-white/[0.08]"
              onClick={() => onPick(id)}
            >
              <span className="flex h-12 w-12 items-center justify-center rounded-full bg-white/[0.08] text-ink">
                <Icon size={22} />
              </span>
              <span className="text-xs text-ink-2">{label}</span>
            </button>
          ))}
        </div>
      </div>
    </div>,
    document.body,
  );
}

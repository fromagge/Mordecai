import { useCallback, useEffect, useRef, useState } from "react";
import { Minus, Plus } from "lucide-react";
import { cn } from "@/lib/util";

const MIN = 1,
  MAX = 8,
  STEP = 1.6;

type View = { s: number; x: number; y: number };

// An image that zooms and pans inside its own box: pinch, wheel or trackpad,
// double-click or double-tap, drag to pan, and +/− buttons or keys. The page
// itself never zooms (touch-action: none on the stage).
export function ZoomImage({
  src,
  alt,
  className,
}: {
  src: string;
  alt: string;
  className?: string;
}) {
  const stage = useRef<HTMLDivElement>(null);
  const img = useRef<HTMLImageElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View>({ s: 1, x: 0, y: 0 });
  const viewRef = useRef(view);
  viewRef.current = view;
  const [dragging, setDragging] = useState(false);

  // Keep the image covering the stage; a smaller-than-stage image stays centred.
  const clamp = useCallback((next: View): View => {
    const box = stage.current?.getBoundingClientRect(),
      el = img.current;
    const s = Math.min(MAX, Math.max(MIN, next.s));
    if (!box || !el || s === 1) return { s, x: 0, y: 0 };
    const mx = Math.max(0, (el.offsetWidth * s - box.width) / 2),
      my = Math.max(0, (el.offsetHeight * s - box.height) / 2);
    return {
      s,
      x: Math.min(mx, Math.max(-mx, next.x)),
      y: Math.min(my, Math.max(-my, next.y)),
    };
  }, []);

  // Zoom to scale s, keeping the client point (cx, cy) under the finger/cursor.
  const zoomAt = useCallback(
    (s: number, cx?: number, cy?: number) => {
      const box = stage.current?.getBoundingClientRect();
      const cur = viewRef.current;
      if (!box) return;
      const target = Math.min(MAX, Math.max(MIN, s));
      const px = (cx ?? box.left + box.width / 2) - (box.left + box.width / 2),
        py = (cy ?? box.top + box.height / 2) - (box.top + box.height / 2);
      const k = target / cur.s;
      setView(clamp({ s: target, x: px - (px - cur.x) * k, y: py - (py - cur.y) * k }));
    },
    [clamp],
  );

  useEffect(() => setView({ s: 1, x: 0, y: 0 }), [src]);

  // Wheel and trackpad pinch (ctrlKey wheel). Needs a non-passive listener to
  // stop the browser zooming or scrolling the page.
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      const rate = event.ctrlKey ? 0.01 : 0.0025;
      zoomAt(viewRef.current.s * Math.exp(-event.deltaY * rate), event.clientX, event.clientY);
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, [zoomAt]);

  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLInputElement || event.metaKey || event.ctrlKey) return;
      if (event.key === "+" || event.key === "=") zoomAt(viewRef.current.s * STEP);
      else if (event.key === "-") zoomAt(viewRef.current.s / STEP);
      else if (event.key === "0") setView({ s: 1, x: 0, y: 0 });
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [zoomAt]);

  // Pointer gestures: one pointer pans (when zoomed), two pinch.
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{
    start: View;
    dist: number;
    mid: { x: number; y: number };
    from: { x: number; y: number };
  } | null>(null);
  const moved = useRef(false);
  const lastType = useRef("");
  const lastTap = useRef<{ t: number; x: number; y: number } | null>(null);
  const begin = () => {
    const pts = [...pointers.current.values()];
    const mid =
      pts.length > 1
        ? { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 }
        : { x: pts[0].x, y: pts[0].y };
    gesture.current = {
      start: viewRef.current,
      dist: pts.length > 1 ? Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) : 0,
      mid,
      from: mid,
    };
  };
  const toggleAt = (x: number, y: number) =>
    viewRef.current.s > 1 ? setView({ s: 1, x: 0, y: 0 }) : zoomAt(2.5, x, y);

  const s = view.s;
  return (
    <div
      ref={stage}
      className={cn(
        "relative flex h-full w-full touch-none select-none items-center justify-center overflow-hidden",
        s > 1 ? (dragging ? "cursor-grabbing" : "cursor-grab") : "cursor-zoom-in",
        className,
      )}
      onClickCapture={(event) => {
        // Pointer capture retargets clicks to the stage, so test the image box
        // directly. A click on the image, or a drag or pinch that ends over the
        // backdrop, is not a click to close.
        if (bar.current?.contains(event.target as Node)) return;
        const r = img.current?.getBoundingClientRect();
        const onImage =
          !!r &&
          event.clientX >= r.left &&
          event.clientX <= r.right &&
          event.clientY >= r.top &&
          event.clientY <= r.bottom;
        if (moved.current || onImage) event.stopPropagation();
        moved.current = false;
      }}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        lastType.current = event.pointerType;
        pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
        if (pointers.current.size === 1) moved.current = false;
        (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
        begin();
      }}
      onPointerMove={(event) => {
        if (!pointers.current.has(event.pointerId)) return;
        pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
        const g = gesture.current,
          box = stage.current?.getBoundingClientRect();
        if (!g || !box) return;
        const pts = [...pointers.current.values()];
        if (pts.length > 1) {
          const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
          const mid = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
          const target = Math.min(MAX, Math.max(MIN, g.start.s * (dist / (g.dist || dist))));
          const cx = box.left + box.width / 2,
            cy = box.top + box.height / 2;
          const k = target / g.start.s;
          moved.current = true;
          setView(
            clamp({
              s: target,
              x: g.mid.x - cx - (g.mid.x - cx - g.start.x) * k + (mid.x - g.mid.x),
              y: g.mid.y - cy - (g.mid.y - cy - g.start.y) * k + (mid.y - g.mid.y),
            }),
          );
        } else {
          const dx = event.clientX - g.from.x,
            dy = event.clientY - g.from.y;
          if (Math.abs(dx) + Math.abs(dy) > 4) moved.current = true;
          if (g.start.s > 1) {
            setDragging(true);
            setView(clamp({ s: g.start.s, x: g.start.x + dx, y: g.start.y + dy }));
          }
        }
      }}
      onPointerUp={(event) => {
        const wasPinch = pointers.current.size > 1;
        pointers.current.delete(event.pointerId);
        setDragging(false);
        if (pointers.current.size) return begin();
        gesture.current = null;
        if (wasPinch || moved.current || event.pointerType === "mouse") return;
        // Double-tap on touch (mouse uses dblclick below).
        const now = event.timeStamp,
          prev = lastTap.current;
        if (
          prev &&
          now - prev.t < 300 &&
          Math.hypot(event.clientX - prev.x, event.clientY - prev.y) < 30
        ) {
          lastTap.current = null;
          moved.current = true;
          toggleAt(event.clientX, event.clientY);
        } else lastTap.current = { t: now, x: event.clientX, y: event.clientY };
      }}
      onPointerCancel={(event) => {
        pointers.current.delete(event.pointerId);
        gesture.current = null;
        setDragging(false);
      }}
      onDoubleClick={(event) => {
        // Touch double-taps are handled in onPointerUp; browsers also emit dblclick.
        if (lastType.current !== "touch") toggleAt(event.clientX, event.clientY);
      }}
    >
      <img
        ref={img}
        src={src}
        alt={alt}
        draggable={false}
        onClick={(event) => event.stopPropagation()}
        style={{
          transform: `translate3d(${view.x}px, ${view.y}px, 0) scale(${s})`,
          transition: dragging || pointers.current.size > 1 ? "none" : "transform 160ms ease-out",
        }}
        className="max-h-full max-w-full rounded object-contain will-change-transform"
      />
      <div
        ref={bar}
        className={
          "absolute bottom-3 left-1/2 flex -translate-x-1/2 items-center rounded-md border " +
          "border-white/10 bg-black/70 text-xs text-ink-2 backdrop-blur-sm"
        }
        onClick={(event) => event.stopPropagation()}
        onPointerDown={(event) => event.stopPropagation()}
        onDoubleClick={(event) => event.stopPropagation()}
      >
        <button
          className="icon-btn h-8 w-8"
          aria-label="Zoom out"
          title="Zoom out (−)"
          disabled={s <= MIN}
          onClick={() => zoomAt(s / STEP)}
        >
          <Minus size={13} />
        </button>
        <button
          className="h-8 min-w-[3.25rem] px-1 font-mono text-2xs tabular-nums hover:text-ink"
          aria-label="Reset zoom"
          title="Fit (0)"
          onClick={() => setView({ s: 1, x: 0, y: 0 })}
        >
          {Math.round(s * 100)}%
        </button>
        <button
          className="icon-btn h-8 w-8"
          aria-label="Zoom in"
          title="Zoom in (+)"
          disabled={s >= MAX}
          onClick={() => zoomAt(s * STEP)}
        >
          <Plus size={13} />
        </button>
      </div>
    </div>
  );
}

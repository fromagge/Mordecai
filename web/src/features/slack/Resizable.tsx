import { useCallback, useRef, useState } from "react";

// Drag-to-resize for Slack's panes (sidebar, list column, thread). Widths are rem in the pane's own
// scope (the Slack page is zoomed), remembered per pane; double-click puts the default back.

export function usePaneWidth(
  key: string,
  min: number,
  max: number,
): [number | undefined, (count: number | undefined) => void] {
  const [count, setW] = useState<number | undefined>(() => {
    try {
      const numberValue = Number(localStorage.getItem(`sw.slack.width.${key}`));
      return numberValue >= min && numberValue <= max ? numberValue : undefined;
    } catch {
      return undefined;
    }
  });
  const set = useCallback(
    (count: number | undefined) => {
      setW(count);
      try {
        if (count === undefined) localStorage.removeItem(`sw.slack.width.${key}`);
        else localStorage.setItem(`sw.slack.width.${key}`, String(count));
      } catch {}
    },
    [key],
  );
  return [count, set];
}

/** A handle on a pane's edge: `side` is the edge it sits on ("right" grows the pane rightwards). */
export function ResizeHandle({
  side,
  width,
  min,
  max,
  fallback,
  onWidth,
  label,
}: {
  side: "left" | "right";
  width: number | undefined;
  min: number;
  max: number;
  fallback: () => number;
  onWidth: (count: number | undefined) => void;
  label: string;
}) {
  const drag = useRef<{ x: number; w: number; remPx: number } | null>(null);
  const clamp = (count: number) => Math.round(Math.min(max, Math.max(min, count)) * 4) / 4;
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      tabIndex={0}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={Math.round(width ?? fallback())}
      title="Drag to resize · double-click to reset"
      className={
        "group/rz absolute inset-y-0 z-30 w-2 cursor-col-resize touch-none " +
        (side === "right" ? "-right-1" : "-left-1")
      }
      onDoubleClick={() => onWidth(undefined)}
      onKeyDown={(event) => {
        if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
          event.preventDefault();
          const level = (event.key === "ArrowRight") === (side === "right") ? 1 : -1;
          onWidth(clamp((width ?? fallback()) + level));
        }
      }}
      onPointerDown={(event) => {
        const pane = event.currentTarget.parentElement as HTMLElement;
        // rem in screen pixels here: root font size times the page zoom on this pane.
        const zoom = pane.getBoundingClientRect().width / (pane.offsetWidth || 1);
        const remPx = parseFloat(getComputedStyle(document.documentElement).fontSize) * zoom;
        drag.current = { x: event.clientX, w: pane.getBoundingClientRect().width / remPx, remPx };
        event.currentTarget.setPointerCapture(event.pointerId);
        document.body.style.cursor = "col-resize";
        document.body.style.userSelect = "none";
      }}
      onPointerMove={(event) => {
        const currentItem = drag.current;
        if (!currentItem) return;
        const dx = (event.clientX - currentItem.x) / currentItem.remPx;
        onWidth(clamp(currentItem.w + (side === "right" ? dx : -dx)));
      }}
      onPointerUp={() => {
        drag.current = null;
        document.body.style.cursor = "";
        document.body.style.userSelect = "";
      }}
    >
      <span
        className={
          "absolute inset-y-0 w-0.5 bg-[#1d9bd1] opacity-0 transition-opacity " +
          "group-hover/rz:opacity-100 group-focus-visible/rz:opacity-100 " +
          (side === "right" ? "right-[3px]" : "left-[3px]")
        }
      />
    </div>
  );
}

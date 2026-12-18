import { useCallback, useRef } from "react";

const MOVE_TOLERANCE = 10;

export function useLongPress<T extends HTMLElement = HTMLElement>(ms = 500) {
  const cleanup = useRef<(() => void) | undefined>(undefined);
  return useCallback(
    (el: T | null) => {
      cleanup.current?.();
      cleanup.current = el ? attachLongPress(el, ms) : undefined;
    },
    [ms],
  );
}

export function attachLongPress(root: HTMLElement, ms = 500): () => void {
  let timer = 0;
  let start: { x: number; y: number; id: number; target: Element } | null = null;
  let fired = false;

  const cancel = () => {
    window.clearTimeout(timer);
    timer = 0;
    start = null;
  };
  const swallowClick = () => {
    const stop = (event: Event) => {
      event.preventDefault();
      event.stopPropagation();
    };
    window.addEventListener("click", stop, { capture: true, once: true });
    window.setTimeout(() => window.removeEventListener("click", stop, { capture: true }), 600);
  };

  const down = (event: PointerEvent) => {
    if (event.pointerType !== "touch" || !event.isPrimary) return;
    cancel();
    fired = false;
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;
    start = { x: event.clientX, y: event.clientY, id: event.pointerId, target };
    timer = window.setTimeout(() => {
      if (!start) return;
      fired = true;
      const { x: count, y: countItem, target: targetItem } = start;
      start = null;
      targetItem.dispatchEvent(
        new MouseEvent("contextmenu", {
          bubbles: true,
          cancelable: true,
          clientX: count,
          clientY: countItem,
          view: window,
        }),
      );
      navigator.vibrate?.(8);
      swallowClick();
    }, ms);
  };
  const move = (event: PointerEvent) => {
    if (!start || event.pointerId !== start.id) return;
    if (
      Math.abs(event.clientX - start.x) > MOVE_TOLERANCE ||
      Math.abs(event.clientY - start.y) > MOVE_TOLERANCE
    )
      cancel();
  };
  const native = (event: MouseEvent) => {
    if (!event.isTrusted) return;
    if (fired) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (start) {
      cancel();
      fired = true;
      swallowClick();
    }
  };

  root.addEventListener("pointerdown", down);
  root.addEventListener("pointermove", move);
  root.addEventListener("pointerup", cancel);
  root.addEventListener("pointercancel", cancel);
  root.addEventListener("contextmenu", native, true);
  return () => {
    cancel();
    root.removeEventListener("pointerdown", down);
    root.removeEventListener("pointermove", move);
    root.removeEventListener("pointerup", cancel);
    root.removeEventListener("pointercancel", cancel);
    root.removeEventListener("contextmenu", native, true);
  };
}

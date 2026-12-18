import { useEffect } from "react";
import { flushSync } from "react-dom";
import { beginDrag, lockAxis, swipeBlocked, type Drag, type Surface } from "@/lib/gesture/drag";
import { getBackTarget } from "@/lib/gesture/backTarget";
import { backSurface, drawerSurface } from "@/lib/gesture/surfaces";

type Gesture = {
  x: number;
  y: number;
  mode: "pending" | "claim" | "drag" | "dead";
  drag?: Drag;
  claim?: () => void;
};

// Phone/tablet swipes anywhere on screen. A right swipe drags the nav drawer in under the finger,
// unless the page registered a back target (see backTarget.ts): then it drags that pane away or
// runs its action. With the drawer open, a left swipe on it drags it shut. A left swipe in a chat
// fires "sw:swipe-left" (ChatView opens its context panel).
export function useDrawerSwipe(
  enabled: boolean,
  navOpen: boolean,
  inChat: boolean,
  open: () => void,
  close: () => void,
) {
  useEffect(() => {
    if (!enabled) return;
    let g: Gesture | null = null;
    let busy = false;

    const run = (surface: Surface, sign: 1 | -1, commit: () => void) => {
      busy = true;
      return beginDrag(surface, sign, (complete) => {
        if (complete) flushSync(commit);
        busy = false;
      });
    };

    const lock = (dx: number) => {
      if (!g) return;
      if (navOpen) {
        const surface = dx < 0 ? drawerSurface(false) : null;
        if (!surface) return void (g.mode = "dead");
        g.mode = "drag";
        g.drag = run(surface, -1, close);
      } else if (dx > 0) {
        const back = getBackTarget();
        const pane = back?.pane?.();
        if (back && pane) {
          g.mode = "drag";
          g.drag = run(backSurface(pane, back.under?.() ?? null), 1, back.commit);
        } else if (back) {
          g.mode = "claim";
          g.claim = back.commit;
        } else {
          const surface = drawerSurface(true);
          if (!surface) return void (g.mode = "dead");
          g.mode = "drag";
          g.drag = run(surface, 1, open);
        }
      } else if (inChat) {
        g.mode = "claim";
        g.claim = () => window.dispatchEvent(new CustomEvent("sw:swipe-left"));
      } else g.mode = "dead";
    };

    const start = (event: TouchEvent) => {
      const touch = event.touches[0];
      const inDrawer =
        event.target instanceof Element &&
        !!event.target.closest(".rail-drawer,[data-nav-backdrop]");
      if (g?.drag) g.drag.end();
      g =
        !busy && event.touches.length === 1 && (!navOpen || inDrawer) && !swipeBlocked(event.target)
          ? { x: touch.clientX, y: touch.clientY, mode: "pending" }
          : null;
    };
    const move = (event: TouchEvent) => {
      const touch = event.touches[0];
      if (!g || !touch || g.mode === "dead") return;
      let dx = touch.clientX - g.x;
      const dy = touch.clientY - g.y;
      if (g.mode === "pending") {
        const axis = lockAxis(dx, dy);
        if (!axis) return;
        if (axis === "y") return void (g = null);
        lock(dx);
        if ((g.mode as Gesture["mode"]) === "drag") {
          // Start from the lock point so the surface doesn't jump by the lock distance.
          g.x = touch.clientX;
          dx = 0;
        }
      }
      if (g.mode === "drag") {
        if (event.cancelable) event.preventDefault();
        g.drag?.move(dx, event.timeStamp);
      } else if (g.mode === "claim" && Math.abs(dx) > 60) {
        g.claim?.();
        g.mode = "dead";
      }
    };
    const end = () => {
      g?.drag?.end();
      g = null;
    };
    window.addEventListener("touchstart", start, { passive: true });
    window.addEventListener("touchmove", move, { passive: false });
    window.addEventListener("touchend", end, { passive: true });
    window.addEventListener("touchcancel", end, { passive: true });
    return () => {
      window.removeEventListener("touchstart", start);
      window.removeEventListener("touchmove", move);
      window.removeEventListener("touchend", end);
      window.removeEventListener("touchcancel", end);
    };
  }, [enabled, navOpen, inChat, open, close]);
}

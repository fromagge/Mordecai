// Finger-following drags with a velocity-aware release. Surfaces are styled directly on the DOM
// (no React renders per frame); a release animates the rest of the way with a spring-like curve.

export const SPRING = "cubic-bezier(0.22, 1, 0.36, 1)";
// Duration of tap-driven open/close transitions, matched by the Tailwind classes that use them.
export const TAP_MS = 260;
const AXIS_LOCK_PX = 10;
const VELOCITY_WINDOW_MS = 100;
const FLICK_PX_PER_MS = 0.4;
const COMPLETE_AT = 0.4;

export const reducedMotion = () =>
  !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

// Touches that start in inputs, terminals or horizontally scrolling content keep their own gesture.
export function swipeBlocked(target: EventTarget | null): boolean {
  for (let el = target instanceof Element ? target : null; el; el = el.parentElement) {
    if (el.matches("input,textarea,[contenteditable]:not([contenteditable=false]),.xterm"))
      return true;
    if (el.scrollWidth > el.clientWidth && /auto|scroll/.test(getComputedStyle(el).overflowX))
      return true;
  }
  return false;
}

// Decides horizontal vs vertical once the finger has moved far enough; null means not yet.
export function lockAxis(dx: number, dy: number): "x" | "y" | null {
  if (Math.max(Math.abs(dx), Math.abs(dy)) < AXIS_LOCK_PX) return null;
  return Math.abs(dx) > Math.abs(dy) * 1.2 ? "x" : "y";
}

// A thing that moves between progress 0 (rest) and 1 (completed). `frame` writes inline styles.
export type Surface = {
  els: HTMLElement[];
  size: number;
  frame: (progress: number) => void;
  clear: () => void;
};

export type Drag = {
  move: (delta: number, time: number) => void;
  end: () => void;
};

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

function release(t: number, velocity: number): boolean {
  if (Math.abs(velocity) > FLICK_PX_PER_MS) return velocity > 0;
  return t > COMPLETE_AT;
}

// Animates a surface to progress 0 or 1 using CSS transitions; resolves when it has landed.
export function settle(surface: Surface, target: 0 | 1, from: number, velocity: number) {
  const ms = reducedMotion()
    ? 0
    : clamp((Math.abs(target - from) * surface.size) / Math.max(Math.abs(velocity), 0.6), 160, 340);
  return animate(surface, target, ms);
}

export function animate(surface: Surface, target: number, ms: number): Promise<void> {
  const css = ["transform", "opacity", "filter"].map((p) => `${p} ${ms}ms ${SPRING}`).join(",");
  for (const el of surface.els) {
    void el.offsetWidth;
    el.style.transition = ms ? css : "none";
  }
  surface.frame(target);
  return new Promise((resolve) => window.setTimeout(resolve, ms ? ms + 30 : 0));
}

export function endSurface(surface: Surface) {
  for (const el of surface.els) {
    el.style.transition = "";
    el.style.willChange = "";
  }
  surface.clear();
}

// Starts tracking. `sign` is the finger direction (+1 right/down, -1 left/up) that completes it;
// onDone runs after the settle animation with whether it completed, before inline styles clear.
export function beginDrag(
  surface: Surface,
  sign: 1 | -1,
  onDone: (complete: boolean) => void,
): Drag {
  const samples: { d: number; time: number }[] = [];
  let t = 0,
    raf = 0;
  for (const el of surface.els) {
    el.style.transition = "none";
    el.style.willChange = "transform";
  }
  surface.frame(0);
  return {
    move(delta, time) {
      t = clamp((sign * delta) / surface.size, 0, 1);
      samples.push({ d: delta, time });
      while (samples.length > 2 && time - samples[0].time > VELOCITY_WINDOW_MS) samples.shift();
      if (!raf)
        raf = requestAnimationFrame(() => {
          raf = 0;
          surface.frame(t);
        });
    },
    end() {
      cancelAnimationFrame(raf);
      raf = 0;
      surface.frame(t);
      const first = samples[0],
        last = samples[samples.length - 1];
      const v =
        first && last && last.time > first.time
          ? (sign * (last.d - first.d)) / (last.time - first.time)
          : 0;
      const complete = release(t, v);
      void settle(surface, complete ? 1 : 0, t, v).then(() => {
        onDone(complete);
        endSurface(surface);
      });
    },
  };
}

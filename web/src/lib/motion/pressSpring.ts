/**
 * Premium press feel for every button: it sinks while held, then springs back past 100% on release.
 * Uses the Web Animations API on the `scale` property, so it never clobbers a button's own
 * transitions or transforms. Wide buttons sink less, at most 8px in total.
 */
const SELECTOR = 'button:not(:disabled), [role="button"]:not([aria-disabled="true"])';
const SPRING = [
  { scale: "var(--press-to)" },
  { scale: 1.02, offset: 0.45 },
  { scale: 0.995, offset: 0.75 },
  { scale: 1 },
];

let pressed: { el: HTMLElement; to: number; sink: Animation } | null = null;

function release() {
  if (!pressed) return;
  const { el, to, sink } = pressed;
  pressed = null;
  sink.cancel(); // its forwards fill would otherwise keep the button shrunk after the spring
  el.animate(
    SPRING.map((frame) => (frame.scale === "var(--press-to)" ? { scale: String(to) } : frame)),
    { duration: 380, easing: "ease-out" },
  );
}

export function installPressSpring() {
  if (typeof window === "undefined" || !("animate" in Element.prototype)) return;
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
  document.addEventListener(
    "pointerdown",
    (event) => {
      if (reduce.matches || event.button !== 0) return;
      const el = (event.target as Element | null)?.closest<HTMLElement>(SELECTOR);
      if (!el || el.closest("[data-no-press]")) return;
      const width = el.getBoundingClientRect().width || 1;
      const to = Math.max(0.95, 1 - 8 / width);
      const sink = el.animate([{ scale: "1" }, { scale: String(to) }], {
        duration: 90,
        easing: "ease-out",
        fill: "forwards",
      });
      pressed = { el, to, sink };
    },
    { passive: true, capture: true },
  );
  for (const type of ["pointerup", "pointercancel", "dragstart"])
    document.addEventListener(type, release, { passive: true, capture: true });
}

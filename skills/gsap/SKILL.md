---
name: gsap
description: Use GSAP (gsap.com) for rich, interactive web animation — timelines, staggers, morphs between layouts (Flip), text reveals (SplitText), physics-y easing, scroll-driven motion. Use when an animation needs sequencing, choreography across elements, interruption/reversal, or a layout morph that CSS keyframes can't do cleanly. Not for simple hover/fade transitions, which stay in CSS.
---

# GSAP

GSAP 3.x (npm `gsap`, React hook `@gsap/react`). Free "standard no-charge" license since 3.13: every
plugin (SplitText, Flip, MorphSVG, DrawSVG, ScrollTrigger, CustomEase, Physics2D, InertiaPlugin) ships
inside the `gsap` package. No Club/membership token, no private registry.

## When to reach for it (vs CSS)

- **CSS is enough:** single-property transitions, hover states, looping shimmer/pulse, enter fades.
- **Use GSAP:** multi-step sequences that hand off from one state to the next (a timeline), staggered
  choreography with per-item values, morphing an element into another layout (Flip), splitting text
  into words/chars, animations that must be killed, reversed or scrubbed mid-way, scroll-linked motion.

## React setup

```bash
npm i gsap @gsap/react
```

```tsx
import gsap from "gsap";
import { useGSAP } from "@gsap/react";
import { SplitText } from "gsap/SplitText";
import { Flip } from "gsap/Flip";
gsap.registerPlugin(useGSAP, SplitText, Flip);

function Thing({ done }: { done: boolean }) {
  const root = useRef<HTMLDivElement>(null);
  useGSAP(
    () => {
      if (!done) return;
      const tl = gsap.timeline();
      tl.to(".bar", { scaleY: 0, opacity: 0, stagger: { each: 0.01, from: "center" } })
        .from(".word", { y: 8, opacity: 0, filter: "blur(4px)", stagger: 0.04 }, "<0.15");
    },
    { scope: root, dependencies: [done] }, // selectors scoped to root; auto-reverted on unmount
  );
  return <div ref={root}>…</div>;
}
```

Rules:
- Always `useGSAP` with `scope`, never raw `useEffect`: it reverts tweens on unmount / StrictMode
  double-run. Event-handler animations go through `contextSafe` from `useGSAP`.
- Animate transforms and opacity (`x`, `y`, `scale`, `rotation`, `opacity`), not layout properties.
- Respect reduced motion: `gsap.matchMedia().add("(prefers-reduced-motion: no-preference)", () => …)`
  or bail out early and set end states.
- Don't fight React: GSAP owns inline styles of the nodes it animates; don't also set `style` on
  those props from React. Let React own structure, GSAP own motion.
- Keep bundles honest: import only the plugins you use; lazy-load (`import("gsap")`) for one feature
  that isn't on the first screen. Core is ~25 KB gzip, each plugin a few KB.

## Recipes

- **Timeline handoff** with labels: `tl.addLabel("melt").to(...,"melt").to(...,"melt+=0.2")`.
  `"<"` = with previous start, `">"` = after previous end, `"<0.1"` = 0.1s after previous start.
- **Stagger**: `stagger: { each: 0.03, from: "center" | "end" | "random", ease: "power2.in" }`;
  function values give per-item numbers: `y: (i, el) => el.dataset.h * -1`.
- **SplitText**: `SplitText.create(el, { type: "words", mask: "words", autoSplit: true,
  onSplit: (s) => gsap.from(s.words, { yPercent: 100, stagger: 0.04 }) })`; returns from onSplit
  so it re-runs on resize/font load. `aria` handled by default (keeps the text readable).
- **Flip (layout morph)**: `const state = Flip.getState(els); /* change DOM/classes */
  Flip.from(state, { duration: 0.5, ease: "power2.inOut", absolute: true, nested: true })`.
  Use `data-flip-id` to match an element that unmounts with its replacement.
- **Springy feel without physics**: `ease: "back.out(1.6)"`, `"elastic.out(1, 0.5)"`,
  or `CustomEase.create("snap", "M0,0 C0.2,0 0.1,1 1,1")`.
- **Interrupt safely**: keep the timeline in a ref; `tl.kill()` or `tl.reverse()` on cancel;
  `overwrite: "auto"` on tweens that can restart.
- **quickTo** for 60fps values driven by input (mic level, pointer): `const setH = gsap.quickTo(el,
  "scaleY", { duration: 0.12, ease: "power3" }); setH(level)` — no React re-render per frame.

## Verify

Screenshot/record in the real app (Playwright `recordVideo`, then encode VP9 WebM for sharing; H.264
MP4 doesn't play in Firefox on Linux without codecs). Check reduced motion with
`page.emulateMedia({ reducedMotion: "reduce" })`. Check no leaked tweens after unmount
(`gsap.globalTimeline.getChildren().length`).

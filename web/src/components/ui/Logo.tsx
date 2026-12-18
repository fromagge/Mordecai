import { useId, useRef } from "react";
import gsap from "gsap";
import { useGSAP } from "@gsap/react";

gsap.registerPlugin(useGSAP);

const INK = "#07080c";
const CREST_BASE = "11 11.5";
const NECK = "14 30";

type Motion = "intro" | "loop" | "hover";

// The mark: a blue jay's head in profile. Crest, head and eye are separate parts so they can move.
export function Logo({
  size = 22,
  glow,
  motion,
  className,
}: {
  size?: number;
  glow?: boolean;
  /** intro: arrive once. loop: arrive, then blink and raise the crest now and then. hover: on hover. */
  motion?: Motion;
  className?: string;
}) {
  const id = useId();
  const root = useRef<SVGSVGElement>(null);

  const { contextSafe } = useGSAP(
    () => {
      if (!motion || motion === "hover") return;
      const mm = gsap.matchMedia();
      mm.add("(prefers-reduced-motion: no-preference)", () => {
        const tl = gsap.timeline({ defaults: { ease: "power3.out" } });
        tl.from(".jy-tile", {
          scale: 0.6,
          opacity: 0,
          duration: 0.6,
          ease: "back.out(1.7)",
          transformOrigin: "50% 50%",
        })
          .from(
            ".jy-head",
            { y: 16, rotation: 14, svgOrigin: NECK, duration: 0.8, ease: "back.out(1.3)" },
            "-=0.35",
          )
          .from(".jy-crest", { rotation: -40, svgOrigin: CREST_BASE, duration: 0.3 }, "-=0.35")
          .to(".jy-crest", { rotation: 0, duration: 0.7, ease: "elastic.out(1.1, 0.4)" }, ">")
          .add(blink(), "-=0.4");
        if (motion === "loop") {
          tl.add(() => {
            gsap
              .timeline({ repeat: -1, repeatDelay: 2.4, delay: 1.6 })
              .add(blink())
              .add(perk(), "+=1.4")
              .add(blink(), "-=0.5");
          }, ">");
        }
      });
      return () => mm.revert();
    },
    { scope: root, dependencies: [motion] },
  );

  function blink() {
    return gsap
      .timeline()
      .to(".jy-lid", { attr: { height: 3.6 }, duration: 0.07, ease: "power2.in" })
      .to(".jy-lid", { attr: { height: 0 }, duration: 0.13, ease: "power2.out" });
  }

  // The crest flares while the head cocks, then both settle.
  function perk() {
    return gsap
      .timeline()
      .to(".jy-crest", { rotation: 10, svgOrigin: CREST_BASE, duration: 0.16, ease: "power2.out" })
      .to(".jy-head", { rotation: -4, svgOrigin: NECK, duration: 0.24, ease: "power2.out" }, 0)
      .to(".jy-crest", { rotation: 0, duration: 0.8, ease: "elastic.out(1.2, 0.35)" }, ">")
      .to(".jy-head", { rotation: 0, duration: 0.7, ease: "back.out(2)" }, "<");
  }

  const onHover = contextSafe(() => {
    if (motion !== "hover") return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    if (gsap.isTweening(".jy-crest")) return;
    gsap.timeline().add(perk()).add(blink(), 0.15);
  });

  const u = (name: string) => `url(#${id}${name})`;
  return (
    <svg
      ref={root}
      width={size}
      height={size}
      viewBox="0 0 32 32"
      className={className}
      aria-hidden="true"
      onPointerEnter={onHover}
      style={glow ? { filter: "drop-shadow(0 0 0.7rem rgba(75,141,240,0.45))" } : undefined}
    >
      <defs>
        <linearGradient id={`${id}cap`} x1="0.2" y1="0" x2="0.4" y2="1">
          <stop offset="0" stopColor="#8cc8ff" />
          <stop offset="0.35" stopColor="#4b8df0" />
          <stop offset="0.8" stopColor="#2f5bd0" />
          <stop offset="1" stopColor="#2a45a8" />
        </linearGradient>
        <linearGradient id={`${id}crest`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#a9d8ff" />
          <stop offset="0.5" stopColor="#5a9cf5" />
          <stop offset="1" stopColor="#3466d6" />
        </linearGradient>
        <radialGradient id={`${id}face`} cx="0.62" cy="0.3" r="0.8">
          <stop offset="0" stopColor="#fff" />
          <stop offset="0.6" stopColor="#e8eef8" />
          <stop offset="1" stopColor="#b9c6dc" />
        </radialGradient>
        <linearGradient id={`${id}bill`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#3a3f4d" />
          <stop offset="0.5" stopColor="#16181f" />
          <stop offset="1" stopColor="#0b0c10" />
        </linearGradient>
        <radialGradient id={`${id}eye`} cx="0.35" cy="0.3" r="0.7">
          <stop offset="0" stopColor="#3b3328" />
          <stop offset="1" stopColor="#050505" />
        </radialGradient>
        <clipPath id={`${id}c`}>
          <rect width="32" height="32" rx="9" />
        </clipPath>
        <clipPath id={`${id}e`}>
          <circle cx="18.2" cy="11.9" r="1.65" />
        </clipPath>
      </defs>
      <g className="jy-tile">
        <rect width="32" height="32" rx="9" fill="#bcd8ff" />
        <g clipPath={u("c")}>
          <g transform="translate(1.6 2.2) scale(0.94)">
            <g className="jy-head">
              <g className="jy-crest">
                <path
                  fill={u("crest")}
                  d="M7.6 12.8C5.8 9.6 3.6 5.8 1.2 1.8 3.4 3 5.2 4 6.6 4.8 6.2 3.4 5.6 1.8 4.8 0 7.8 2.2 10.4 4.2 12.4 5.6 13.6 6.3 14.6 7 15.4 7.8L11.6 11.4Z"
                />
                <path
                  fill="none"
                  stroke="#2448a8"
                  strokeOpacity="0.55"
                  strokeWidth="0.45"
                  strokeLinecap="round"
                  d="M3.6 3.6C5.4 5.8 6.8 8 7.8 10.4M6.8 2.6C8.8 4.6 10.2 6.6 11 8.8M9.4 4.4C11 5.8 12.2 7.2 12.8 8.6"
                />
              </g>
              <path
                fill={u("face")}
                d="M-1 34C1 27 3.6 21.4 6.6 17.2 7.6 12.6 10 8.6 14.4 7.6 18.6 7 21.6 8.6 23 11.2L23.2 15.4C25 19.4 26.4 26 27 34Z"
              />
              <path
                fill={u("cap")}
                d="M-1 34C1 27 3.6 21.4 6.6 17.2 7.6 12.6 10 8.6 14.4 7.6 18.6 7 21.6 8.6 23 11.2L22.9 12.1C20.4 11.4 18 11.3 15.8 12 13.6 12.8 12 14.6 11.2 17.2 10.4 21 10 27 10.4 34Z"
              />
              <path
                fill="none"
                stroke="#bfe0ff"
                strokeOpacity="0.5"
                strokeWidth="0.4"
                strokeLinecap="round"
                d="M12 9.6C14 8.8 16.4 8.6 18.6 9.2M10.4 11.6C11.8 10.6 13.4 10 15 9.8"
              />
              <path
                fill="none"
                stroke="#1d3a94"
                strokeOpacity="0.6"
                strokeWidth="0.5"
                strokeLinecap="round"
                d="M5 22.4C6.4 21.6 8 21.2 9.6 21.4M3.6 26C5.2 25.2 7 24.8 9 25M2.4 30C4.2 29.2 6.2 28.8 8.6 29"
              />
              <path
                fill="#c3cddf"
                d="M10.4 34C10 28 10.6 23.6 12 21.4 15.6 24.8 20.6 24.6 24.6 21.8 25.6 25.6 26.4 29.6 27 34Z"
              />
              <path
                fill="none"
                stroke="#9aa8c2"
                strokeOpacity="0.6"
                strokeWidth="0.4"
                strokeLinecap="round"
                d="M13 27C15.4 28 18.6 28.2 21.6 27.4M12.6 30.6C15.4 31.6 19 31.8 22.6 31"
              />
              {/* Necklace: runs down behind the cheek and wraps across the throat. */}
              <path
                fill={INK}
                d="M15.2 12.2C12.6 13.2 11.2 15.6 11.4 18.2 11.6 19.8 12.6 20.9 14.2 21.6 16.8 23 20.6 22.8 24.2 21L24.8 22.8C20.8 24.8 16.6 25 13.4 23.2 10.6 21.6 9.6 18.8 10 16.2 10.4 13.8 12 12.2 14.2 11.6Z"
              />
              <path
                fill="#9fb0cc"
                fillOpacity="0.3"
                d="M12.2 15.6C12.8 18.4 14.6 20.2 17.6 20.8 15.6 21.4 13.6 20.8 12.6 19.4 12 18.2 11.9 16.8 12.2 15.6Z"
              />
              <path
                fill="none"
                stroke={INK}
                strokeWidth="0.7"
                strokeLinecap="round"
                d="M19.6 12.4C20.8 12.4 21.8 12.5 22.8 12.8"
              />
              <path
                fill={u("bill")}
                d="M22.4 10.9C25.4 11.2 28 12.2 30 13.8 28 14.4 25.4 14.9 22.8 15.6 22.4 14 22.2 12.4 22.4 10.9Z"
              />
              <path
                fill="none"
                stroke="#000"
                strokeWidth="0.35"
                strokeLinecap="round"
                d="M23 13.8C25.2 13.9 27.4 13.9 29.2 13.8"
              />
              <path
                fill="none"
                stroke="#6b7284"
                strokeOpacity="0.7"
                strokeWidth="0.3"
                strokeLinecap="round"
                d="M23.2 11.5C25.2 11.8 27 12.4 28.6 13.2"
              />
              <circle cx="18.2" cy="11.9" r="1.6" fill="#0b0d14" />
              <circle cx="18.2" cy="11.9" r="1.25" fill={u("eye")} />
              <circle cx="18.65" cy="11.4" r="0.42" fill="#fff" />
              <circle cx="17.8" cy="12.4" r="0.18" fill="#fff" fillOpacity="0.5" />
              {/* Eyelid: blue feathered lid that drops over the eye on a blink. */}
              <g clipPath={u("e")}>
                <rect className="jy-lid" x="16.4" y="10.2" width="3.6" height="0" fill="#3f7fe6" />
              </g>
            </g>
          </g>
        </g>
        <rect
          x="0.5"
          y="0.5"
          width="31"
          height="31"
          rx="8.5"
          fill="none"
          stroke="#4b8df0"
          strokeOpacity="0.5"
        />
      </g>
    </svg>
  );
}

export function Wordmark({ size = 22 }: { size?: number }) {
  return (
    <span className="flex items-center gap-2.5">
      <Logo size={size} motion="hover" />
      <span className="font-hoves text-lg font-semibold tracking-tight text-ink">Mordecai</span>
    </span>
  );
}

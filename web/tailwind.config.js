import typography from "@tailwindcss/typography";

// Design tokens. Everything is rem-based: the root font-size is 120% (index.css),
// so the whole UI scales together (what the user saw at 120% browser zoom).
// Sizes below are written as "px at 100%" / 16 for readability.
const rem = (px) => `${px / 16}rem`;

/** @type {import('tailwindcss').Config} */
export default {
  darkMode: ["class"],
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      fontFamily: {
        // UI text: TT Hoves Pro (the codegen face), falling back to the platform UI font.
        sans: ['"TT Hoves Pro"', '"SF Pro Text"', "-apple-system", "BlinkMacSystemFont", '"Segoe UI"', "system-ui", "Roboto", "sans-serif"],
        hoves: ['"TT Hoves Pro"', "sans-serif"],
        // Chat transcript, code, keys, paths (Copilot-CLI look).
        mono: ['"JetBrains Mono"', '"DM Mono"', "ui-monospace", '"SF Mono"', "Menlo", "Monaco", "Consolas", "monospace"],
      },
      // One type scale. 3xs/2xs are meta text (counts, timestamps), xs secondary, sm body, base/md titles.
      fontSize: {
        "3xs": [rem(10), rem(14)],
        "2xs": [rem(11), rem(15)],
        xs: [rem(12), rem(17)],
        sm: [rem(13), rem(19)],
        base: [rem(14), rem(21)],
        md: [rem(15), rem(22)],
        lg: [rem(17), rem(24)],
        xl: [rem(20), rem(28)],
        "2xl": [rem(26), rem(32)],
      },
      colors: {
        // Surfaces, darkest first: canvas (editor/page) < panel (rail, strips, side panels) < raised (cards, inputs) < overlay (menus, dialogs).
        canvas: "#0b0b0d",
        panel: "#111114",
        raised: "#17171b",
        overlay: "#1d1d22",
        line: "rgba(255,255,255,0.07)",
        "line-strong": "rgba(255,255,255,0.12)",
        // Text levels: ink (primary) > ink-2 (secondary) > ink-3 (muted/meta) > ink-4 (faint/disabled).
        ink: { DEFAULT: "#ececef", 2: "#b4b4bc", 3: "#7c7c86", 4: "#55555e" },
        accent: { DEFAULT: "#a277ff", soft: "rgba(162,119,255,0.14)", hover: "#b08dff" },
        // Status tones (pills, dots): ok / warn / err / info.
        ok: "#34d399",
        warn: "#fbbf24",
        err: "#f87171",
        // Weekly usage limit: sterner than amber, still not an error red.
        dire: "#f97316",
        info: "#38bdf8",
      },
      spacing: {
        // Row heights used across lists/rails/tabs.
        row: rem(28),
        "row-lg": rem(32),
        touch: "2.75rem",
      },
      borderRadius: {
        sm: rem(4),
        DEFAULT: rem(6),
        md: rem(6),
        lg: rem(8),
        xl: rem(12),
        "2xl": rem(16),
      },
      boxShadow: {
        pop: "0 0 0 1px rgba(255,255,255,0.08), 0 12px 32px -8px rgba(0,0,0,0.7), 0 4px 12px -4px rgba(0,0,0,0.5)",
        card: "0 1px 0 0 rgba(255,255,255,0.03) inset",
        sheet: "0 -12px 40px -8px rgba(0,0,0,0.7)",
      },
      transitionDuration: { DEFAULT: "120ms" },
      keyframes: {
        "fade-in": { from: { opacity: "0" }, to: { opacity: "1" } },
        "pop-in": { from: { opacity: "0", transform: "scale(0.97) translateY(-2px)" }, to: { opacity: "1", transform: "none" } },
        "slide-up": { from: { opacity: "0", transform: "translateY(6px)" }, to: { opacity: "1", transform: "none" } },
        "sheet-up": { from: { transform: "translateY(100%)" }, to: { transform: "none" } },
        "drawer-in": { from: { transform: "translateX(-100%)" }, to: { transform: "none" } },
        shimmer: { from: { backgroundPosition: "-200% 0" }, to: { backgroundPosition: "200% 0" } },
      },
      animation: {
        "fade-in": "fade-in 120ms ease-out",
        "pop-in": "pop-in 120ms cubic-bezier(.2,.8,.2,1)",
        "slide-up": "slide-up 150ms cubic-bezier(.2,.8,.2,1)",
        "sheet-up": "sheet-up 200ms cubic-bezier(.2,.8,.2,1)",
        "drawer-in": "drawer-in 180ms cubic-bezier(.2,.8,.2,1)",
        shimmer: "shimmer 1.6s linear infinite",
      },
    },
  },
  plugins: [typography],
};

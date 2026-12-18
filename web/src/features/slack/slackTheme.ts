// Slack's theme, rebuilt from the user's preferences (users.prefs.get -> ia_theme).
// Slack derives an 11-step palette (shades 0..100) from each theme color in OKLCH:
// the lightness of each shade is fixed, hue and chroma come from the color. The
// sidebar, highlight and badge colors are then fixed roles of those palettes,
// mirrored for dark mode. Measured from Slack's web client stylesheets.

export type SlackMode = "light" | "dark";
export interface SlackThemePrefs {
  ia_theme?: {
    primary?: ThemeColor;
    highlight1?: ThemeColor;
    highlight2?: ThemeColor;
    important?: ThemeColor;
    useCustomHex?: boolean;
    sidebarInverted?: boolean;
  };
  custom?: Record<string, string>; // legacy sidebar_theme_custom_values
}
type ThemeColor = { palette?: string; custom?: string };

const SHADES = [0, 5, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100] as const;
const LIGHTNESS = [0.975, 0.925, 0.875, 0.815, 0.738, 0.635, 0.53, 0.47, 0.385, 0.31, 0.24, 0.17];
const CHROMA = [1, 1, 1, 1, 1, 1, 1, 1, 1.03, 1.05, 1.09, 1];

// Base colors of Slack's named palettes (used when a theme isn't a custom hex).
const NAMED: Record<string, string> = {
  aubergine: "#611f69",
  grass: "#2bac76",
  jade: "#00a78e",
  ocean: "#1264a3",
  sky: "#36c5f0",
  lavender: "#8b75d7",
  plum: "#7c3085",
  rose: "#e01e5a",
  cherry: "#d72b3f",
  tangerine: "#f2952f",
  banana: "#ecb22e",
  graphite: "#5e5d60",
  slate: "#616a77",
  sand: "#a1886f",
};

type RGB = [number, number, number];
const toLin = (count: number) => {
  count /= 255;
  return count <= 0.04045 ? count / 12.92 : ((count + 0.055) / 1.055) ** 2.4;
};
const fromLin = (count: number) =>
  255 * (count <= 0.0031308 ? 12.92 * count : 1.055 * count ** (1 / 2.4) - 0.055);

function hexToRgb(hex: string): RGB | undefined {
  const matchItem = hex
    .trim()
    .replace(/^#/, "")
    .match(/^([0-9a-f]{6})$/i);
  if (!matchItem) return undefined;
  const parseIntItem = parseInt(matchItem[1], 16);
  return [(parseIntItem >> 16) & 255, (parseIntItem >> 8) & 255, parseIntItem & 255];
}

function toOklch([count, countItem, currentCount]: RGB): [number, number, number] {
  const [lr, lg, lb] = [toLin(count), toLin(countItem), toLin(currentCount)];
  const cbrtItem = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const currentCbrt = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const otherCbrt = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  const otherCount = 0.2104542553 * cbrtItem + 0.793617785 * currentCbrt - 0.0040720468 * otherCbrt;
  const count2 = 1.9779984951 * cbrtItem - 2.428592205 * currentCbrt + 0.4505937099 * otherCbrt;
  const count3 = 0.0259040371 * cbrtItem + 0.7827717662 * currentCbrt - 0.808675766 * otherCbrt;
  return [otherCount, Math.hypot(count2, count3), Math.atan2(count3, count2)];
}

function fromOklch(count: number, countItem: number, currentCount: number): RGB | undefined {
  const otherCount = countItem * Math.cos(currentCount),
    count2 = countItem * Math.sin(currentCount);
  const count3 = (count + 0.3963377774 * otherCount + 0.2158037573 * count2) ** 3;
  const count4 = (count - 0.1055613458 * otherCount - 0.0638541728 * count2) ** 3;
  const count5 = (count - 0.0894841775 * otherCount - 1.291485548 * count2) ** 3;
  const rgb = [
    4.0767416621 * count3 - 3.3077115913 * count4 + 0.2309699292 * count5,
    -1.2684380046 * count3 + 2.6097574011 * count4 - 0.3413193965 * count5,
    -0.0041960863 * count3 - 0.7034186147 * count4 + 1.707614701 * count5,
  ].map(fromLin);
  return rgb.every((count) => count >= -0.5 && count <= 255.5)
    ? (rgb.map((count) => Math.round(Math.min(255, Math.max(0, count)))) as RGB)
    : undefined;
}

/** A Slack palette for a base color: shade (0 lightest ... 100 darkest) -> rgb. */
export function palette(hex: string): Record<number, RGB> {
  const base = hexToRgb(hex) ?? [97, 31, 105];
  const [, count, countItem] = toOklch(base);
  const out: Record<number, RGB> = {};
  SHADES.forEach((level, i) => {
    // Keep the shade's lightness; give up chroma until it fits in sRGB.
    let currentCount = count * CHROMA[i],
      rgb: RGB | undefined;
    for (
      let count = 0;
      count < 40 && !(rgb = fromOklch(LIGHTNESS[i], currentCount, countItem));
      count++
    )
      currentCount *= 0.92;
    out[level] = rgb ?? fromOklch(LIGHTNESS[i], 0, countItem)!;
  });
  return out;
}

const rgb = (pair: RGB, count = 1) =>
  count === 1 ? `rgb(${pair.join(",")})` : `rgba(${pair.join(",")},${count})`;
const over = (top: RGB, alpha: number, under: RGB): RGB =>
  top.map((count, i) => Math.round(count * alpha + under[i] * (1 - alpha))) as RGB;
const colorOf = (themeColor: ThemeColor | undefined, custom: boolean, fallback: string) =>
  (custom && themeColor?.custom) ||
  (themeColor?.palette && NAMED[themeColor.palette]) ||
  themeColor?.custom ||
  fallback;

/** CSS variables for the Slack page in this theme and mode. */
export function slackThemeVars(
  prefs: SlackThemePrefs | undefined,
  mode: SlackMode,
): Record<string, string> {
  const legacy = prefs?.custom;
  if (!prefs?.ia_theme && legacy?.column_bg) {
    return {
      "--sk-side": legacy.column_bg,
      "--sk-side-text": legacy.text_color ?? "#ffffff",
      "--sk-side-hover": legacy.hover_item ?? "rgba(255,255,255,0.1)",
      "--sk-side-active": legacy.active_item ?? "#1164a3",
      "--sk-side-active-text": legacy.active_item_text ?? "#ffffff",
      "--sk-badge": legacy.badge ?? "#cd2553",
      "--sk-badge-text": "#ffffff",
      "--sk-side-strong": legacy.text_color ?? "#ffffff",
    };
  }
  const data = prefs?.ia_theme ?? {};
  const custom = !!data.useCustomHex;
  const primaryHex = colorOf(data.primary, custom, NAMED.aubergine);
  const hl1Hex = colorOf(data.highlight1, custom, "#1164a3");
  const impHex = colorOf(data.important, custom, "#cd2553");
  const paletteItem = palette(primaryHex),
    h1 = palette(hl1Hex),
    imp = palette(impHex);
  if (mode === "dark") {
    const frame = paletteItem[80];
    return {
      "--sk-frame": rgb(frame),
      "--sk-side": rgb(over([16, 18, 20], 0.6, frame)),
      "--sk-side-text": rgb(paletteItem[5], 0.8),
      "--sk-side-hover": rgb(paletteItem[0], 0.08),
      "--sk-side-active": hl1Hex,
      "--sk-side-active-text": rgb(h1[100]),
      "--sk-badge": impHex,
      "--sk-badge-text": rgb(imp[100]),
      "--sk-side-strong": "#f8f8f8",
    };
  }
  const frame = paletteItem[0];
  return {
    "--sk-frame": rgb(frame),
    "--sk-side": rgb(over([255, 255, 255], 0.9, frame)),
    "--sk-side-text": rgb(paletteItem[100], 0.8),
    "--sk-side-hover": rgb(paletteItem[100], 0.08),
    "--sk-side-active": hl1Hex,
    "--sk-side-active-text": rgb(h1[100]),
    "--sk-badge": impHex,
    "--sk-badge-text": rgb(imp[100]),
    "--sk-side-strong": rgb(paletteItem[100]),
  };
}

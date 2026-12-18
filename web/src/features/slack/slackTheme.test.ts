import { describe, expect, it } from "vitest";
import { palette, slackThemeVars } from "./slackTheme";

const near = (items: number[], itemsItem: number[], tol = 14) =>
  items.every((item, i) => Math.abs(item - itemsItem[i]) <= tol);

describe("Slack palettes", () => {
  it("match the shades Slack's web client generated for this account's theme", () => {
    const paletteItem = palette("#BEB0FF"),
      currentPalette = palette("#71D18F"),
      imp = palette("#CDC8E8");
    for (const [shade, want] of [
      [0, [250, 244, 255]],
      [5, [233, 225, 255]],
      [20, [197, 184, 255]],
      [50, [109, 96, 169]],
      [80, [48, 34, 104]],
      [100, [15, 0, 62]],
    ] as const)
      expect(
        near(paletteItem[shade], [...want]),
        `primary ${shade}: ${paletteItem[shade]} vs ${want}`,
      ).toBe(true);
    expect(near(currentPalette[100], [0, 18, 5])).toBe(true);
    expect(near(currentPalette[20], [116, 213, 146])).toBe(true);
    expect(near(imp[100], [13, 11, 34])).toBe(true);
  });
  it("assigns Slack's sidebar roles in dark and light mode", () => {
    const theme = {
      ia_theme: {
        primary: { custom: "#BEB0FF" },
        highlight1: { custom: "#71D18F" },
        important: { custom: "#CDC8E8" },
        useCustomHex: true,
      },
    };
    const dark = slackThemeVars(theme, "dark");
    expect(dark["--sk-side-active"]).toBe("#71D18F");
    const nums = (text: string) => text.match(/\d+/g)!.slice(0, 3).map(Number);
    expect(near(nums(dark["--sk-frame"]), [48, 34, 104], 8)).toBe(true); // Slack drew #302268
    expect(near(nums(dark["--sk-side"]), [29, 25, 54], 8)).toBe(true); // and #1d1936
    const light = slackThemeVars(theme, "light");
    expect(near(nums(light["--sk-side-text"]), [15, 0, 62])).toBe(true);
  });
});

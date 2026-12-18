import { describe, expect, it } from "vitest";
import { placeMenu, placeSubmenu } from "./menuPos";

const vp = { w: 1000, h: 800 };
const size = { w: 220, h: 300 };

describe("placeMenu", () => {
  it("opens at the pointer when it fits", () => {
    expect(placeMenu(100, 120, size, vp)).toEqual({ left: 100, top: 120 });
  });
  it("flips left near the right edge and up near the bottom", () => {
    expect(placeMenu(900, 700, size, vp)).toEqual({ left: 680, top: 400 });
  });
  it("clamps into the viewport margin when it cannot flip", () => {
    expect(placeMenu(100, 200, { w: 220, h: 790 }, vp)).toEqual({ left: 100, top: 6 });
    expect(placeMenu(150, 10, { w: 1200, h: 100 }, vp).left).toBe(6);
    const placeMenuItem = placeMenu(995, 795, size, vp);
    expect(placeMenuItem.left + size.w).toBeLessThanOrEqual(vp.w);
    expect(placeMenuItem.top + size.h).toBeLessThanOrEqual(vp.h);
  });
});

describe("placeSubmenu", () => {
  const item = { left: 300, right: 520, top: 200, bottom: 226 };
  it("opens to the right of the parent item", () => {
    expect(placeSubmenu(item, size, vp)).toEqual({ left: 518, top: 196 });
  });
  it("opens to the left when the right side overflows", () => {
    expect(placeSubmenu({ ...item, left: 700, right: 920 }, size, vp)).toEqual({
      left: 482,
      top: 196,
    });
  });
  it("shifts up to stay inside the viewport", () => {
    expect(placeSubmenu({ ...item, top: 700, bottom: 726 }, size, vp).top).toBe(494);
  });
});

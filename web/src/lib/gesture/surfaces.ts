// `size` is in screen pixels (what the finger travels); transforms use the element's own units,
// which differ inside CSS-zoomed areas such as the Slack page.
import type { Surface } from "./drag";

// Nav drawer. `opening` drags it in from the left (progress 1 = open); otherwise drags it out.
export function drawerSurface(opening: boolean): Surface | null {
  const drawer = document.querySelector<HTMLElement>(".rail-drawer");
  const backdrop = document.querySelector<HTMLElement>("[data-nav-backdrop]");
  if (!drawer || !backdrop) return null;
  const width = drawer.offsetWidth;
  return {
    els: [drawer, backdrop],
    size: drawer.getBoundingClientRect().width,
    frame(t) {
      const open = opening ? t : 1 - t;
      drawer.style.visibility = "visible";
      drawer.style.transform = `translateX(${(open - 1) * width}px)`;
      backdrop.style.opacity = String(open);
    },
    clear() {
      for (const el of [drawer, backdrop]) {
        el.style.transform = el.style.opacity = el.style.visibility = "";
      }
    },
  };
}

// A pane leaving to the right (progress 1 = gone) with the pane beneath sliding in from -25%.
export function backSurface(pane: HTMLElement, under: HTMLElement | null): Surface {
  const els = under ? [pane, under] : [pane];
  const width = pane.offsetWidth;
  return {
    els,
    size: pane.getBoundingClientRect().width,
    frame(t) {
      pane.style.transform = `translateX(${t * width}px)`;
      pane.style.boxShadow = t < 1 ? "-10px 0 28px rgba(0,0,0,0.3)" : "none";
      if (under) {
        under.style.visibility = "visible";
        under.style.transform = `translateX(${-0.25 * width * (1 - t)}px)`;
        under.style.filter = `brightness(${0.85 + 0.15 * t})`;
      }
    },
    clear() {
      pane.style.transform = pane.style.boxShadow = "";
      if (under) under.style.transform = under.style.filter = under.style.visibility = "";
    },
  };
}

// Bottom sheet with its backdrop; progress 1 = fully below the screen.
export function sheetSurface(sheet: HTMLElement, backdrop: HTMLElement | null): Surface {
  const height = sheet.offsetHeight;
  const els = backdrop ? [sheet, backdrop] : [sheet];
  return {
    els,
    size: sheet.getBoundingClientRect().height,
    frame(t) {
      sheet.style.transform = `translateY(${t * height}px)`;
      if (backdrop) backdrop.style.opacity = String(1 - t);
    },
    clear() {
      sheet.style.transform = "";
      if (backdrop) backdrop.style.opacity = "";
    },
  };
}

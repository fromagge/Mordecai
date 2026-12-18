import { useSyncExternalStore } from "react";

export function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (cb) => {
      const matchMediaItem = window.matchMedia(query);
      matchMediaItem.addEventListener("change", cb);
      return () => matchMediaItem.removeEventListener("change", cb);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}
export const MOBILE_QUERY = "(max-width: 768px)";
export const useIsMobile = () => useMedia(MOBILE_QUERY);
export const useIsTouch = () => useMedia("(pointer: coarse)");

export function uiScale(): number {
  if (typeof window === "undefined") return 1;
  const fs = parseFloat(getComputedStyle(document.documentElement).fontSize);
  return Number.isFinite(fs) && fs > 0 ? fs / 16 : 1;
}

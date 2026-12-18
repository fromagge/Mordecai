import { useSyncExternalStore } from "react";

// The mobile top bar exposes an empty slot at its right edge; a chat portals its
// context-panel toggle and ⋯ menu into it so phone and tablet get one header row.
let slot: HTMLElement | null = null;
const listeners = new Set<() => void>();
export function setMobileBarSlot(el: HTMLElement | null) {
  if (slot === el) return;
  slot = el;
  listeners.forEach((fn) => fn());
}
export function useMobileBarSlot(): HTMLElement | null {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => slot,
    () => null,
  );
}

import { useSyncExternalStore } from "react";
import { load, save } from "./util";

const KEY = "sw.singleProject";
const EVENT = "sw:single-project";

/** The project id pinned in Settings > Sidebar, or "" for the normal view. */
export const getSingleProject = () => load<string>(KEY, "");

export function setSingleProject(id: string) {
  save(KEY, id);
  window.dispatchEvent(new Event(EVENT));
}

function subscribe(fn: () => void) {
  window.addEventListener(EVENT, fn);
  window.addEventListener("storage", fn); // another tab changed it
  return () => {
    window.removeEventListener(EVENT, fn);
    window.removeEventListener("storage", fn);
  };
}

/** Re-renders as soon as the pinned project changes, here or in another tab. */
export const useSingleProject = () => useSyncExternalStore(subscribe, getSingleProject);

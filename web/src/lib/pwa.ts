// Mordecai as an installed app: the browser's install prompt (kept for Settings → App) and the
// app icon's badge, which counts what's waiting for you.
import { useSyncExternalStore } from "react";
import { createSubscribers } from "./subscribers";

type InstallPrompt = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

let prompt: InstallPrompt | undefined;
const installSubscribers = createSubscribers();
const changed = installSubscribers.notify;

if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    prompt = event as InstallPrompt;
    changed();
  });
  window.addEventListener("appinstalled", () => {
    prompt = undefined;
    changed();
  });
}

/** Whether this window is the installed app rather than a browser tab. */
export const installed = () =>
  typeof window !== "undefined" &&
  (matchMedia("(display-mode: standalone)").matches ||
    (navigator as { standalone?: boolean }).standalone === true);

/** Whether the browser offers to install Mordecai right now. */
export function useCanInstall() {
  return useSyncExternalStore(
    installSubscribers.subscribe,
    () => !!prompt,
    () => false,
  );
}

export async function install() {
  if (!prompt) return false;
  const promptItem = prompt;
  prompt = undefined;
  changed();
  await promptItem.prompt();
  return (await promptItem.userChoice).outcome === "accepted";
}

/** Shows n on the app icon (cleared at 0), where the platform has app badges. */
export function setBadge(count: number) {
  const nav = navigator as Navigator & {
    setAppBadge?: (count?: number) => Promise<void>;
    clearAppBadge?: () => Promise<void>;
  };
  if (!nav.setAppBadge) return;
  (count > 0 ? nav.setAppBadge(count) : nav.clearAppBadge!()).catch(() => {});
}

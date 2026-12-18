// Web push on this device: the service worker (public/sw.js) shows Slack notifications the hub
// sends while no Mordecai page is on screen. Turned on per device in Settings.
import { api } from "@/api/client";

export const pushSupported = () =>
  typeof window !== "undefined" &&
  window.isSecureContext &&
  "serviceWorker" in navigator &&
  "PushManager" in window &&
  typeof Notification !== "undefined";

const registration = () => navigator.serviceWorker.register("/sw.js");

/**
 * Whether this device gets web push; then a hidden page leaves Slack alerts to it, instead of
 * showing both.
 */
export let pushHere = false;

/** Registers the service worker where push is possible, so a click on a notification opens here. */
export function startServiceWorker() {
  if (!pushSupported()) return;
  registration()
    .then((reg) => reg.pushManager.getSubscription())
    .then(
      (sub) => {
        pushHere = !!sub;
      },
      () => {},
    );
}

/** This device's subscription, if it has one. */
export async function currentPush(): Promise<PushSubscription | null> {
  if (!pushSupported()) return null;
  const reg = await navigator.serviceWorker.getRegistration("/");
  return (await reg?.pushManager.getSubscription()) ?? null;
}

function keyBytes(b64: string) {
  const atobItem = atob(
    b64
      .replace(/-/g, "+")
      .replace(/_/g, "/")
      .padEnd(Math.ceil(b64.length / 4) * 4, "="),
  );
  return Uint8Array.from(atobItem, (text) => text.charCodeAt(0));
}

/** A name for this device in the list of subscribed ones. */
function deviceLabel() {
  const ua = navigator.userAgent;
  const os = /iPhone|iPad/.test(ua)
    ? "iOS"
    : /Android/.test(ua)
      ? "Android"
      : /Mac/.test(ua)
        ? "macOS"
        : /Windows/.test(ua)
          ? "Windows"
          : /Linux/.test(ua)
            ? "Linux"
            : "Device";
  const browser = /Edg\//.test(ua)
    ? "Edge"
    : /Firefox\//.test(ua)
      ? "Firefox"
      : /Chrome\//.test(ua)
        ? "Chrome"
        : /Safari\//.test(ua)
          ? "Safari"
          : "Browser";
  return `${browser} on ${os}`;
}

export async function enablePush(): Promise<void> {
  if ((await Notification.requestPermission()) !== "granted")
    throw new Error("Notifications are blocked for Mordecai in this browser's settings.");
  const reg = await registration();
  await navigator.serviceWorker.ready;
  const { key } = await api.pushInfo();
  let sub = await reg.pushManager.getSubscription();
  if (!sub)
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: keyBytes(key),
    });
  await api.pushSubscribe(sub.toJSON(), deviceLabel());
  pushHere = true;
}

export async function disablePush(): Promise<void> {
  const sub = await currentPush();
  if (!sub) return;
  await api.pushUnsubscribe(sub.endpoint).catch(() => {});
  await sub.unsubscribe();
  pushHere = false;
}

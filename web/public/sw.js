// Mordecai's service worker. It keeps the app shell so Mordecai opens instantly and offline (it
// then reconnects on its own), shows web push notifications (Slack and agents, while no Mordecai
// page is on screen) and opens what one is about when it's clicked. The API is never cached.
const SHELL = "mordecai-shell-v1";
const KEEP = 400; // cached files at most; the oldest go first

self.addEventListener("install", (e) => {
  e.waitUntil(
    caches
      .open(SHELL)
      .then((c) => c.add("/"))
      .catch(() => {})
      .then(() => self.skipWaiting()),
  );
});
self.addEventListener("activate", (e) => {
  e.waitUntil(
    (async () => {
      for (const k of await caches.keys()) if (k !== SHELL) await caches.delete(k);
      await self.clients.claim();
    })(),
  );
});

async function trim(cache) {
  const keys = await cache.keys();
  for (const k of keys.slice(0, Math.max(0, keys.length - KEEP))) await cache.delete(k);
}

self.addEventListener("fetch", (e) => {
  const req = e.request;
  const url = new URL(req.url);
  const image = url.pathname.startsWith("/api/images/");
  if (
    req.method !== "GET" ||
    url.origin !== self.location.origin ||
    (url.pathname.startsWith("/api/") && !image)
  )
    return;
  // Video and audio stream with Range requests answered 206, which the Cache API refuses to store
  // (the worker would answer with an error), so the browser talks to the hub for them directly.
  if (req.destination === "video" || req.destination === "audio" || req.headers.has("range"))
    return;
  if (req.mode === "navigate" && req.destination === "document") {
    // The page itself: always the newest when the hub answers, the last one when it doesn't.
    e.respondWith(
      (async () => {
        try {
          const res = await fetch(req);
          if (res.ok && (res.headers.get("Content-Type") || "").includes("text/html")) {
            const c = await caches.open(SHELL);
            await c.put("/", res.clone());
          }
          return res;
        } catch {
          return (await caches.match("/")) || Response.error();
        }
      })(),
    );
    return;
  }
  if (
    image ||
    url.pathname.startsWith("/assets/") ||
    url.pathname.startsWith("/fonts/") ||
    /\.(png|svg|webmanifest)$/.test(url.pathname)
  ) {
    // Built files are named by their content, so a cached one is never stale.
    e.respondWith(
      (async () => {
        const hit = await caches.match(req);
        if (hit && !url.pathname.endsWith(".webmanifest")) return hit;
        try {
          const res = await fetch(req);
          if (res.ok) {
            const c = await caches.open(SHELL);
            await c.put(req, res.clone());
            trim(c);
          }
          return res;
        } catch {
          return hit || Response.error();
        }
      })(),
    );
  }
});

self.addEventListener("push", (e) => {
  let m = {};
  try {
    m = e.data ? e.data.json() : {};
  } catch {
    m = { title: "Mordecai", body: e.data ? e.data.text() : "" };
  }
  e.waitUntil(
    Promise.all([
      self.registration.showNotification(m.title || "Mordecai", {
        body: m.body || "",
        icon: m.icon || "/icon-192.png",
        badge: "/icon-192.png",
        tag: m.tag || undefined,
        data: { url: m.url || "/" },
      }),
      // A dot on the app icon until Mordecai is opened (the page sets the real count).
      self.navigator.setAppBadge ? self.navigator.setAppBadge().catch(() => {}) : null,
    ]),
  );
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = new URL(e.notification.data?.url || "/", self.location.origin).href;
  e.waitUntil(
    (async () => {
      const open = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const page = open.find((c) => new URL(c.url).origin === self.location.origin);
      if (page) {
        await page.focus();
        page.postMessage({ type: "open", url });
        return;
      }
      await self.clients.openWindow(url);
    })(),
  );
});

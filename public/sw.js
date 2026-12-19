// quirq chat's service worker. It lets the app be installed and shows a page of its own when there is no
// connection. It keeps nothing of anyone's chats: pages and API answers always come from the network, and
// the one thing stored is the offline page (public/offline.html, which needs nothing else to show).
const CACHE = "quirq-offline-v2";
const OFFLINE = ["/offline.html"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(OFFLINE)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) if (key !== CACHE) await caches.delete(key);
      if (self.registration.navigationPreload) await self.registration.navigationPreload.enable();
      await self.clients.claim();
    })(),
  );
});

// Only page loads are handled here, network first; everything else (API calls, streams, scripts) is left alone.
self.addEventListener("fetch", (event) => {
  if (event.request.mode !== "navigate") return;
  event.respondWith(
    (async () => {
      try {
        return (await event.preloadResponse) || (await fetch(event.request));
      } catch {
        return (await caches.match("/offline.html")) || Response.error();
      }
    })(),
  );
});

/* Offline spike for the staff portal.
 *
 * Strategy:
 *  - navigations: network first, fall back to the cached page (last good copy),
 *    then to the cached /staff-portal shell
 *  - same-origin assets (hashed JS/CSS, images, fonts): cache first
 *  - cross-origin requests (Supabase API/storage) are never intercepted
 *  - only GET is ever cached
 */

const CACHE = "adhel-staff-offline-v3";

/* What an installed app needs to open with no network at all. Everything else
   is cached as it is requested; a cold start has nothing to fall back on, so
   these are fetched up front. */
const SHELL = ["/staff-portal", "/manifest.json", "/icon-192.png", "/icon-512.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      try {
        const cache = await caches.open(CACHE);
        await cache.addAll(SHELL);
      } catch {
        /* A shop that installs on a flaky connection still gets a working
           worker; the shell is cached again on the next successful visit. */
      }
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      // drop caches from older spike versions
      for (const key of await caches.keys()) {
        if (key !== CACHE) await caches.delete(key);
      }
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return; // Supabase et al: hands off

  if (request.mode === "navigate") {
    /* Never serve the staff shell for the public storefront or account pages.
       Registration is scoped too; this guard also protects already-installed
       v1 workers while the browser upgrades them. */
    if (!url.pathname.startsWith("/staff-portal")) return;
    event.respondWith(networkFirst(request));
  } else {
    event.respondWith(cacheFirst(request));
  }
});

async function networkFirst(request) {
  const cache = await caches.open(CACHE);
  try {
    const response = await fetch(request);
    if (response.ok) cache.put(request, response.clone());
    return response;
  } catch {
    const cached = await cache.match(request, { ignoreSearch: true });
    if (cached) return cached;
    const shell = await cache.match("/staff-portal");
    return shell ?? Response.error();
  }
}

/* A tap on a new-order notification (the ones shown through this worker on
   browsers that refuse a page-made Notification) brings the portal forward
   and tells it which order to open. */
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  event.waitUntil(
    (async () => {
      const clients = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const portal = clients.find((client) => new URL(client.url).pathname.startsWith("/staff-portal"));
      const target = portal ? await portal.focus() : await self.clients.openWindow("/staff-portal");
      if (target && data.orderId) {
        target.postMessage({ type: "adhel:open-order", orderId: data.orderId, orderNumber: data.orderNumber });
      }
    })(),
  );
});

async function cacheFirst(request) {
  const cache = await caches.open(CACHE);
  const cached = await cache.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok) cache.put(request, response.clone());
  return response;
}

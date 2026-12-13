/**
 * Service worker — cache-first with background revalidation (stale-while-revalidate).
 *
 * App shell assets are precached on install so the app loads instantly from
 * the homescreen with no network wait. Every cached response is refreshed in
 * the background so content stays current without blocking the launch.
 *
 * Version bump → old caches are deleted and clients reload once to pick up the
 * new worker (see the controllerchange listener in app.js).
 */
const CACHE = "macromuscle-v121";

const APP_SHELL = [
  "./",
  "./index.html",
  "./app.js",
  "./styles.css",
  "./manifest.webmanifest",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/icon-maskable-512.png",
  "./foods.json",
  "./exercises.json",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((key) => key !== CACHE).map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  // Let Firebase, Google sign-in, and any other external requests bypass the cache.
  if (new URL(request.url).origin !== self.location.origin) return;

  event.respondWith(
    caches.open(CACHE).then((cache) =>
      cache.match(request).then((cached) => {
        // Kick off a background fetch to keep the cache fresh.
        const networkFetch = fetch(request).then((response) => {
          if (response && response.status === 200 && response.type === "basic") {
            cache.put(request, response.clone());
          }
          return response;
        });

        // Serve from cache immediately (instant); fall back to network if not cached yet.
        return cached || networkFetch;
      }),
    ),
  );
});

const CACHE_NAME = "mtflix-shell-v98";
const PRECACHE_URLS = [
  "./",
  "./index.html",
  "./watch.html",
  "./detail.html",
  "./styles.css",
  "./app.js",
  "./offline.js",
  "./manifest.json",
  "./logo.svg",
  "./favicon.svg",
  "./icon-192.png",
  "./icon-512.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(PRECACHE_URLS)).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Only manage the app shell (same-origin GET). Everything else (TMDB, Firebase,
// player embeds) passes straight through so live data never goes stale.
self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET" || new URL(req.url).origin !== self.location.origin) return;

  event.respondWith(
    fetch(req)
      .then((res) => {
        const copy = res.clone();
        caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
        return res;
      })
      .catch(() =>
        // Offline: ignore the ?v= version on CSS/JS links so the cached copy
        // is found, and use index.html only as a fallback for page loads --
        // never as a stand-in for a missing style or script.
        caches.match(req, { ignoreSearch: true }).then((cached) => {
          if (cached) return cached;
          return req.mode === "navigate" ? caches.match("./index.html") : Response.error();
        })
      )
  );
});

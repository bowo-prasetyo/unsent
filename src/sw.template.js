/* Service worker template. vite.config.ts fills in the cache name and file list at build time. */
const CACHE = '__CACHE_NAME__';
const PRECACHE = __PRECACHE__;
/** The app shell: every route is served by it. */
const SHELL = __SHELL__;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(PRECACHE))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('file-studio-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;
  if (request.mode === 'navigate') {
    // Single-page app: every route is served by the cached shell.
    event.respondWith(fetch(request).catch(() => caches.match(SHELL, { cacheName: CACHE, ignoreVary: true })));
    return;
  }
  // ignoreVary: module scripts are CORS requests and servers often send "Vary: Origin",
  // which would otherwise make every precached script miss.
  event.respondWith(
    caches.match(request, { cacheName: CACHE, ignoreVary: true }).then(async (hit) => {
      if (hit) return hit;
      const response = await fetch(request);
      // Built assets have content hashes in their names, so they never change: cache them on
      // first use. This is how the large, optional WebAssembly codecs become available offline.
      if (response.ok && new URL(request.url).pathname.includes('/assets/')) {
        const copy = response.clone();
        event.waitUntil(caches.open(CACHE).then((cache) => cache.put(request, copy)));
      }
      return response;
    }),
  );
});

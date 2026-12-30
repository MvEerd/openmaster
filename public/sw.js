// Offline support for the app shell. Game data never passes through here: it lives in the
// browser's private file system and is read directly by the page.
const VERSION = 'openmaster-shell-v2';
const SHELL = ['./', 'index.html', 'play.html', 'workshop.html', 'manifest.webmanifest', 'openmaster-icon.svg'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(VERSION).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key.startsWith('openmaster-') && key !== VERSION).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (url.pathname.includes('/@') || url.pathname.includes('/node_modules/') || url.pathname.includes('/src/') || url.pathname.startsWith('/__')) return;

  // Network first, so a new release shows up on the next load; the cache covers being offline.
  event.respondWith((async () => {
    const cache = await caches.open(VERSION);
    try {
      const response = await fetch(request);
      if (response.ok) await cache.put(request, response.clone()).catch(() => {});
      return response;
    } catch {
      return (await cache.match(request, { ignoreSearch: true })) || (request.mode === 'navigate' ? await cache.match('index.html') : undefined) || Response.error();
    }
  })());
});

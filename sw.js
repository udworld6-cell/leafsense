// LeafSense service worker: caches the whole app so it starts and scans offline.
// Strategy: cache-first for app files, with a network refresh in the background.
// There is no API and no upload, so nothing here talks to a backend.

const CACHE = 'leafsense-v2';
const APP_SHELL = [
  './',
  './index.html',
  './selftest.html',
  './css/styles.css',
  './js/app.js',
  './js/core.js',
  './js/result.js',
  './js/store.js',
  './js/selftest.js',
  './manifest.webmanifest',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // the app makes no cross-origin requests

  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const cached = await cache.match(req, { ignoreSearch: true });

    // Refresh the cached copy in the background when the network is there.
    const networkUpdate = fetch(req).then((res) => {
      if (res && res.ok && res.type === 'basic') cache.put(req, res.clone());
      return res;
    }).catch(() => null);

    if (cached) {
      event.waitUntil(networkUpdate);
      return cached;
    }

    const fresh = await networkUpdate;
    if (fresh) return fresh;

    // Offline and not cached: for page navigations, fall back to the app shell.
    if (req.mode === 'navigate') {
      const shell = await cache.match('./index.html');
      if (shell) return shell;
    }
    return new Response('Offline and not cached.', { status: 503, statusText: 'Offline', headers: { 'Content-Type': 'text/plain' } });
  })());
});

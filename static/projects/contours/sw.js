// Contour Maker offline cache. vite.config.js fills in the build's files and version, so each
// deploy precaches exactly its own hashed assets and drops the previous build's cache.
// The page itself is network-first (new deploys show straight away, the cache covers offline);
// everything else in scope is cache-first. Map and elevation tiles always come from the network.
const VERSION = 'b224692200';
const FILES = ["assets/__vite-browser-external-B6MZKZCH.js","assets/index-P5sXqqiO.js","assets/index-esixChY0.css","assets/manifold-B_yLhOkb.wasm","assets/worker-DH1x0436.js","manifest.webmanifest","icon-192.png","icon-512.png","icon-maskable-512.png","apple-touch-icon.png"];
const CACHE = `contours-${VERSION}`;
const base = self.registration.scope;

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE)
    .then((c) => c.addAll(['./', ...FILES].map((f) => new URL(f, base).href)))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith('contours-') && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || !req.url.startsWith(base)) return;
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(base, copy)); }
      return res;
    }).catch(() => caches.match(base)));
    return;
  }
  e.respondWith(caches.match(req, { ignoreSearch: true }).then((hit) => hit || fetch(req)));
});

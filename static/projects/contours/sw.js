// Contour Maker moved to https://contours.crowcraft.co.uk/. Browsers that installed the old copy
// here fetch this file on their next visit: it clears the old cache and unregisters itself, and
// the page redirect (netlify.toml) takes them to the new home.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const key of await caches.keys()) if (key.startsWith('contours-')) await caches.delete(key);
  await self.registration.unregister();
})()));

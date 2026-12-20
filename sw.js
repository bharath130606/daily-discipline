/* Bump the version whenever the shipped app shell changes. */
const SCOPE = self.registration.scope;
const CACHE_PREFIX = `daily-discipline:offline:${SCOPE}:`;
const CACHE = `${CACHE_PREFIX}2`;
const INDEX = new URL('./index.html', SCOPE).href;
const ASSETS = new Set([
  './index.html', './styles.css', './app.mjs', './calendar.mjs', './model.mjs',
  './persistence.mjs', './workflow.mjs', './manifest.webmanifest', './icons/icon-192.png', './icons/icon-512.png',
].map(path => new URL(path, SCOPE).href));

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll([...ASSETS].map(url => new Request(url, { cache: 'reload' })));
  })());
  // An update waits for the old app's tabs to close before using its new assets.
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith(CACHE_PREFIX) && key !== CACHE) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  const canonical = url.origin + url.pathname;
  const navigation = event.request.mode === 'navigate' && (canonical === SCOPE || canonical === INDEX);
  const key = navigation ? INDEX : url.href;
  if (!ASSETS.has(key)) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    return await cache.match(key) ?? fetch(event.request);
  })());
});

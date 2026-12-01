/* KO-LAB Service Worker – wird beim Build aus pwa/sw.template.js erzeugt (siehe vite.config.ts). */
/* eslint-disable */
const VERSION = __KOLAB_VERSION__;
const PRECACHE = __KOLAB_PRECACHE__;

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(VERSION);
    const urls = PRECACHE.map(p => new URL(p, self.registration.scope).href);
    // Einzeln cachen: ein fehlendes Asset darf die Installation nicht komplett blockieren
    await Promise.all(urls.map(u => cache.add(new Request(u, { cache: 'reload' })).catch(() => undefined)));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k.startsWith('kolab-') && k !== VERSION).map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Navigation: Network-First (Updates kommen sofort an), offline → gecachte App-Shell
  if (req.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const res = await fetch(req);
        const cache = await caches.open(VERSION);
        cache.put(new URL('./', self.registration.scope).href, res.clone());
        return res;
      } catch (e) {
        const cache = await caches.open(VERSION);
        return (await cache.match(new URL('./', self.registration.scope).href)) ||
               (await cache.match(new URL('index.html', self.registration.scope).href)) ||
               Response.error();
      }
    })());
    return;
  }

  // Assets: Cache-First (gehashte Dateinamen → unveränderlich), sonst Netzwerk + nachcachen
  event.respondWith((async () => {
    const cache = await caches.open(VERSION);
    const hit = await cache.match(req, { ignoreSearch: true });
    if (hit) return hit;
    try {
      const res = await fetch(req);
      if (res.ok && res.type === 'basic') cache.put(req, res.clone());
      return res;
    } catch (e) {
      return Response.error();
    }
  })());
});

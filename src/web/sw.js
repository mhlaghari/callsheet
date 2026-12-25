'use strict';

// Shows notifications, and opens the app when the computer cannot be reached.
// The page always comes from the computer first. No conversation is stored.
const SHELL = 'callsheet';

self.addEventListener('install', (e) => e.waitUntil((async () => {
  // The page itself names the files it needs.
  const html = await (await fetch('/')).text();
  const files = [...html.matchAll(/ (?:src|href)="([a-z0-9.-]+)"/g)].map((m) => '/' + m[1]);
  await (await caches.open(SHELL)).addAll(['/', ...files]);
  await self.skipWaiting();
})()));
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/v1')) return;
  e.respondWith((async () => {
    const cache = await caches.open(SHELL);
    try {
      const res = await fetch(e.request);
      if (res.ok) await cache.put(url.pathname, res.clone());
      return res;
    } catch (err) {
      const kept = await cache.match(url.pathname);
      if (kept) return kept;
      throw err;
    }
  })());
});

self.addEventListener('push', (e) => {
  const m = e.data.json();
  e.waitUntil(Promise.all([
    self.registration.showNotification(m.title, { body: m.body, tag: m.id, icon: 'icon-192.png', data: m.id || '' }),
    Number.isInteger(m.badge) && self.navigator.setAppBadge?.(m.badge),
  ]));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const id = e.notification.data;
  e.waitUntil((async () => {
    const [open] = await self.clients.matchAll({ type: 'window' });
    if (!open) return self.clients.openWindow(id ? `/#session=${encodeURIComponent(id)}` : '/');
    if (id) open.postMessage({ open: id });
    return open.focus();
  })());
});

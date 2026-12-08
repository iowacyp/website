/* Build Your Future offline support. Bump VERSION whenever you upload a new game file. */
const VERSION = 'build-your-future-v1';
const START = './play.html';
const SHELL = ['./manifest.webmanifest',
  './icons/icon-192.png', './icons/icon-512.png', './icons/maskable-192.png', './icons/maskable-512.png',
  './icons/apple-touch-icon.png', './icons/favicon-32.png'];
const GAME = new URL(START, self.registration.scope).href;

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(async c => {
    await c.addAll(SHELL);
    // Save the game page too, if this browser is signed up (a redirect means it isn't yet).
    try { const res = await fetch(GAME, { credentials: 'include' }); if (res.ok && !res.redirected) await c.put(GAME, res); } catch (err) {}
  }).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('build-your-future-') && k !== VERSION).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // The game page: network first so updates and sign-in show up; saved copy when offline.
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).then(res => {
      if (res.ok && !res.redirected && url.href.split('?')[0] === GAME) { const copy = res.clone(); caches.open(VERSION).then(c => c.put(GAME, copy)); }
      return res;
    }).catch(() => caches.match(GAME)));
    return;
  }
  // Fonts: saved copy, refreshed in the background.
  if (url.hostname.endsWith('fonts.googleapis.com') || url.hostname.endsWith('fonts.gstatic.com')) {
    e.respondWith(caches.open(VERSION).then(c => c.match(req).then(hit => {
      const net = fetch(req).then(res => { c.put(req, res.clone()); return res; }).catch(() => hit);
      return hit || net;
    })));
    return;
  }
  if (url.origin === location.origin) e.respondWith(caches.match(req).then(hit => hit || fetch(req)));
});

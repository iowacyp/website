/* CYP Arcade offline support. Bump VERSION whenever you upload new arcade files.
   One worker covers the arcade screen and every game inside /arcade/game/.
   It only deletes caches that start with "cyp-arcade-", so other iowacyp.com games are never touched. */
const VERSION = 'cyp-arcade-v17';
const SHELL = ['./orientation.js', './orientation.css', './arcade-core.js', './questions.js', './icons.js', './fonts/cinzel-800.woff2', './brave-quest/title-hall.webp', './worry-storm/storm-front.webp', './icons/icon-192.png', './icons/icon-512.png', './icons/favicon-32.png', './icons/apple-touch-icon.png'];
const HOME = new URL('./', self.registration.scope).href;

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(async c => {
    await c.addAll(SHELL);
    // Save the arcade page too, if this browser is signed up (a redirect means it isn't yet).
    try { const res = await fetch(HOME, { credentials: 'include' }); if (res.ok && !res.redirected) await c.put(HOME, res); } catch (err) {}
  }).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('cyp-arcade-') && k !== VERSION).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin || !url.pathname.startsWith('/arcade/game/')) return;
  // Pages: network first so updates and sign-in show up; the saved copy when offline.
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).then(res => {
      if (res.ok && !res.redirected) { const copy = res.clone(); caches.open(VERSION).then(c => c.put(req, copy)); }
      return res;
    }).catch(() => caches.match(req, { ignoreSearch: true }).then(r => r || caches.match(HOME))));
    return;
  }
  // Files: saved copy first, refreshed in the background.
  e.respondWith(caches.match(req).then(hit => {
    const net = fetch(req).then(res => { if (res.ok) { const copy = res.clone(); caches.open(VERSION).then(c => c.put(req, copy)); } return res; }).catch(() => hit);
    return hit || net;
  }));
});

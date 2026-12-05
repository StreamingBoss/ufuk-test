// Ufuk Lerndepot: service worker (PLAN016 phase 3). Public file: contains no code, no token and no private text.
// What it does (Manu, 29 Nov 2026, Q6): keeps the app shell and every page the learner has already opened, so they open without a connection;
// keeps the last status document the worker sent (encrypted data) so the app can show it offline. Offline the app is read-only.
// What it never touches: video and audio (Drive, mp4), anything that is not a GET (purchases, work events, admin switch), admin-only pages,
// range requests. Pages are fetched network-first, so a re-published or retrofitted card replaces the cached copy as soon as there is a connection.
// VERSION is stamped by tools/site/publish_site.py (hash of the app files); a new version replaces all old caches on activation.
// Kill switch: publish tools/site/pwa/sw-kill.js as sw.js. It deletes every cache and unregisters itself.
const VERSION = '85ea3e2ef811';
const PAGES = 'pages-' + VERSION, FONTS = 'fonts-v1', STATUS = 'status-v1';
const KEEP = [PAGES, FONTS, STATUS];
const SCOPE = new URL(self.registration.scope);
const SHELL = ['lerndepot.html', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png'];
const NETWORK_WAIT_MS = 8000;

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(PAGES);
    // one missing file must not stop the installation
    await Promise.allSettled(SHELL.map(async (p) => { const r = await fetch(new Request(new URL(p, SCOPE), { cache: 'reload' })); if (r.ok) await cache.put(new URL(p, SCOPE), r); }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const k of await caches.keys()) if (!KEEP.includes(k)) await caches.delete(k);
    await self.clients.claim();
  })());
});

const OFFLINE_PAGE = '<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Offline</title>' +
  '<style>body{font:18px/1.5 system-ui,-apple-system,sans-serif;background:#e2e8f0;margin:0;color:#17212b}main{max-width:30rem;margin:3rem auto;background:#fff;padding:1.5rem;border-radius:.5rem}@media (max-width:33rem){main{margin:1.5rem 1rem}}a{color:#075985}</style></head>' +
  '<body><main><h1>Du bist gerade offline</h1><p>Diese Seite hast du noch nicht geöffnet, solange du Internet hattest. Öffne sie einmal mit Internet, dann geht sie auch offline.</p><p><a href="' + new URL('lerndepot.html', SCOPE).pathname + '">Zurück zum Lerndepot</a></p></main></body></html>';

const withTimeout = (p, ms) => new Promise((resolve, reject) => { const t = setTimeout(() => reject(new Error('slow')), ms); p.then((r) => { clearTimeout(t); resolve(r); }, (e) => { clearTimeout(t); reject(e); }); });

// network first, cache as the fallback (slow network counts as offline after NETWORK_WAIT_MS)
async function networkFirst(request, cacheName, { fallback } = {}) {
  const cache = await caches.open(cacheName);
  try {
    const res = await withTimeout(fetch(request), NETWORK_WAIT_MS);
    if (res && res.ok && res.type !== 'opaque') cache.put(request, res.clone());
    return res;
  } catch (err) {
    const hit = await cache.match(request, { ignoreSearch: request.mode === 'navigate' });
    if (hit) return hit;
    if (fallback) return fallback();
    throw err;
  }
}
// cache first, refreshed in the background (static files, fonts)
async function staleWhileRevalidate(request, cacheName) {
  const cache = await caches.open(cacheName);
  const hit = await cache.match(request);
  const refresh = fetch(request).then((res) => { if (res && (res.ok || res.type === 'opaque')) cache.put(request, res.clone()); return res; });
  if (hit) { refresh.catch(() => {}); return hit; }
  return refresh;
}

// PLAN020: push notifications. The status worker sends the title and text inside the encrypted payload; this public file holds none of them.
// Every push shows a notification (iPhone and iPad withdraw the permission otherwise). A tap opens the page the payload names, only a page of this site folder.
const APP_PAGE = /^[a-z0-9-]+\.html$/i;
const pageFor = (u) => new URL(typeof u === 'string' && APP_PAGE.test(u) ? u : 'lerndepot.html', SCOPE).href;
const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
self.addEventListener('push', (event) => {
  let d = {};
  try { d = event.data ? event.data.json() : {}; } catch (_) { d = {}; }
  if (!d || typeof d !== 'object') d = {};
  const opts = { body: str(d.body, 300), icon: new URL('icons/icon-192.png', SCOPE).href, badge: new URL('icons/icon-192.png', SCOPE).href, data: { url: pageFor(d.url) } };
  if (str(d.tag, 40)) opts.tag = str(d.tag, 40);
  event.waitUntil(self.registration.showNotification(str(d.title, 80) || 'Ufuk Lerndepot', opts));
});
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const wanted = event.notification.data && event.notification.data.url, target = typeof wanted === 'string' && wanted.startsWith(SCOPE.href) ? wanted : pageFor(null);
  event.waitUntil((async () => {
    for (const c of await self.clients.matchAll({ type: 'window', includeUncontrolled: true })) if (c.url.split('#')[0].split('?')[0] === target && 'focus' in c) return c.focus();
    return self.clients.openWindow(target);
  })());
});

const MEDIA = /\.(mp4|m4v|webm|mov|mp3|m4a|ogg|wav)$/i;
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;                                     // writes always go straight to the network; offline they fail like before
  if (req.headers.has('range') || req.destination === 'video' || req.destination === 'audio') return;
  const url = new URL(req.url);
  if (MEDIA.test(url.pathname) || /(^|\.)google(usercontent)?\.com$/.test(url.hostname) && !/^fonts\.(googleapis|gstatic)\.com$/.test(url.hostname)) return;   // video and Drive stay out of the cache
  if (url.origin === SCOPE.origin) {
    if (!url.pathname.startsWith(SCOPE.pathname)) return;               // only this site folder
    if (url.pathname.startsWith(SCOPE.pathname + 'admin/')) return;     // admin-only pages are never cached
    if (url.pathname === SCOPE.pathname + 'sw.js') return;
    const isPage = req.mode === 'navigate' || req.destination === 'document' || /\.html?$/i.test(url.pathname);
    event.respondWith(isPage ? networkFirst(req, PAGES, { fallback: () => new Response(OFFLINE_PAGE, { status: 503, headers: { 'content-type': 'text/html; charset=utf-8' } }) }) : staleWhileRevalidate(req, PAGES));
    return;
  }
  if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') { event.respondWith(staleWhileRevalidate(req, FONTS)); return; }
  // the worker's status document (sealed data, read with the learner's token): keep the last one for offline display
  if (url.pathname.startsWith('/api/site-status/')) { event.respondWith(networkFirst(req, STATUS)); return; }
});

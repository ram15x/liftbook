// Network-first app shell: online you always get the latest files, offline you get the last copy.
// (Cache-first would keep friends on old code until someone remembered to bump VERSION.)
const VERSION = 'liftbook-v14';
const SHELL = ['./', 'index.html', 'style.css', 'app.js', 'core.js', 'db.js', 'llm.js', 'body.js', 'exercises.js', 'quotes.js', 'coach.js', 'body3d.js', 'body3d-spec.js', 'sync.js', 'sync-core.js', 'config.js', 'vendor/three.min.js', 'fonts/barlow-latin-400-normal.woff2', 'fonts/barlow-latin-500-normal.woff2', 'fonts/barlow-latin-600-normal.woff2', 'fonts/barlow-condensed-latin-600-normal.woff2', 'fonts/barlow-condensed-latin-700-normal.woff2', 'manifest.webmanifest', 'icon.svg', 'icon-192.png', 'icon-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => Promise.all(SHELL.map((u) => fetch(u, { cache: 'reload' }).then((r) => { if (!r.ok) throw new Error(u); return c.put(u, r); })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim())
  );
});
self.addEventListener('fetch', (e) => {
  // Only our own app files. API calls (OpenRouter, Open Food Facts) must go straight to the network.
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== self.location.origin) return;
  e.respondWith(
    fetch(e.request, { cache: 'no-cache' }).then((res) => { // revalidate: GitHub Pages sends max-age=600, which would otherwise serve stale code for 10 minutes
      if (res.ok) { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(e.request, copy)); }
      return res;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }).then((hit) => hit || caches.match('index.html')))
  );
});

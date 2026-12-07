const VERSION = 'v2.3.1';
const SHELL = `egoweb-shell-${VERSION}`;
const RUNTIME = 'egoweb-runtime-v1';
const TILES = 'egoweb-tiles-v1';
const MAX_TILES = 1500;

const SHELL_FILES = [
  './',
  'index.html',
  'manifest.webmanifest',
  'css/fonts.css', 'css/tokens.css', 'css/base.css', 'css/layout.css', 'css/components.css', 'css/views.css', 'css/map.css',
  'js/app.js', 'js/router.js', 'js/store.js', 'js/alarms.js', 'js/title.js',
  'js/api/transport.js', 'js/api/ego.js', 'js/api/normalize.js',
  'js/lib/text.js', 'js/lib/time.js', 'js/lib/html.js', 'js/lib/geo.js', 'js/lib/poller.js', 'js/lib/notify.js', 'js/lib/install.js', 'js/lib/route-match.js',
  'js/components/ui.js', 'js/components/arrivals.js', 'js/components/map.js', 'js/components/overlays.js',
  'js/components/palette.js', 'js/components/timetable.js', 'js/components/install.js', 'js/components/drawer.js',
  'js/components/favorites-map.js',
  'js/views/home.js', 'js/views/stop.js', 'js/views/line.js', 'js/views/lines.js', 'js/views/nearby.js',
  'js/views/announcements.js', 'js/views/planner.js', 'js/views/settings.js', 'js/views/notfound.js',
  'assets/icons/icon.svg', 'assets/icons/icon-192.png',
  'assets/fonts/archivo-latin.woff2', 'assets/fonts/archivo-latin-ext.woff2',
  'assets/fonts/doto-latin.woff2', 'assets/fonts/doto-latin-ext.woff2',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(SHELL).then((c) => c.addAll(SHELL_FILES)));
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keep = new Set([SHELL, RUNTIME, TILES]);
    for (const key of await caches.keys()) if (!keep.has(key)) await caches.delete(key);
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data === 'skip-waiting') self.skipWaiting();
});

async function trimTiles() {
  const cache = await caches.open(TILES);
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - MAX_TILES; i++) await cache.delete(keys[i]);
}

async function staleWhileRevalidate(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  const network = fetch(request).then((res) => {
    if (res.ok || res.type === 'opaque') cache.put(request, res.clone());
    return res;
  }).catch(() => cached);
  return cached || network;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);

  if (url.hostname === 'r.jina.ai' || url.hostname.endsWith('ego.gov.tr') || url.searchParams.has('url')) return;

  if (url.hostname === 'tiles.openfreemap.org' && !url.pathname.startsWith('/styles/')) {
    event.respondWith(staleWhileRevalidate(request, TILES).finally(trimTiles));
    return;
  }

  if (url.hostname === 'unpkg.com') {
    event.respondWith(staleWhileRevalidate(request, RUNTIME));
    return;
  }

  if (url.origin === self.location.origin) {
    event.respondWith((async () => {
      try {
        const res = await fetch(request);
        if (res.ok) (await caches.open(SHELL)).put(request, res.clone());
        return res;
      } catch {
        const cached = await caches.match(request, { ignoreSearch: true });
        if (cached) return cached;
        if (request.mode === 'navigate') return caches.match('index.html');
        throw new Error('offline');
      }
    })());
  }
});

// Network-First static shell SW for /family/ (strictly excludes /private/, vaults, keys, enc files, and cross-origin APIs).
const CACHE = 'family-hub-shell-v1';
const SHELL = [
  './',
  './index.html',
  './style.css',
  './family-shell.css',
  './app.js',
  './routes.js',
  './vault.js',
  './session.js',
  './vault-store.js',
  './write-token.js',
  './manifest.webmanifest',
  './assets/family-icon.svg',
];

function shouldCache(url) {
  if (url.origin !== self.location.origin) return false;
  if (url.pathname.startsWith('/private/')) return false;
  if (/(\.enc|-key)\.json$/i.test(url.pathname)) return false;
  if (/\/vault\.json$/i.test(url.pathname)) return false;
  return url.pathname.startsWith('/family/');
}

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)).catch(() => {}));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))),
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (!shouldCache(url)) return;
  event.respondWith(
    fetch(event.request)
      .then((res) => {
        if (res.ok && res.type === 'basic') {
          const copy = res.clone();
          caches.open(CACHE).then((cache) => cache.put(event.request, copy)).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(event.request)),
  );
});

'use strict';

/**
 * Shared Network-First Service Worker core for static PWA shells.
 * Security redline: NEVER caches cross-origin requests, /private/, vault.json, *.enc.json, or *-key.json.
 */
self.initShellServiceWorker = function initShellServiceWorker({
  cacheName,
  cachePrefix,
  shellUrls = ['./'],
  allowPrefixes = null,
  denyFamilyPrefix = true,
  immutablePrefixes = [],
  fallbackToRoot = true,
}) {
  function shouldCache(url) {
    if (url.origin !== self.location.origin) return false;
    if (url.pathname.startsWith('/private/')) return false;
    if (denyFamilyPrefix && url.pathname.startsWith('/family/')) return false;
    if (/(\.enc|-key)\.json$/i.test(url.pathname)) return false;
    if (/\/vault\.json$/i.test(url.pathname)) return false;
    if (Array.isArray(allowPrefixes) && allowPrefixes.length > 0) {
      return allowPrefixes.some((p) => url.pathname.startsWith(p));
    }
    return true;
  }

  function isImmutableAsset(url) {
    if (immutablePrefixes.some((p) => url.pathname.startsWith(p))) return true;
    return url.searchParams.has('v') && /\.(js|css|svg|png|ico|wasm|webmanifest)$/i.test(url.pathname);
  }

  self.addEventListener('install', (event) => {
    event.waitUntil(
      caches.open(cacheName)
        .then((cache) => cache.addAll(shellUrls))
        .catch(() => {})
        .then(() => self.skipWaiting()),
    );
  });

  self.addEventListener('activate', (event) => {
    event.waitUntil(
      caches.keys()
        .then((keys) => Promise.all(
          keys.filter((k) => k.startsWith(cachePrefix) && k !== cacheName).map((k) => caches.delete(k)),
        ))
        .then(() => self.clients.claim()),
    );
  });

  self.addEventListener('fetch', (event) => {
    const { request } = event;
    if (request.method !== 'GET') return;
    const url = new URL(request.url);
    if (!shouldCache(url)) return;

    if (isImmutableAsset(url)) {
      event.respondWith(
        caches.match(request).then((hit) => hit || fetch(request).then((res) => {
          if (res && res.ok && res.type === 'basic') {
            const copy = res.clone();
            caches.open(cacheName).then((cache) => cache.put(request, copy)).catch(() => {});
          }
          return res;
        })),
      );
      return;
    }

    event.respondWith(
      fetch(request)
        .then((res) => {
          if (res && res.ok && res.type === 'basic') {
            const copy = res.clone();
            caches.open(cacheName).then((cache) => cache.put(request, copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => caches.match(request).then((hit) => hit || (fallbackToRoot ? caches.match('./') : undefined))),
    );
  });
};

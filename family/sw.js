'use strict';

importScripts('/shared/sw-core.js?v=1');

self.initShellServiceWorker({
  cacheName: 'family-hub-shell-v5',
  cachePrefix: 'family-hub-shell-',
  allowPrefixes: ['/family/', '/shared/'],
  denyFamilyPrefix: false,
  immutablePrefixes: ['/family/vendor/'],
  fallbackToRoot: false,
  shellUrls: [
    './',
    './index.html',
    './style.css',
    './family-shell.css',
    './family-ui.css',
    './family-ui.js',
    './app.js',
    './routes.js',
    './vault.js',
    './session.js',
    './vault-store.js',
    './write-token.js',
    './family-db.js',
    './vendor/sql-wasm.js',
    './vendor/sql-wasm.wasm',
    './manifest.webmanifest',
    './assets/family-icon.svg',
  ],
});

/*
 * Family Budget: keeps the app's own files on the phone, so it opens with no
 * signal. Purchases are not kept here; app.js keeps the last copy of each
 * month. Change CACHE with every release (a test checks it matches
 * version.json), so phones pick up the new files.
 */
'use strict';
const CACHE = 'family-budget-0.3.0';
const FILES = [
  './', 'index.html', 'styles.css', 'manifest.webmanifest',
  'logic.js', 'api.js', 'views.js', 'app.js', 'start.js',
  'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png',
];

// cache: 'reload' skips the browser's own short term copy, so a new version
// never stores an older file by mistake.
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith('family-budget-') && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// The app's own files come from the phone first. Requests to the script
// (POST, another site) are never touched here.
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  e.respondWith(caches.match(req, { ignoreSearch: true }).then((hit) => hit || fetch(req)));
});

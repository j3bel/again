// Keeps a copy of the app on the phone so it opens instantly, even with no signal.
// It shows the saved copy first, then quietly fetches any update for next time.
// When you change the app, bump the number here AND APP_VERSION in app.js.
// (The songs are not here: they live in the phone's database, see app.js.)

const PREFIX = 'again-';
const VERSION = PREFIX + 'v5';
const FILES = [
  './',
  'index.html',
  'style.css',
  'zip.js',
  'fade.js',
  'app.js',
  'manifest.webmanifest',
  'icons/icon.svg',
  'icons/icon-180.png',
  'icons/icon-192.png',
  'icons/icon-512.png',
];

self.addEventListener('install', (event) => {
  const fresh = FILES.map((file) => new Request(file, { cache: 'reload' }));
  event.waitUntil(caches.open(VERSION).then((cache) => cache.addAll(fresh)));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  // Only our own old copies: other apps on the same website keep theirs.
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((k) => k.startsWith(PREFIX) && k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  if (!event.request.url.startsWith(self.registration.scope)) return;
  event.respondWith(
    caches.open(VERSION).then(async (cache) => {
      const saved = await cache.match(event.request, { ignoreSearch: true });
      return saved || fetch(event.request);
    }),
  );
});

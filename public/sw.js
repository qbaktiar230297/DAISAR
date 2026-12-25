// Service worker: оболочка приложения доступна офлайн; API и файлы пользователей никогда не кэшируются.
const CACHE = 'daisar-shell-v29';
const SHELL_FILES = [
  '/', '/js/app.js', '/css/app.css', '/css/theme.css', '/css/fitness.css',
  '/css/vision.css', '/css/vacancies.css', '/css/minimal.css', '/css/midnight.css',
  '/css/workspace.css', '/css/entry-home.css', '/css/training-layout.css', '/css/work-area.css',
  '/img/arlan-blue-hour.webp', '/img/arlan-blue-hour-small.webp', '/img/arlan-training-in-motion.webp',
  '/fonts/onest-latin.woff2', '/fonts/onest-latin-ext.woff2', '/fonts/onest-cyrillic.woff2', '/fonts/onest-cyrillic-ext.woff2',
  '/fonts/brygada-latin.woff2', '/fonts/brygada-latin-ext.woff2', '/fonts/brygada-cyrillic.woff2', '/fonts/brygada-cyrillic-ext.woff2',
];
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL_FILES.map((url) => new Request(url, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/') || url.pathname.startsWith('/files/') || url.pathname.startsWith('/vendor/')) return;
  e.respondWith(
    fetch(e.request, { cache: 'no-cache' }).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
      return res;
    }).catch(() => caches.match(e.request).then((r) => r || caches.match('/')))
  );
});

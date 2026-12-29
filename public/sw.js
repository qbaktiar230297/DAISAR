// Service worker: оболочка приложения доступна офлайн; API и файлы пользователей никогда не кэшируются.
const CACHE = 'daisar-shell-v37';
const SHELL_FILES = [
  '/', '/js/boot.js', '/js/app.js', '/css/app.css', '/css/theme.css', '/css/fitness.css',
  '/css/vision.css', '/css/vacancies.css', '/css/minimal.css', '/css/midnight.css',
  '/css/workspace.css', '/css/entry-home.css', '/css/training-layout.css', '/css/work-area.css', '/css/aspan.css',
  '/fonts/onest-latin.woff2', '/fonts/onest-latin-ext.woff2', '/fonts/onest-cyrillic.woff2', '/fonts/onest-cyrillic-ext.woff2',
  '/fonts/geologica-latin.woff2', '/fonts/geologica-latin-ext.woff2', '/fonts/geologica-cyrillic.woff2', '/fonts/geologica-cyrillic-ext.woff2',
  '/img/favicon.png', '/img/mvd/cloth.webp', '/img/mvd/ministry.webp', '/img/photo/mountains.webp', '/img/photo/mountains_mask.png', '/img/photo/patch.webp', '/img/photo/medals.webp',
  '/img/photo/reception.webp', '/img/photo/duty.webp', '/img/photo/operator.webp', '/img/photo/lesson.webp', '/img/photo/traffic.webp', '/img/photo/radio.webp', '/img/photo/station.webp',
  '/img/photo/strength.webp', '/img/photo/plank.webp', '/img/photo/squat.webp', '/img/photo/pullup.webp', '/img/photo/circuit.webp',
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
    }).catch(() => caches.match(e.request, { ignoreSearch: true }).then((r) => r || caches.match('/')))
  );
});

// Service worker: оболочка приложения доступна офлайн; API и файлы пользователей никогда не кэшируются.
const CACHE = 'daisar-shell-v34';
const SHELL_FILES = [
  '/', '/js/app.js', '/css/app.css', '/css/theme.css', '/css/fitness.css',
  '/css/vision.css', '/css/vacancies.css', '/css/minimal.css', '/css/midnight.css',
  '/css/workspace.css', '/css/entry-home.css', '/css/training-layout.css', '/css/work-area.css', '/css/aspan.css',
  '/fonts/onest-latin.woff2', '/fonts/onest-latin-ext.woff2', '/fonts/onest-cyrillic.woff2', '/fonts/onest-cyrillic-ext.woff2',
  '/fonts/geologica-latin.woff2', '/fonts/geologica-latin-ext.woff2', '/fonts/geologica-cyrillic.woff2', '/fonts/geologica-cyrillic-ext.woff2',
  '/img/brand.webp', '/img/favicon.png', '/img/scene/steppe.webp', '/img/scene/steppe_mask.png', '/img/award/badge.webp', '/img/award/medal.webp', '/img/award/trophy.webp',
  '/img/art/tasks.webp', '/img/art/bell.webp', '/img/art/chart.webp', '/img/art/course.webp', '/img/art/folder.webp', '/img/art/certificate.webp', '/img/art/chat.webp', '/img/art/trophy.webp', '/img/art/briefcase.webp', '/img/art/question.webp',
  '/img/art/dumbbell.webp', '/img/art/pushup.webp', '/img/art/plank.webp', '/img/art/squat.webp', '/img/art/pullup.webp', '/img/art/loupe.webp',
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

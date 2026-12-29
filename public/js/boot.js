// Запуск приложения. Хостинг разрешает браузеру хранить файлы сайта годами, поэтому при новой версии обновляем их один раз и только потом стартуем.
// Там, где работает service worker, это не нужно: он сверяет каждый файл с сервером.
const version = new URL(import.meta.url).searchParams.get('v') ?? '', KEY = 'daisar-build';

async function refresh() {
  const known = await fetch('/js/app.js', { cache: 'only-if-cached', mode: 'same-origin' }).then(answer => answer.ok, () => false); // первый визит: обновлять нечего
  if (known) {
    const queue = await (await fetch(`/js/files.json?v=${version}`)).json(); let failed = 0;
    await Promise.all(Array.from({ length: 8 }, async () => { while (queue.length) { const answer = await fetch(queue.pop(), { cache: 'reload' }).catch(() => null); if (!answer?.ok) failed++; } }));
    if (failed) return;
  }
  localStorage.setItem(KEY, version);
}

try { if (version && !navigator.serviceWorker?.controller && localStorage.getItem(KEY) !== version) await refresh(); } catch { /* память браузера закрыта: запускаемся с тем, что есть */ }
await import('./app.js');

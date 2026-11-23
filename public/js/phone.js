// «Открыть на телефоне»: QR-код ссылки временного туннеля (start-phone.bat). Показывается только на компьютере.
import { get } from './api.js';
import { icon, esc, modal, toast } from './ui.js';

const onPhone = () => matchMedia('(pointer: coarse)').matches && innerWidth < 900;

export async function phoneLink() {
  if (onPhone() || location.hostname.endsWith('trycloudflare.com')) return null;
  try { const r = await get('/api/public-url'); return r.url ? r : null; } catch { return null; }
}

export function openPhoneQr({ url, qr }) {
  modal({
    title: 'Открыть на телефоне',
    html: `<div class="phone-qr">
      <div class="qr">${qr}</div>
      <ol class="small">
        <li>Откройте камеру телефона и наведите на QR-код.</li>
        <li>Нажмите на появившуюся ссылку.</li>
        <li>Войдите со своим логином и паролем.</li>
      </ol>
      <div class="inp mt12"><input readonly value="${esc(url)}" aria-label="Ссылка"><button type="button" class="end" data-copy aria-label="Скопировать">${icon('copy', 18)}</button></div>
      <p class="tiny muted mt8">Работает через мобильный интернет и любой Wi-Fi, пока на компьютере открыто окно start-phone.bat. Ссылку не публикуйте.</p>
    </div>`,
    buttons: [{ label: 'Готово', cls: 'primary' }],
    onMount: ({ body }) => {
      body.querySelector('[data-copy]').addEventListener('click', async () => {
        try { await navigator.clipboard.writeText(url); toast('Ссылка скопирована', 'ok'); } catch { body.querySelector('input').select(); }
      });
    },
  });
}

/** Кнопка в указанном контейнере, если туннель запущен. */
export async function mountPhoneButton(container, cls = 'btn ghost block') {
  const link = await phoneLink();
  if (!link || !container.isConnected) return;
  const b = document.createElement('button');
  b.type = 'button'; b.className = cls + ' phone-btn';
  b.innerHTML = `${icon('smartphone', 18)} <span>На телефон</span>`;
  b.addEventListener('click', async () => { const fresh = await phoneLink(); if (fresh) openPhoneQr(fresh); else { toast('Доступ с телефона выключен — запустите start-phone.bat', 'err'); b.remove(); } });
  container.appendChild(b);
}

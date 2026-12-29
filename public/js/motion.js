// Движение интерфейса: живые снимки, распознавание позы, бегущие числа, поворот наград и погон, связные переходы между разделами.
// Всё, что движется, уважает prefers-reduced-motion: тогда человек сразу видит конечное состояние.
import { livingPhoto } from './living-photo.js';

const calm = matchMedia('(prefers-reduced-motion: reduce)');
const LIVING = {
  mountains: { photo: '/img/photo/mountains.webp', mask: '/img/photo/mountains_mask.png', crop: [.6, .40] },
  almaty: { photo: '/img/photo/almaty.webp', mask: '/img/photo/almaty_mask.png', crop: [.5, .5] },
  astana: { photo: '/img/photo/astana.webp', mask: '/img/photo/astana_mask.png', water: true, crop: [.5, .55] },
};

/** Число набегает от нуля до своего значения; остальной текст («из 10», «%», запятая) не меняется. node — элемент или его текст. */
function countUp(node, time = 900) {
  const text = node.textContent, match = text.match(/\d+(?:,\d+)?/); if (!match || calm.matches) return;
  const target = Number(match[0].replace(',', '.')), digits = (match[0].split(',')[1] ?? '').length, began = performance.now(); if (!target) return;
  const write = value => { node.textContent = text.replace(match[0], value.toFixed(digits).replace('.', ',')); };
  const step = now => { if (!node.isConnected) return; const k = Math.min(1, (now - began) / time); if (k < 1) { write(target * (1 - (1 - k) ** 4)); requestAnimationFrame(step); } else node.textContent = text; };
  write(0); requestAnimationFrame(step);
}

const NUMBERS = '.as-stat > strong, .as-big > strong, .as-pic-pct > b, .as-id-nums dd, .as-award-types strong, .as-bar > dd, .as-profile-bar > b, .as-score .ring b';

/** Снимок «читается»: луч проходит по кадру, появляются суставы, линии и угол. */
function readPose(scan) {
  const degrees = scan.querySelector('[data-degrees]'); if (!scan.querySelector('.as-pose') || scan.classList.contains('is-read')) return;
  scan.classList.add('is-read'); if (calm.matches || !degrees) return;
  degrees.textContent = '0°'; setTimeout(() => { if (degrees.isConnected) { degrees.textContent = `${degrees.dataset.degrees}°`; countUp(degrees, 700); } }, 1250);
}

/** Живой показ упражнений: Three.js загружается, только когда блок появился на экране. До этого виден снимок. */
function showcase(host) {
  const view = host.querySelector('.as-showcase-view'), badge = host.querySelector('.as-demo-angle'), buttons = [...host.querySelectorAll('[data-demo]')]; let demo = null, wanted = buttons[0].dataset.demo, started = false;
  const start = async () => {
    if (started) return; started = true;
    try {
      const { mountDemo } = await import('./fitness/demo3d.js'); if (!host.isConnected) return;
      demo = await mountDemo(view, wanted, { onAngle: (label, value) => { badge.innerHTML = `${label} <b>${value}°</b>`; } });
      if (!host.isConnected) demo.dispose(); else { if (wanted !== buttons[0].dataset.demo) demo.choose(wanted); host.classList.add('is-live'); }
    } catch { host.classList.add('is-still'); }
  };
  host.addEventListener('click', event => { const button = event.target.closest('[data-demo]'); if (!button) return; wanted = button.dataset.demo; for (const item of buttons) item.setAttribute('aria-pressed', String(item === button)); if (demo) demo.choose(wanted); else start(); });
  const near = new IntersectionObserver(([entry]) => { if (entry.isIntersecting) { near.disconnect(); start(); } }, { rootMargin: '160px' }); near.observe(host);
}

/** Запускается один раз после показа страницы. */
export function enliven(root) {
  for (const host of root.querySelectorAll('[data-showcase]')) showcase(host);
  for (const host of root.querySelectorAll('[data-living]')) livingPhoto(host, LIVING[host.dataset.living]);
  const seen = new IntersectionObserver(entries => { for (const { isIntersecting, target } of entries) if (isIntersecting) { seen.unobserve(target); if (target.matches('.as-scan')) readPose(target); else countUp(target.childElementCount ? target.firstChild : target); } }, { threshold: .45 });
  for (const node of root.querySelectorAll(`${NUMBERS}, .as-scan:not(.on-hover)`)) seen.observe(node);
}
document.addEventListener('pointerover', event => {
  const card = event.target.closest?.('a, button, .as-card, .as-ex, article'); if (!card || card.contains(event.relatedTarget) || calm.matches || event.pointerType === 'touch') return;
  for (const scan of card.querySelectorAll('.as-scan.on-hover')) { scan.classList.remove('is-read'); void scan.offsetWidth; readPose(scan); }
});

// Погоны, нашивки и эмблема чуть поворачиваются за указателем, как предмет в руке
let tilted = null;
const settle = () => { if (tilted) { tilted.style.removeProperty('--rx'); tilted.style.removeProperty('--ry'); tilted = null; } };
document.addEventListener('pointermove', event => {
  if (calm.matches || event.pointerType === 'touch') return; const host = event.target.closest?.('[data-tilt]'); if (host !== tilted) settle(); if (!host) return;
  const box = host.getBoundingClientRect(); tilted = host; host.style.setProperty('--ry', `${((event.clientX - box.left) / box.width - .5) * 26}deg`); host.style.setProperty('--rx', `${(.5 - (event.clientY - box.top) / box.height) * 16}deg`);
}, { passive: true });
document.addEventListener('pointerleave', settle);
// Награда переворачивается обратной стороной
document.addEventListener('click', event => { const medal = event.target.closest?.('[data-flip]'); if (medal) medal.classList.toggle('is-back'); });

/**
 * Меняет страницу связным переходом: шапка и выбранный пункт меню перетекают на новые места.
 * Если данные грузятся дольше четверти секунды, переход пропускается и человек сразу видит заготовку страницы.
 */
export async function pageTransition(change) {
  if (!document.startViewTransition || calm.matches || document.hidden) return change();
  let failure; const view = document.startViewTransition(async () => { try { await change(); } catch (error) { failure = error; } });
  const late = setTimeout(() => view.skipTransition(), 260); view.ready.catch(() => {}); view.finished.catch(() => {});
  await view.updateCallbackDone.catch(() => {}); clearTimeout(late); if (failure) throw failure;
}

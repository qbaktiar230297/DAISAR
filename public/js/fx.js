// Визуальные компоненты темы v2: значки наград, кольца-метрики, конфетти, автоматические эффекты.
import { esc, icon } from './ui.js';

// значки наград — простые иконки (без иллюстраций)
const ART = { medal: 'medal', prize: 'trophy', badge: 'award', certificate: 'scroll-text' };

export function awardArt(type, size = '') {
  return icon(ART[type] || ART.medal, size || 32, 'art');
}

/** Кольцевой индикатор. pct 0..100; value/sub — подписи в центре. */
export function ring({ pct = 0, size = 120, stroke = 11, grad = 'gRing', value = null, sub = '' }) {
  const r = (size - stroke) / 2, c = 2 * Math.PI * r, off = c * (1 - Math.max(0, Math.min(100, pct)) / 100);
  return `<div class="ring" style="--rs:${size}px;width:${size}px;height:${size}px"><svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" aria-hidden="true">
    <circle class="trk" cx="${size / 2}" cy="${size / 2}" r="${r}" stroke-width="${stroke}"/>
    <circle class="bar" cx="${size / 2}" cy="${size / 2}" r="${r}" stroke="url(#${grad})" stroke-width="${stroke}" stroke-dasharray="${c.toFixed(2)}" stroke-dashoffset="${c.toFixed(2)}" data-off="${off.toFixed(2)}"/></svg>
    <div class="lbl"><div><b>${value ?? Math.round(pct)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</div></div></div>`;
}

export function greeting(name) {
  const h = new Date().getHours();
  const g = h < 5 ? 'Доброй ночи' : h < 12 ? 'Доброе утро' : h < 18 ? 'Добрый день' : 'Добрый вечер';
  return name ? `${g}, ${name}` : g;
}

/** Праздничные конфетти (отключаются при prefers-reduced-motion). */
export function confetti(count = 90) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const c = document.createElement('canvas'); c.id = 'confetti';
  c.width = innerWidth; c.height = innerHeight; document.body.appendChild(c);
  const g = c.getContext('2d'), colors = ['#f4c05a', '#3fd0ff', '#3a82ff', '#3ddba0', '#ff6b7a', '#9a78ff', '#fff'];
  const ps = Array.from({ length: count }, () => ({ x: c.width / 2 + (Math.random() - .5) * 120, y: c.height * .45, vx: (Math.random() - .5) * 13, vy: -Math.random() * 15 - 4, s: 5 + Math.random() * 6, r: Math.random() * 6, vr: (Math.random() - .5) * .4, col: colors[(Math.random() * colors.length) | 0] }));
  let t = 0;
  (function frame() {
    t++; g.clearRect(0, 0, c.width, c.height);
    for (const p of ps) { p.vy += .34; p.vx *= .995; p.x += p.vx; p.y += p.vy; p.r += p.vr; g.save(); g.translate(p.x, p.y); g.rotate(p.r); g.globalAlpha = Math.max(0, 1 - t / 120); g.fillStyle = p.col; g.fillRect(-p.s / 2, -p.s / 3, p.s, p.s * .6); g.restore(); }
    if (t < 120) requestAnimationFrame(frame); else c.remove();
  })();
}

// ---- Автоматические эффекты: появление блоков, заполнение шкал, счётчики ----
const RISE = '.page > *, .tiles > *, .col > *, .awards-grid > *, .desk-2 > *, .statuses > *, .notes-grid > *, .stat-row > *, .auth-inner > *';
const COUNT = '.num, .stat .v, .skill-card .pct, .bar .pct, .stat-row b, .ring .lbl b';
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

function countUp(el) {
  const node = [...el.childNodes].find(n => n.nodeType === 3 && /^\s*-?\d+([.,]\d+)?\s*$/.test(n.textContent));
  if (!node) return;
  const raw = node.textContent.trim(), dec = (raw.split(/[.,]/)[1] || '').length, to = parseFloat(raw.replace(',', '.'));
  if (!Number.isFinite(to) || reduced()) return;
  const t0 = performance.now(), dur = 1100;
  const step = (t) => {
    const k = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - k, 3);
    node.textContent = (to * e).toFixed(dec).replace('.', raw.includes(',') ? ',' : '.');
    if (k < 1) requestAnimationFrame(step); else node.textContent = raw;
  };
  node.textContent = (0).toFixed(dec);
  requestAnimationFrame(step);
}

export function enhance(root) {
  root.querySelectorAll(RISE).forEach((el) => {
    if (el.dataset.rise || el.classList.contains('hidden') || el.classList.contains('bubble') || el.classList.contains('skel')) return;
    el.dataset.rise = '1';
    const idx = [...el.parentElement.children].indexOf(el);
    el.style.setProperty('--i', Math.min(idx, 10)); el.classList.add('rise');
  });
  root.querySelectorAll('.progress > i').forEach((i) => {
    if (i.dataset.enh) return; i.dataset.enh = '1';
    const w = i.style.width; i.style.width = '0%';
    requestAnimationFrame(() => requestAnimationFrame(() => { i.style.width = w; }));
  });
  root.querySelectorAll('.ring .bar').forEach((b) => {
    if (b.dataset.enh) return; b.dataset.enh = '1';
    requestAnimationFrame(() => requestAnimationFrame(() => b.setAttribute('stroke-dashoffset', b.dataset.off)));
  });
  root.querySelectorAll(COUNT).forEach((el) => { if (el.dataset.enh) return; el.dataset.enh = '1'; countUp(el); });
}

/** Безопасная мини-разметка для ответов ИИ: сначала экранирование, затем **жирный**, `код`, списки, заголовки. */
export function mdLite(src) {
  const inline = (t) => t.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/`([^`]+)`/g, '<code>$1</code>');
  const out = []; let list = null;
  const close = () => { if (list) { out.push(`</${list}>`); list = null; } };
  for (const raw of esc(String(src || '')).split('\n')) {
    const line = raw.trim();
    let m;
    if (!line) { close(); continue; }
    if ((m = line.match(/^#{1,4}\s+(.*)$/))) { close(); out.push(`<h4>${inline(m[1])}</h4>`); continue; }
    if ((m = line.match(/^[-*\u2022]\s+(.*)$/))) { if (list !== 'ul') { close(); out.push('<ul>'); list = 'ul'; } out.push(`<li>${inline(m[1])}</li>`); continue; }
    if ((m = line.match(/^\d+[.)]\s+(.*)$/))) { if (list !== 'ol') { close(); out.push('<ol>'); list = 'ol'; } out.push(`<li>${inline(m[1])}</li>`); continue; }
    close(); out.push(`<p>${inline(line)}</p>`);
  }
  close();
  return out.join('');
}

/** График динамики результатов (проценты по попыткам) с порогами оценок. points: [{pct, created_at, display}] */
export function trendChart(points) {
  const W = 560, H = 190, L = 34, R = 12, T = 12, B = 26, w = W - L - R, h = H - T - B, n = points.length;
  const x = (i) => L + (n === 1 ? w / 2 : (w * i) / (n - 1)), y = (v) => T + h - (Math.max(0, Math.min(100, v)) / 100) * h;
  const line = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.pct).toFixed(1)}`).join(' ');
  const grid = [[90, 'отл.', '#3ddba0'], [70, 'хор.', '#5aa7ff'], [50, 'уд.', '#f4c05a']].map(([v, l, c]) => `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="${c}" stroke-opacity=".35" stroke-dasharray="4 5"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end" font-size="10" fill="${c}" opacity=".85">${l}</text>`).join('');
  const dates = points.map((p, i) => (n <= 6 || i % Math.ceil(n / 6) === 0 || i === n - 1) ? `<text x="${x(i)}" y="${H - 6}" text-anchor="middle" font-size="10.5" fill="#7f93b8">${new Date(p.created_at).toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit' })}</text>` : '').join('');
  const dots = points.map((p, i) => `<circle cx="${x(i)}" cy="${y(p.pct)}" r="4.5" fill="${p.pct >= 90 ? '#3ddba0' : p.pct >= 70 ? '#5aa7ff' : p.pct >= 50 ? '#f4c05a' : '#ff6b7a'}" stroke="#0b1a36" stroke-width="2"><title>${esc(p.display || '')} — ${p.pct}%</title></circle>`).join('');
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Динамика результатов"><defs><linearGradient id="trendFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3a82ff" stop-opacity=".35"/><stop offset="1" stop-color="#3a82ff" stop-opacity="0"/></linearGradient></defs>
    ${grid}<path d="${line} L${x(n - 1)},${T + h} L${x(0)},${T + h} Z" fill="url(#trendFill)"/><path class="line" d="${line}" fill="none" stroke="#5aa7ff" stroke-width="2.6" stroke-linejoin="round" style="color:#5aa7ff"/>${dots}${dates}</svg>`;
}

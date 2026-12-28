// Визуальные компоненты: иконки наград, индикаторы и графики.
import { esc, award, art } from './ui.js';

const AWARD_ART = { medal: 'medal', prize: 'trophy', badge: 'badge', certificate: 'certificate' };

/** Снимок награды. */
export const awardArt = type => (type === 'certificate' ? art('certificate', 'is-full') : award(AWARD_ART[type] || 'medal'));

/** Кольцевой индикатор. pct 0..100; value/sub — подписи в центре. */
export function ring({ pct = 0, size = 120, stroke = 8, value = null, sub = '' }) {
  const r = (size - stroke) / 2, c = 2 * Math.PI * r, off = c * (1 - Math.max(0, Math.min(100, pct)) / 100);
  return `<div class="ring" style="--rs:${size}px;width:${size}px;height:${size}px"><svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" aria-hidden="true">
    <circle class="trk" cx="${size / 2}" cy="${size / 2}" r="${r}" stroke-width="${stroke}"/>
    <circle class="bar" cx="${size / 2}" cy="${size / 2}" r="${r}" stroke="var(--blue)" stroke-width="${stroke}" stroke-dasharray="${c.toFixed(2)}" stroke-dashoffset="${off.toFixed(2)}"/></svg>
    <div class="lbl"><div><b>${value ?? Math.round(pct)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</div></div></div>`;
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

/** Проценты по попыткам в том порядке, в котором их передал экран. */
export function trendChart(points) {
  const width = 560, height = 208, left = 38, right = 22, top = 16, bottom = 36;
  const innerWidth = width - left - right, innerHeight = height - top - bottom;
  const x = index => left + (points.length === 1 ? innerWidth / 2 : innerWidth * index / Math.max(1, points.length - 1));
  const y = value => top + innerHeight * (1 - Math.max(0, Math.min(100, Number(value) || 0)) / 100);
  const series = points.map((point, index) => `${index ? 'L' : 'M'}${x(index).toFixed(1)},${y(point.pct).toFixed(1)}`).join(' ');
  const grid = [0, 25, 50, 75, 100].map(value => `<line x1="${left}" x2="${width - right}" y1="${y(value)}" y2="${y(value)}" stroke="var(--line2)"/><text x="${left - 8}" y="${y(value) + 4}" text-anchor="end" font-size="11" fill="var(--dim)">${value}</text>`).join('');
  const date = value => new Date(value).toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit' });
  const stride = Math.ceil(points.length / 5);
  const labels = points.map((point, index) => points.length < 6 || index % stride === 0 || index === points.length - 1
    ? `<text x="${x(index)}" y="${height - 12}" text-anchor="middle" font-size="11" fill="var(--dim)">${esc(date(point.created_at))}</text>` : '').join('');
  const dots = points.map((point, index) => `<circle cx="${x(index)}" cy="${y(point.pct)}" r="4" fill="var(--blue)" stroke="var(--surface)" stroke-width="1.5"><title>${esc(point.display)} · ${esc(point.pct)}%</title></circle>`).join('');
  const last = points.at(-1);
  const summary = last ? `Динамика в процентах. Последняя попытка ${date(last.created_at)}, ${last.pct}%` : 'Нет данных';
  return `<svg class="chart" viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(summary)}">${grid}<path d="${series}" fill="none" stroke="var(--blue)" stroke-width="2" stroke-linejoin="round"/>${dots}${labels}</svg>`;
}

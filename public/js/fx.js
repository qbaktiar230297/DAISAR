// Визуальные компоненты: иконки наград, индикаторы и графики.
import { esc, glyph } from './ui.js';
import { awardImg, awardOf } from './insignia.js';

const AWARD_GLYPH = { medal: 'medal', prize: 'trophy', badge: 'badge', certificate: 'certificate' };

/** Награда из справочника показывается настоящим рисунком, остальные — значком своего вида: чужую медаль не подставляем. */
export const awardArt = (type, title = '') => { const known = awardOf(title); return known ? awardImg(known.id) : glyph(AWARD_GLYPH[type] ?? 'medal', 'award-glyph', 40); };

/** Кольцевой индикатор. pct 0..100; value/sub — подписи в центре. */
export function ring({ pct = 0, size = 120, stroke = 8, value = null, sub = '' }) {
  const r = (size - stroke) / 2, c = 2 * Math.PI * r, off = c * (1 - Math.max(0, Math.min(100, pct)) / 100);
  return `<div class="ring" style="--rs:${size}px;width:${size}px;height:${size}px"><svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" aria-hidden="true">
    <circle class="trk" cx="${size / 2}" cy="${size / 2}" r="${r}" stroke-width="${stroke}"/>
    <circle class="bar" cx="${size / 2}" cy="${size / 2}" r="${r}" stroke="var(--blue)" stroke-width="${stroke}" stroke-dasharray="${c.toFixed(2)}" stroke-dashoffset="${off.toFixed(2)}"/></svg>
    <div class="lbl"><div><b>${value ?? Math.round(pct)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</div></div></div>`;
}

/**
 * Шкала из делений: сколько повторов из норматива уже сделано. Деления зажигаются по одному (setDial в том же файле).
 * inner — то, что стоит в центре: кнопка счётчика или секундомер.
 */
export function dial(share, parts, inner) {
  const n = Math.max(1, Math.min(60, Math.round(parts))), gap = n > 1 ? .2 : 0, id = `dial-${Math.random().toString(36).slice(2, 8)}`;
  const track = cls => `<circle class="${cls}" cx="150" cy="150" r="132" pathLength="${n}" stroke-dasharray="${1 - gap} ${gap}" stroke-dashoffset="${-gap / 2}"/>`;
  return `<div class="as-dial" style="--share:${Math.max(0, Math.min(1, share))}"><svg viewBox="0 0 300 300" aria-hidden="true"><defs><mask id="${id}"><circle class="as-dial-mask" cx="150" cy="150" r="132" pathLength="1"/></mask></defs>${track('as-dial-track')}<g mask="url(#${id})">${track('as-dial-fill')}</g></svg><div class="as-dial-in">${inner}</div></div>`;
}
export function setDial(root, share) {
  const el = root.querySelector('.as-dial'); if (!el) return;
  el.style.setProperty('--share', Math.max(0, Math.min(1, share))); el.classList.toggle('is-full', share >= 1);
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

/** Линия по точкам: рисуется слева направо при появлении. values — числа точек, marks — деления шкалы. */
let chartSequence = 0;
function lineChart(points, values, { low, high, marks, summary, title }) {
  const width = 380, height = 236, left = 36, right = 20, top = 34, bottom = 34, id = `chart-${++chartSequence}`;
  const innerWidth = width - left - right, innerHeight = height - top - bottom;
  const x = index => left + (points.length === 1 ? innerWidth / 2 : innerWidth * index / Math.max(1, points.length - 1));
  const y = value => top + innerHeight * (1 - (value - low) / (high - low));
  const at = values.map((value, index) => [x(index), y(value)]);
  const line = at.map(([px, py], index) => { if (!index) return `M${px.toFixed(1)},${py.toFixed(1)}`; const [qx, qy] = at[index - 1], k = (px - qx) * .42; return `C${(qx + k).toFixed(1)},${qy.toFixed(1)} ${(px - k).toFixed(1)},${py.toFixed(1)} ${px.toFixed(1)},${py.toFixed(1)}`; }).join(' ');
  const grid = marks.map(value => `<line x1="${left}" x2="${width - right}" y1="${y(value)}" y2="${y(value)}" stroke="var(--line)"/><text x="${left - 10}" y="${y(value) + 4}" text-anchor="end" font-size="13.5" fill="var(--ink-3)">${value}</text>`).join('');
  const stride = Math.ceil(points.length / 5);
  const labels = points.map((point, index) => points.length < 6 || (index % stride === 0 && points.length - 1 - index >= stride / 2) || index === points.length - 1
    ? `<text x="${x(index)}" y="${height - 10}" text-anchor="${points.length > 1 && index === points.length - 1 ? 'end' : points.length > 1 && !index ? 'start' : 'middle'}" font-size="13" fill="var(--ink-3)">${esc(chartDate(point.created_at))}</text>` : '').join('');
  const dots = at.map(([px, py], index) => `<circle class="as-chart-dot" cx="${px}" cy="${py}" r="${index === at.length - 1 ? 7 : 5}" style="--d:${(.25 + index / Math.max(1, at.length - 1) * .75).toFixed(2)}s"><title>${esc(title(points[index]))}</title></circle>`).join('');
  const last = points.at(-1), [lx, ly] = at.at(-1) ?? [0, 0];
  return `<svg class="chart as-chart" viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(summary)}"><defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--sky)" stop-opacity=".24"/><stop offset="1" stop-color="var(--sky)" stop-opacity="0"/></linearGradient></defs>${grid}
    ${at.length > 1 ? `<path class="as-chart-area" d="${line} L${lx.toFixed(1)},${y(low)} L${at[0][0].toFixed(1)},${y(low)} Z" fill="url(#${id})"/><path class="as-chart-line" d="${line}" pathLength="1"/>` : ''}${dots}${last ? `<text class="as-chart-last" x="${Math.min(lx, width - right - 4)}" y="${ly - 16}" text-anchor="end">${esc(last.display)}</text>` : ''}${labels}</svg>`;
}
const chartDate = value => new Date(value).toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit' });
const scaleMarks = (low, high, step) => Array.from({ length: Math.floor((high - low) / step + 1e-9) + 1 }, (_, index) => low + index * step);

/** Проценты по попыткам в том порядке, в котором их передал экран. */
export function trendChart(points) {
  const values = points.map(point => Math.max(0, Math.min(100, Number(point.pct) || 0)));
  const low = Math.max(0, Math.floor((Math.min(...values, 100) - 12) / 25) * 25), high = 100; // шкала начинается ближе к результатам, чтобы изменение было видно
  const last = points.at(-1);
  return lineChart(points, values, {
    low, high, marks: scaleMarks(low, high, high - low > 50 ? 25 : high - low > 25 ? 10 : 5), title: point => `${point.display} · ${point.pct}%`,
    summary: last ? `Динамика в процентах. Последняя попытка ${chartDate(last.created_at)}, ${last.pct}%` : 'Нет данных',
  });
}

/** Результаты в своих единицах: [{ value, display, created_at }]. */
export function valueChart(points) {
  if (!points.length) return '';
  const values = points.map(point => Number(point.value) || 0), top = Math.max(...values), bottom = Math.min(...values);
  const span = Math.max(4, top - (bottom > top * .5 ? bottom : 0)), step = [1, 2, 5, 10, 20, 25, 50, 100, 200, 500].find(size => span / size <= 4) ?? 1000;
  const low = Math.max(0, Math.floor((bottom > top * .5 ? bottom - span * .4 : 0) / step) * step), high = Math.max(low + step * 2, Math.ceil(top / step) * step), last = points.at(-1);
  return lineChart(points, values, { low, high, marks: scaleMarks(low, high, step), title: point => `${point.display} · ${chartDate(point.created_at)}`, summary: `Лучший подход по дням. ${chartDate(last.created_at)}: ${last.display}` });
}

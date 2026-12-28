// Суставы спортсменов на снимках из public/img/art. Их нашла та же модель MediaPipe, что считает повторы на тренировке.
// Координаты в поле 1000×667; angle — три сустава и угол между ними в градусах.
const POSES = {
  pushup: { points: [[148, 294], [258, 313], [397, 360], [320, 445], [501, 341], [689, 337], [871, 345], [862, 427]], lines: [[1, 2], [2, 3], [1, 4], [4, 5], [5, 6], [6, 7], [0, 1]], angle: [1, 2, 3, 67] },
  plank: { points: [[250, 276], [362, 293], [394, 412], [386, 524], [583, 307], [739, 364], [894, 421], [870, 486]], lines: [[1, 2], [2, 3], [1, 4], [4, 5], [5, 6], [6, 7], [0, 1]], angle: [1, 4, 6, 163] },
  squat: { points: [[597, 194], [552, 213], [436, 194], [613, 398], [617, 427], [650, 586], [636, 640], [457, 200], [380, 208], [301, 192], [528, 404], [381, 418], [442, 565], [368, 604]], lines: [[0, 1], [1, 2], [0, 3], [3, 4], [4, 5], [5, 6], [7, 8], [8, 9], [7, 10], [10, 11], [11, 12], [12, 13], [0, 7], [3, 10]], angle: [10, 11, 12, 73] },
  pullup: { points: [[765, 223], [897, 328], [885, 174], [768, 532], [547, 223], [426, 312], [450, 167], [634, 535]], lines: [[0, 1], [1, 2], [0, 3], [4, 5], [5, 6], [4, 7], [0, 4], [3, 7]], angle: [0, 1, 2, 47] },
  pushup_up: { points: [[308, 247], [426, 280], [445, 418], [434, 542], [639, 326], [775, 386], [902, 437], [896, 508]], lines: [[1, 2], [2, 3], [1, 4], [4, 5], [5, 6], [6, 7], [0, 1]], angle: [1, 2, 3, 167] },
};

const near = (from, to, length) => { const d = Math.hypot(to[0] - from[0], to[1] - from[1]) || 1; return [from[0] + (to[0] - from[0]) / d * length, from[1] + (to[1] - from[1]) / d * length]; };

/** Рисунок поверх снимка: точки, линии тела и угол, как их видит камера. */
export function poseOverlay(name) {
  const pose = POSES[name]; if (!pose) return '';
  const { points, lines, angle: [a, b, c, degrees] } = pose, delay = x => `--d:${(x / 1000 * .85).toFixed(2)}s`;
  const from = near(points[b], points[a], 46), to = near(points[b], points[c], 46), cross = (from[0] - points[b][0]) * (to[1] - points[b][1]) - (from[1] - points[b][1]) * (to[0] - points[b][0]);
  const middle = [(from[0] + to[0]) / 2 - points[b][0], (from[1] + to[1]) / 2 - points[b][1]], k = Math.hypot(...middle) || 1, tag = Math.hypot(...middle) < 14 ? [points[b][0], points[b][1] - 86] : [points[b][0] + middle[0] / k * 104, points[b][1] + middle[1] / k * 92];
  return `<svg class="as-pose" viewBox="0 0 1000 667" preserveAspectRatio="xMidYMid slice" aria-hidden="true">${lines.map(([i, j]) => { const [p, q] = points[i][0] <= points[j][0] ? [points[i], points[j]] : [points[j], points[i]]; return `<line x1="${p[0]}" y1="${p[1]}" x2="${q[0]}" y2="${q[1]}" pathLength="1" style="${delay(p[0])}"/>`; }).join('')}
    ${points.map(([x, y], i) => `<circle cx="${x}" cy="${y}" r="${i === b ? 11 : 7}" style="${delay(x)}" ${i === b ? 'class="is-key"' : ''}/>`).join('')}
    <path d="M${from.map(Math.round).join(' ')}A46 46 0 0 ${cross > 0 ? 1 : 0} ${to.map(Math.round).join(' ')}" pathLength="1"/>
    <g class="as-pose-tag" transform="translate(${tag.map(Math.round).join(' ')})"><rect x="-52" y="-27" width="104" height="54" rx="12"/><text y="11" text-anchor="middle" data-degrees="${degrees}">${degrees}°</text></g></svg>`;
}
export const hasPose = name => Object.hasOwn(POSES, name);

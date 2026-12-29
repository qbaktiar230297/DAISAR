// Геометрия для AI-тренировок: чистые функции без обращения к DOM (запускаются и в браузере, и в Node-тестах).
// Точка — { x, y, z? }. Для изображения x уже умножен на соотношение сторон кадра (см. pose.js), поэтому углы не искажаются.

export const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
export const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a, b, k) => a + (b - a) * k;
const RAD = 180 / Math.PI;

const validPoint = (p) => !!p && isNum(p.x) && isNum(p.y);

/** Расстояние между точками (по z — только если она есть у обеих). null, если данные некорректны. */
export function distance(a, b) {
  if (!validPoint(a) || !validPoint(b)) return null;
  const dz = isNum(a.z) && isNum(b.z) ? a.z - b.z : 0;
  return Math.hypot(a.x - b.x, a.y - b.y, dz);
}

/** Расстояние, делённое на масштаб (например, длину торса): не зависит от удаления человека от камеры. */
export function normalizedDistance(a, b, scale) {
  const d = distance(a, b);
  if (d === null || !isNum(scale) || scale < 1e-6) return null;
  return d / scale;
}

/**
 * Угол ABC в градусах (0..180) при вершине B. 3D, если у всех трёх точек есть z; иначе 2D.
 * Возвращает null при совпадающих точках, NaN и пустых данных.
 */
export function calculateAngle(a, b, c, use3d = false) {
  if (!validPoint(a) || !validPoint(b) || !validPoint(c)) return null;
  const z3 = use3d && isNum(a.z) && isNum(b.z) && isNum(c.z);
  const v1 = [a.x - b.x, a.y - b.y, z3 ? a.z - b.z : 0];
  const v2 = [c.x - b.x, c.y - b.y, z3 ? c.z - b.z : 0];
  const n1 = Math.hypot(...v1), n2 = Math.hypot(...v2);
  if (n1 < 1e-9 || n2 < 1e-9) return null;
  const cos = clamp((v1[0] * v2[0] + v1[1] * v2[1] + v1[2] * v2[2]) / (n1 * n2), -1, 1);
  return Math.acos(cos) * RAD;
}

/** Угол отрезка from→to к вертикали (0° — строго вверх/вниз, 90° — горизонталь). В координатах изображения (y вниз). */
export function inclinationFromVertical(from, to) {
  if (!validPoint(from) || !validPoint(to)) return null;
  const dx = Math.abs(to.x - from.x), dy = Math.abs(to.y - from.y);
  if (dx + dy < 1e-9) return null;
  return Math.atan2(dx, dy) * RAD;
}

/** Угол подъёма отрезка base→top над горизонталью, со знаком: >0 если top выше base (y вниз). */
export function elevationAngle(base, top) {
  if (!validPoint(base) || !validPoint(top)) return null;
  const dx = Math.abs(top.x - base.x), up = base.y - top.y;
  if (Math.abs(dx) + Math.abs(up) < 1e-9) return null;
  return Math.atan2(up, dx) * RAD;
}

/**
 * Выравнивание корпуса плечо–таз–лодыжка: угол в тазу (180° — прямая линия) и отклонение таза от линии
 * плечо–лодыжка в долях длины тела (>0 — таз ниже линии: провисание; <0 — выше: «домик»).
 */
export function calculateBodyAlignment(shoulder, hip, ankle) {
  const angle = calculateAngle(shoulder, hip, ankle);
  const len = distance(shoulder, ankle);
  if (angle === null || len === null || len < 1e-6) return null;
  // отклонение таза от прямой плечо–лодыжка (знаковое расстояние по нормали), нормаль направлена вниз экрана
  const dx = ankle.x - shoulder.x, dy = ankle.y - shoulder.y;
  let cross = ((hip.x - shoulder.x) * dy - (hip.y - shoulder.y) * dx) / len;
  const downward = dx >= 0 ? -1 : 1; // знак нормали так, чтобы «вниз по экрану» было положительным
  cross *= downward;
  return { angle, deviation: cross / len };
}

/** Диапазон движения по набору значений. */
export function calculateRangeOfMotion(values) {
  let min = Infinity, max = -Infinity, n = 0;
  for (const v of values || []) { if (!isNum(v)) continue; n++; if (v < min) min = v; if (v > max) max = v; }
  return n ? { min, max, range: max - min, n } : { min: null, max: null, range: 0, n: 0 };
}

export function median(values) {
  const a = (values || []).filter(isNum).sort((x, y) => x - y);
  if (!a.length) return null;
  const m = a.length >> 1;
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}

export const mean = (values) => {
  const a = (values || []).filter(isNum);
  return a.length ? a.reduce((s, v) => s + v, 0) / a.length : null;
};

export const midpoint = (a, b) => (validPoint(a) && validPoint(b) ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: isNum(a.z) && isNum(b.z) ? (a.z + b.z) / 2 : undefined } : null);

/** Скользящее окно значений с отметками времени (для оценки раскачивания и устойчивости). */
export class TimeWindow {
  constructor(ms) { this.ms = ms; this.items = []; }
  push(t, v) { if (!isNum(v)) return; this.items.push([t, v]); while (this.items.length && t - this.items[0][0] > this.ms) this.items.shift(); }
  clear() { this.items.length = 0; }
  get values() { return this.items.map(i => i[1]); }
  get span() { return this.items.length > 1 ? this.items[this.items.length - 1][0] - this.items[0][0] : 0; }
  /** Размах. trim — какую долю крайних значений отбросить с каждой стороны, чтобы его не раздували одиночные сбойные кадры. */
  range(trim = 0) { const list = this.values.sort((a, b) => a - b), cut = Math.floor(list.length * trim); return list.length ? list[list.length - 1 - cut] - list[cut] : 0; }
  get length() { return this.items.length; }
}

/** Квадратичная модель из scripts/train-*.py: веса и границы признаков записаны числами, библиотеки не нужны. */
export function quadratic({ mean: center, scale, low, high, bias, terms }, values) {
  const z = values.map((v, i) => (clamp(v, low[i], high[i]) - center[i]) / scale[i]);
  return terms.reduce((sum, [a, b, weight]) => sum + (weight === undefined ? b * z[a] : weight * z[a] * z[b]), bias);
}

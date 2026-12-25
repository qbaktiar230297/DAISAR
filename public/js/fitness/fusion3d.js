// Единая 3D-поза по нескольким откалиброванным камерам: кадры приводятся к одному моменту времени,
// каждый сустав находится пересечением лучей (взвешенная триангуляция). Координаты — метры, Y вверх, пол = 0.
import { LM } from './pose.js';

export const JOINTS = [0, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32];
const TIMING_JOINTS = [11, 12, 13, 14, 15, 16, 23, 24, 25, 26];
const MIN_VISIBILITY = 0.5;
const MIN_JOINTS = 8;
const MAX_ERROR = 0.04;       // расхождение лучей, радианы: 4 см на метр расстояния до камеры
const MIN_PARALLAX = 0.07;    // лучи почти параллельны — глубину определить нельзя
const LIVE_MS = 600;          // камера без новых кадров дольше этого не участвует
const MAX_GAP_MS = 400;       // между более редкими кадрами положение не интерполируется
const HOLD_MS = 120;
const LAG_EVERY_MS = 2000, LAG_WINDOW_MS = 2400, LAG_STEP_MS = 40, LAG_LIMIT_MS = 400;

const numbers = (list, size) => Array.isArray(list) && list.length === size && list.every(Number.isFinite);
const matrix = value => Array.isArray(value) && value.length === 3 && value.every(row => numbers(row, 3));
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Проверяет файл camera-bridge/calibrate.py. Возвращает Map: имя потока → камера. */
export function parseCalibration(data) {
  const cameras = new Map();
  for (const [id, cam] of Object.entries(data?.cameras ?? {})) {
    const { width, height, K, R, t } = cam ?? {};
    const dist = cam?.dist ?? [0, 0, 0, 0, 0];
    const valid = width > 0 && height > 0 && matrix(K) && matrix(R) && numbers(t, 3) && numbers(dist, 5) && K[0][0] > 0 && K[1][1] > 0
      && R.every((row, i) => R.every((other, j) => Math.abs(dot(row, other) - (i === j ? 1 : 0)) < 0.01));
    if (!valid) throw new Error(`Калибровка камеры «${id}» повреждена. Выполните калибровку заново.`);
    cameras.set(id, { id, width, height, fx: K[0][0], fy: K[1][1], cx: K[0][2], cy: K[1][2], dist, R, t });
  }
  if (cameras.size < 2) throw new Error('В файле калибровки нужны хотя бы две камеры.');
  return cameras;
}

const distort = ([k1, k2, p1, p2, k3], x, y) => {
  const r2 = x * x + y * y, radial = 1 + r2 * (k1 + r2 * (k2 + r2 * k3));
  return [x * radial + 2 * p1 * x * y + p2 * (r2 + 2 * x * x), y * radial + p1 * (r2 + 2 * y * y) + 2 * p2 * x * y];
};
/** Точка кадра (0..1) → направление луча камеры без искажений объектива. */
function toRay(cam, x, y) {
  const u = (x * cam.width - cam.cx) / cam.fx, v = (y * cam.height - cam.cy) / cam.fy;
  let a = u, b = v;
  for (let i = 0; i < 6; i++) { const [dx, dy] = distort(cam.dist, a, b); a += u - dx; b += v - dy; }
  return [a, b];
}
const inCamera = (cam, p) => cam.R.map((row, i) => dot(row, p) + cam.t[i]);
/** 3D-точка → кадр камеры (0..1). null, если точка позади камеры. */
export function projectPoint(cam, point) {
  const [x, y, z] = inCamera(cam, [point.x, point.y, point.z]);
  if (z <= 0) return null;
  const [u, v] = distort(cam.dist, x / z, y / z);
  return { x: (u * cam.fx + cam.cx) / cam.width, y: (v * cam.fy + cam.cy) / cam.height };
}
/** Где стоит камера в общих координатах. */
export const cameraPosition = cam => [0, 1, 2].map(i => -(cam.R[0][i] * cam.t[0] + cam.R[1][i] * cam.t[1] + cam.R[2][i] * cam.t[2]));

function solve(rays) {
  let weights = rays.map(ray => ray.weight), point = null;
  for (let pass = 0; pass < 2; pass++) {
    const m = [0, 0, 0, 0, 0, 0], b = [0, 0, 0]; // симметричная матрица 3×3: xx xy xz yy yz zz
    rays.forEach(({ cam, ray }, index) => {
      for (const axis of [0, 1]) {
        const w = weights[index], row = [0, 1, 2].map(i => ray[axis] * cam.R[2][i] - cam.R[axis][i]);
        const right = cam.t[axis] - ray[axis] * cam.t[2];
        m[0] += w * row[0] * row[0]; m[1] += w * row[0] * row[1]; m[2] += w * row[0] * row[2];
        m[3] += w * row[1] * row[1]; m[4] += w * row[1] * row[2]; m[5] += w * row[2] * row[2];
        for (let i = 0; i < 3; i++) b[i] += w * row[i] * right;
      }
    });
    const c0 = m[3] * m[5] - m[4] * m[4], c1 = m[2] * m[4] - m[1] * m[5], c2 = m[1] * m[4] - m[2] * m[3];
    const det = m[0] * c0 + m[1] * c1 + m[2] * c2;
    if (!(Math.abs(det) > 1e-12)) return null;
    point = [
      (c0 * b[0] + c1 * b[1] + c2 * b[2]) / det,
      (c1 * b[0] + (m[0] * m[5] - m[2] * m[2]) * b[1] + (m[1] * m[2] - m[0] * m[4]) * b[2]) / det,
      (c2 * b[0] + (m[1] * m[2] - m[0] * m[4]) * b[1] + (m[0] * m[3] - m[1] * m[1]) * b[2]) / det,
    ];
    const depths = rays.map(({ cam }) => inCamera(cam, point)[2]);
    if (depths.some(depth => depth < 0.1)) return null;
    weights = rays.map((ray, i) => ray.weight / depths[i] ** 2); // ошибка в кадре, а не в метрах
  }
  let error = 0, metres = 0;
  for (const { cam, ray } of rays) {
    const [x, y, z] = inCamera(cam, point), miss = Math.hypot(x / z - ray[0], y / z - ray[1]);
    error += miss / rays.length; metres += miss * z / rays.length;
  }
  return { point, error, metres };
}
function parallax(rays) {
  const directions = rays.map(({ cam, ray }) => {
    const local = [...ray, 1], d = [0, 1, 2].map(i => cam.R[0][i] * local[0] + cam.R[1][i] * local[1] + cam.R[2][i] * local[2]);
    const size = Math.hypot(...d); return d.map(value => value / size);
  });
  let best = 0;
  for (let i = 0; i < rays.length; i++) for (let j = 0; j < i; j++) best = Math.max(best, Math.acos(Math.min(1, dot(directions[i], directions[j]))));
  return best;
}

/** observations: [{ cam, x, y, v }]. Камера, которая резко расходится с остальными, отбрасывается. */
export function triangulate(observations) {
  const rays = observations.map(({ cam, x, y, v = 1 }) => ({ cam, ray: toRay(cam, x, y), weight: v }));
  const attempt = list => {
    if (list.length < 2 || parallax(list) < MIN_PARALLAX) return null;
    const result = solve(list);
    return result && { ...result, used: list };
  };
  let best = attempt(rays);
  if (rays.length > 2 && !(best?.error <= MAX_ERROR)) {
    for (const skipped of rays) {
      const next = attempt(rays.filter(ray => ray !== skipped));
      if (next && (!best || next.error < best.error)) best = next;
    }
  }
  if (!best || best.error > MAX_ERROR) return null;
  const [x, y, z] = best.point;
  return { x, y, z, v: Math.min(1, best.used.reduce((sum, ray) => sum + ray.weight, 0) / best.used.length), error: best.metres, cameras: best.used.map(ray => ray.cam.id) };
}

/** Последние кадры одной камеры; положение суставов можно узнать на любой момент между ними. */
export class FrameBuffer {
  constructor(keepMs = 4000) { this.keepMs = keepMs; this.frames = []; }
  push({ t, lm }) {
    if (this.frames.length && t <= this.last.t) return;
    this.frames.push({ t, lm });
    while (t - this.frames[0].t > this.keepMs) this.frames.shift();
  }
  get last() { return this.frames.at(-1); }
  at(t) {
    let i = this.frames.length - 1;
    if (i < 0) return null;
    if (t >= this.frames[i].t) return t - this.frames[i].t <= HOLD_MS ? this.frames[i].lm : null;
    while (i > 0 && this.frames[i - 1].t > t) i--;
    const a = this.frames[i - 1], b = this.frames[i];
    if (!a?.lm || !b.lm || b.t - a.t > MAX_GAP_MS) return null;
    const k = (t - a.t) / (b.t - a.t);
    return a.lm.map((p, j) => { const q = b.lm[j]; return p && q ? { x: p.x + (q.x - p.x) * k, y: p.y + (q.y - p.y) * k, v: Math.min(p.v, q.v) } : null; });
  }
}

export class PoseFusion {
  constructor(cameras) { this.cameras = cameras; this.reset(); }
  reset() { this.buffers = new Map(); this.lags = new Map(); this.lastT = -Infinity; this.lagAt = -Infinity; }

  /** Новый кадр камеры. Возвращает 3D-позу, когда на общий момент времени хватает данных двух камер. */
  push(id, frame) {
    if (!this.cameras.has(id)) return null;
    if (!this.buffers.has(id)) this.buffers.set(id, new FrameBuffer());
    this.buffers.get(id).push(frame);
    const live = [...this.buffers].filter(([, buffer]) => buffer.last.lm && frame.t - buffer.last.t < LIVE_MS).map(([key]) => key);
    if (live.length < 2) return null;
    const t = Math.min(...live.map(key => this.buffers.get(key).last.t - this.lag(key)));
    if (t <= this.lastT) return null;
    this.lastT = t;
    if (t - this.lagAt > LAG_EVERY_MS) { this.lagAt = t; this.alignTime(live, t); }
    return this.fuse(live, t);
  }
  lag(id) { return this.lags.get(id) ?? 0; }

  fuse(ids, t) {
    const views = ids.map(id => ({ cam: this.cameras.get(id), lm: this.buffers.get(id).at(t + this.lag(id)) })).filter(view => view.lm);
    if (views.length < 2) return null;
    const points = Array(33).fill(null), used = new Set();
    let found = 0, error = 0;
    for (const joint of JOINTS) {
      const seen = views.filter(({ lm }) => lm[joint]?.v >= MIN_VISIBILITY).map(({ cam, lm }) => ({ cam, ...lm[joint] }));
      const point = seen.length > 1 ? triangulate(seen) : null;
      if (!point) continue;
      points[joint] = point; found++; error += point.error;
      point.cameras.forEach(id => used.add(id));
    }
    return found >= MIN_JOINTS ? { t, points, cameras: [...used], error: error / found } : null;
  }

  /** Видео камер приходит с разной задержкой. Ищем сдвиг, при котором движение с разных камер сходится точнее всего. */
  alignTime(ids, now) {
    const [reference, ...others] = ids;
    for (const id of others) {
      const miss = lag => {
        let sum = 0, count = 0;
        for (let t = now - LAG_WINDOW_MS; t <= now - LAG_LIMIT_MS; t += 160) {
          const a = this.buffers.get(reference).at(t + this.lag(reference)), b = this.buffers.get(id).at(t + lag);
          if (!a || !b) continue;
          for (const joint of TIMING_JOINTS) {
            if (!(a[joint]?.v >= MIN_VISIBILITY && b[joint]?.v >= MIN_VISIBILITY)) continue;
            const rays = [[reference, a], [id, b]].map(([key, lm]) => ({ cam: this.cameras.get(key), ray: toRay(this.cameras.get(key), lm[joint].x, lm[joint].y), weight: 1 }));
            const result = solve(rays);
            if (result) { sum += Math.min(result.error, 0.1); count++; }
          }
        }
        return count >= 40 ? sum / count : Infinity;
      };
      const current = this.lag(id), base = miss(current);
      let best = current, least = base * 0.85; // меньший выигрыш — шум, сдвиг не трогаем
      for (let lag = -LAG_LIMIT_MS; lag <= LAG_LIMIT_MS; lag += LAG_STEP_MS) { const value = miss(lag); if (value < least) { least = value; best = lag; } }
      this.lags.set(id, best);
    }
  }
}

const VIEW_METRES = 3.2;
/** 3D-поза → кадр виртуальной камеры с идеального ракурса: его понимают те же анализаторы упражнений. */
export function virtualFrame({ t, points }, exercise) {
  const middle = (a, b) => points[a] && points[b] ? { x: (points[a].x + points[b].x) / 2, z: (points[a].z + points[b].z) / 2 } : points[a] ?? points[b];
  const [left, right] = points[LM.L_SHOULDER] && points[LM.R_SHOULDER] ? [points[LM.L_SHOULDER], points[LM.R_SHOULDER]] : [points[LM.L_HIP], points[LM.R_HIP]];
  const centre = middle(LM.L_HIP, LM.R_HIP) ?? middle(LM.L_SHOULDER, LM.R_SHOULDER);
  if (!left || !right || !centre) return { t, aspect: 1, candidates: 0, lm: null, world: null };
  const size = Math.hypot(right.x - left.x, right.z - left.z) || 1;
  const across = { x: (right.x - left.x) / size, z: (right.z - left.z) / size };
  const axis = exercise === 'pullups' ? across : { x: across.z, z: -across.x }; // подтягивания — спереди, остальное — сбоку
  const lm = points.map(p => p
    ? { x: 0.5 + ((p.x - centre.x) * axis.x + (p.z - centre.z) * axis.z) / VIEW_METRES, y: 1 - (p.y + 0.2) / VIEW_METRES, z: 0, v: p.v }
    : { x: 0.5, y: 0.5, z: 0, v: 0 });
  return { t, aspect: 1, candidates: 1, lm, world: points.map(p => p ? { x: p.x, y: -p.y, z: p.z, v: p.v } : { x: 0, y: 0, z: 0, v: 0 }) };
}

/** Без калибровки: приблизительная 3D-поза, которую модель оценивает по одной камере. */
export function singleCameraPose({ t, world }) {
  if (!world) return null;
  const visible = JOINTS.filter(i => world[i]?.v >= MIN_VISIBILITY);
  if (visible.length < MIN_JOINTS) return null;
  const floor = Math.max(...visible.map(i => world[i].y));
  const points = Array(33).fill(null);
  for (const i of visible) points[i] = { x: world[i].x, y: floor - world[i].y, z: -world[i].z, v: world[i].v };
  return { t, points, cameras: [], error: null };
}

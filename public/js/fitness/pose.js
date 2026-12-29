// Модель позы: индексы 33 точек MediaPipe Pose, пересчёт координат (с учётом соотношения сторон кадра) и проверка видимости.
import { isNum, calculateAngle, distance, mean, midpoint } from './math.js';

export const LM = {
  NOSE: 0, L_EAR: 7, R_EAR: 8, MOUTH_L: 9, MOUTH_R: 10,
  L_SHOULDER: 11, R_SHOULDER: 12, L_ELBOW: 13, R_ELBOW: 14, L_WRIST: 15, R_WRIST: 16,
  L_HIP: 23, R_HIP: 24, L_KNEE: 25, R_KNEE: 26, L_ANKLE: 27, R_ANKLE: 28, L_HEEL: 29, R_HEEL: 30, L_FOOT: 31, R_FOOT: 32,
};

/** Линии скелета для отрисовки (без лица: только нос/уши/рот как ориентиры). */
export const CONNECTIONS = [
  [11, 12], [11, 13], [13, 15], [12, 14], [14, 16], [11, 23], [12, 24], [23, 24],
  [23, 25], [25, 27], [24, 26], [26, 28], [27, 29], [29, 31], [28, 30], [30, 32], [27, 31], [28, 32], [0, 7], [0, 8],
];
export const DRAW_POINTS = [0, 7, 8, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32];

const MAIN = [LM.L_SHOULDER, LM.R_SHOULDER, LM.L_ELBOW, LM.R_ELBOW, LM.L_WRIST, LM.R_WRIST, LM.L_HIP, LM.R_HIP, LM.L_KNEE, LM.R_KNEE, LM.L_ANKLE, LM.R_ANKLE];
const TORSO = [LM.L_SHOULDER, LM.R_SHOULDER, LM.L_HIP, LM.R_HIP];
const seenAs = p => Math.min(p.visibility ?? 1, p.presence ?? 1);

/** Размеры одного скелета на картинке: рамка видимых суставов, середина корпуса и средняя видимость. */
function outline(points, aspect) {
  const main = MAIN.map(i => points[i]), clear = main.filter(p => seenAs(p) >= .5), used = clear.length >= 3 ? clear : main;
  const xs = used.map(p => p.x * aspect), ys = used.map(p => p.y), torso = TORSO.map(i => points[i]);
  const box = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  return { box, area: (box[2] - box[0]) * (box[3] - box[1]), size: Math.max(box[2] - box[0], box[3] - box[1]), seen: mean(main.map(seenAs)), x: mean(torso.map(p => p.x)) * aspect, y: mean(torso.map(p => p.y)) };
}
/** Один и тот же человек, найденный дважды: рамки накрывают друг друга, середины корпуса рядом. */
function sameBody(a, b) {
  const width = Math.min(a.box[2], b.box[2]) - Math.max(a.box[0], b.box[0]), height = Math.min(a.box[3], b.box[3]) - Math.max(a.box[1], b.box[1]);
  return width > 0 && height > 0 && width * height >= .5 * Math.min(a.area, b.area) && Math.hypot(a.x - b.x, a.y - b.y) <= .5 * Math.max(a.size, b.size);
}
/** MediaPipe часто рисует второй скелет на том же человеке или на пустом полу. Такие «двойники» — не второй человек в кадре. */
function realPeople(landmarks, indexes, aspect) {
  const list = indexes.map(index => ({ index, ...outline(landmarks[index], aspect) })).sort((a, b) => b.seen - a.seen), real = [];
  for (const one of list) if (!real.length || (one.seen >= .35 && !real.some(other => sameBody(one, other)))) real.push(one);
  return real.map(one => one.index);
}

/** Преобразует результат MediaPipe (PoseLandmarkerResult) в «кадр»: общий формат для анализаторов и тестов. */
export function toFrame(result, t, aspect = 1, region = [0, 0, 1, 1]) {
  const [left, top, width, height] = region;
  const indexes = [];
  for (const [index, points] of (result?.landmarks ?? []).entries()) {
    if (points.length < 33) continue;
    const inZone = [LM.L_SHOULDER, LM.R_SHOULDER, LM.L_HIP, LM.R_HIP, LM.NOSE].some(id => {
      const p = points[id];
      return p && Math.min(p.visibility ?? 1, p.presence ?? 1) >= .3
        && p.x >= left && p.x <= left + width && p.y >= top && p.y <= top + height;
    });
    if (inZone) indexes.push(index);
  }
  const people = indexes.length > 1 ? realPeople(result.landmarks, indexes, aspect) : indexes, candidates = people.length;
  if (candidates !== 1) return { t, aspect, candidates, lm: null, world: null };
  const [index] = people;
  const lm = result.landmarks[index];
  const conv = (arr) => arr.map(p => ({ x: p.x, y: p.y, z: p.z, v: Math.min(isNum(p.visibility) ? p.visibility : 1, isNum(p.presence) ? p.presence : 1) }));
  const w = result.worldLandmarks?.[index];
  return { t, aspect, candidates, lm: conv(lm), world: w && w.length >= 33 ? conv(w) : null };
}

// MediaPipe даёт ориентиры относительно изображения. Для зеркальной записи меняем пары меток.
const mirroredIndices = [
  0, 4, 5, 6, 1, 2, 3, 8, 7, 10, 9,
  12, 11, 14, 13, 16, 15, 18, 17, 20, 19, 22, 21,
  24, 23, 26, 25, 28, 27, 30, 29, 32, 31,
];

export function restoreAnatomicalSides(frame) {
  const swap = points => points && mirroredIndices.map(index => points[index]);
  return { ...frame, lm: swap(frame.lm), world: swap(frame.world) };
}

export class Pose {
  /** frame: { t, aspect, lm: [{x,y,z,v}], world?: [{x,y,z,v}] } — x,y нормализованы (0..1) в координатах немиррорного кадра. */
  constructor(frame, minVis = 0.5) {
    this.t = frame.t; this.aspect = isNum(frame.aspect) && frame.aspect > 0 ? frame.aspect : 1;
    this.lm = frame.lm || []; this.world = frame.world || null; this.minVis = minVis;
  }
  vis(i) { const p = this.lm[i]; return p && isNum(p.v) ? p.v : 0; }
  inFrame(i, minVis = this.minVis) {
    const p = this.lm[i];
    return this.vis(i) >= minVis && isNum(p?.x) && isNum(p?.y) && p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1;
  }
  /** Точка в «квадратных» единицах (x умножен на aspect, единица = высота кадра). null, если неуверенная. */
  pt(i, minVis = this.minVis) {
    const p = this.lm[i];
    if (!p || !isNum(p.x) || !isNum(p.y) || !(p.v >= minVis)) return null;
    return { x: p.x * this.aspect, y: p.y, z: p.z, v: p.v };
  }
  /** Точка без проверки уверенности (для вспомогательных расчётов). */
  raw(i) { const p = this.lm[i]; return p && isNum(p.x) && isNum(p.y) ? { x: p.x * this.aspect, y: p.y, v: p.v ?? 0 } : null; }
  wpt(i, minVis = this.minVis) {
    const p = this.world?.[i];
    return p && isNum(p.x) && isNum(p.y) && isNum(p.z) && (p.v ?? 1) >= minVis ? p : null;
  }
  /** Угол сустава: по 3D-мировым координатам (не зависит от ракурса), иначе по 2D изображению. */
  angle(a, b, c, minVis = this.minVis) {
    const wa = this.wpt(a, minVis), wb = this.wpt(b, minVis), wc = this.wpt(c, minVis);
    if (wa && wb && wc) { const v = calculateAngle(wa, wb, wc, true); if (v !== null) return v; }
    const pa = this.pt(a, minVis), pb = this.pt(b, minVis), pc = this.pt(c, minVis);
    return pa && pb && pc ? calculateAngle(pa, pb, pc, false) : null;
  }
  /** Угол сустава в плоскости изображения (для оценки положения тела относительно горизонта/вертикали). */
  angle2d(a, b, c, minVis = this.minVis) {
    const pa = this.pt(a, minVis), pb = this.pt(b, minVis), pc = this.pt(c, minVis);
    return pa && pb && pc ? calculateAngle(pa, pb, pc, false) : null;
  }
  mid(a, b, minVis = this.minVis) { return midpoint(this.pt(a, minVis), this.pt(b, minVis)); }
  /** Масштаб тела — длина торса (центр плеч → центр таза); при одной видимой стороне — плечо→таз. */
  torsoLength(minVis = 0.3) {
    const sm = this.mid(LM.L_SHOULDER, LM.R_SHOULDER, minVis), hm = this.mid(LM.L_HIP, LM.R_HIP, minVis);
    if (sm && hm) return distance(sm, hm);
    for (const [s, h] of [[LM.L_SHOULDER, LM.L_HIP], [LM.R_SHOULDER, LM.R_HIP]]) { const a = this.pt(s, minVis), b = this.pt(h, minVis); if (a && b) return distance(a, b); }
    return null;
  }
}

/**
 * Какие стороны тела полностью видны. groups = { left: [ids], right: [ids] }.
 * Возвращает 'both' | 'left' | 'right' | null (ни одна сторона не видна целиком).
 */
export function pickSide(pose, groups, minVis = pose.minVis) {
  const ok = (ids) => ids.every(i => pose.vis(i) >= minVis);
  const l = ok(groups.left), r = ok(groups.right);
  return l && r ? 'both' : l ? 'left' : r ? 'right' : null;
}

export function checkLandmarkVisibility(pose, ids, minVis = pose.minVis) {
  const missing = ids.filter(i => !(pose.vis(i) >= minVis));
  return { ok: missing.length === 0, missing };
}

/** Среднее значение по доступным сторонам: fn(side) возвращает число или null. */
export function overSides(side, fn) {
  const vals = [];
  if (side === 'both' || side === 'left') { const v = fn('left'); if (isNum(v)) vals.push(v); }
  if (side === 'both' || side === 'right') { const v = fn('right'); if (isNum(v)) vals.push(v); }
  return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
}

export const SIDE_IDS = {
  shoulder: { left: LM.L_SHOULDER, right: LM.R_SHOULDER }, elbow: { left: LM.L_ELBOW, right: LM.R_ELBOW }, wrist: { left: LM.L_WRIST, right: LM.R_WRIST },
  hip: { left: LM.L_HIP, right: LM.R_HIP }, knee: { left: LM.L_KNEE, right: LM.R_KNEE }, ankle: { left: LM.L_ANKLE, right: LM.R_ANKLE },
  ear: { left: LM.L_EAR, right: LM.R_EAR },
};
export const sideGroup = (...names) => ({ left: names.map(n => SIDE_IDS[n].left), right: names.map(n => SIDE_IDS[n].right) });

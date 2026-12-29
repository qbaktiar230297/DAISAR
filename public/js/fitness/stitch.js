// Геометрия панорамы: куда смотрит каждая камера, какой у неё объектив и куда точка её кадра попадает на общем цилиндре.
// Чистая математика без DOM: один и тот же код работает на странице, в фоновом потоке и в тестах.
// Оси: X вправо, Y вниз, Z вперёд. Координаты кадра нормированы (0..1), углы в настройках — градусы.
const RAD = Math.PI / 180;
const WIDTH_PX = 1000;           // погрешности считаются в пикселях кадра такой ширины
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = a => { const size = Math.hypot(...a) || 1; return a.map(value => value / size); };
const multiply = (a, b) => a.map(row => [0, 1, 2].map(j => row[0] * b[0][j] + row[1] * b[1][j] + row[2] * b[2][j]));
const transpose = m => [0, 1, 2].map(i => m.map(row => row[i]));
const apply = (m, v) => m.map(row => dot(row, v));
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

export const LIMITS = { yaw: [-180, 180], pitch: [-60, 60], roll: [-180, 180], fov: [30, 125], k1: [-0.45, 0.2], k2: [-0.2, 0.4], cx: [0.3, 0.7], cy: [0.3, 0.7], light: [-1.5, 1.5], delay: [0, 600] };
const DEFAULTS = { yaw: 0, pitch: 0, roll: 0, fov: 85, k1: 0, k2: 0, cx: 0.5, cy: 0.5, light: 0, delay: 0 };
const OVERLAP = 0.25;

/** Камеры без настройки: стоят веером слева направо, соседние кадры перекрываются на четверть. */
export function defaultCameras(ids) {
  const step = DEFAULTS.fov * (1 - OVERLAP);
  return ids.map((id, i) => ({ id, ...DEFAULTS, yaw: (i - (ids.length - 1) / 2) * step, aspect: 16 / 9 }));
}

/** Проверяет сохранённую настройку. Лишние поля отбрасываются, числа не выходят за допустимые пределы. */
export function parseCamera(data) {
  if (typeof data?.id !== 'string') return null;
  const camera = { id: data.id, aspect: data.aspect > 0.2 && data.aspect < 5 ? data.aspect : 16 / 9 };
  for (const [key, [low, high]] of Object.entries(LIMITS)) camera[key] = Number.isFinite(data[key]) ? clamp(data[key], low, high) : DEFAULTS[key];
  if (data.board === true) camera.board = true; // объектив измерен по доске: автосовмещение его не меняет
  if (data.off === true) camera.off = true;     // в панораме не участвует
  return camera;
}

// ---- одна камера ----
/** Поворот «мир → камера»: yaw вправо, pitch вверх, roll — корпус камеры по часовой стрелке. */
export function rotation({ yaw, pitch, roll }) {
  const [sy, cy, sp, cp, sr, cr] = [yaw, pitch, roll].flatMap(angle => [Math.sin(angle * RAD), Math.cos(angle * RAD)]);
  return multiply([[cr, sr, 0], [-sr, cr, 0], [0, 0, 1]], multiply([[1, 0, 0], [0, cp, sp], [0, -sp, cp]], [[cy, 0, -sy], [0, 1, 0], [sy, 0, cy]]));
}
const angles = R => ({ yaw: Math.atan2(R[2][0], R[2][2]) / RAD, pitch: -Math.asin(clamp(R[2][1], -1, 1)) / RAD, roll: Math.atan2(R[0][1], R[1][1]) / RAD });

/** Полиномиальное искажение за этим радиусом (в квадрате) «заворачивает» кадр обратно: дальше камера ничего не видит. */
function foldLimit(k1, k2) {
  const roots = Math.abs(k2) < 1e-9 ? [-1 / (3 * k1)] : (() => {
    const d = 9 * k1 * k1 - 20 * k2;
    return d < 0 ? [] : [(-3 * k1 + Math.sqrt(d)) / (10 * k2), (-3 * k1 - Math.sqrt(d)) / (10 * k2)];
  })();
  const first = Math.min(...roots.filter(root => root > 0 && Number.isFinite(root)), 400);
  return first * 0.98;
}
const bend = (r, k1, k2) => r * (1 + r * r * (k1 + r * r * k2));
/** Угол обзора — настоящий, по середине кадра от края до края, вместе с искажением объектива (как в паспорте камеры). */
function focal(fov, k1, k2) {
  const edge = Math.min(Math.tan(fov * RAD / 2), Math.sqrt(foldLimit(k1, k2)));
  return 0.5 / bend(edge, k1, k2);
}
/** Обратно: фокусное расстояние (в долях ширины) → угол обзора. */
export const fieldOfView = (f, k1, k2) => 2 * Math.atan(straighten(0.5 / f, { k1, k2, limit: foldLimit(k1, k2) })) / RAD;
const makeView = ({ R, f, aspect, cx, cy, k1, k2 }) => ({ R, fx: f, fy: f * aspect, cx, cy, k1, k2, limit: foldLimit(k1, k2) });
/** Настройка → готовые числа для проекции. fx, fy — фокусное расстояние в долях ширины и высоты кадра. */
export const lens = camera => makeView({ ...camera, R: rotation(camera), f: focal(camera.fov, camera.k1, camera.k2) });
/** Одно число «искажение» для ползунка и первого приближения: второй коэффициент следует за первым, кадр не заворачивается. */
export const bendTerms = k1 => ({ k1, k2: 0.6 * k1 * k1 });
/** Направление → точка кадра. null, если камера туда не смотрит. Точка может лежать за краем кадра. */
export function toFrame(view, direction) {
  const [x, y, z] = apply(view.R, direction);
  if (z <= 0.02) return null;
  const a = x / z, b = y / z, r2 = a * a + b * b;
  if (r2 > view.limit) return null;
  const radial = 1 + r2 * (view.k1 + r2 * view.k2);
  return [a * radial * view.fx + view.cx, b * radial * view.fy + view.cy];
}
function straighten(distorted, { k1, k2, limit }) {
  const most = Math.sqrt(limit);
  let r = Math.min(distorted, most);
  for (let i = 0; i < 20; i++) {
    const r2 = r * r, step = (bend(r, k1, k2) - distorted) / Math.max(1 + r2 * (3 * k1 + 5 * r2 * k2), 0.05);
    r = clamp(r - step, 0, most);
    if (Math.abs(step) < 1e-9) break;
  }
  return r;
}
function toRay(view, u, v) {
  const x = (u - view.cx) / view.fx, y = (v - view.cy) / view.fy, distorted = Math.hypot(x, y), r = straighten(distorted, view);
  const scale = distorted > 1e-12 ? r / distorted : 1;
  return unit([x * scale, y * scale, 1]);
}
/** Точка кадра → направление в общих координатах. */
export const toDirection = (view, u, v) => apply(transpose(view.R), toRay(view, u, v));

// ---- общий цилиндр ----
/** Направление → точка панорамы (0..1). bounds: left/right — азимут в радианах, top/bottom — тангенс угла вниз. */
export function toPanorama(bounds, [x, y, z]) {
  return { x: (Math.atan2(x, z) - bounds.left) / (bounds.right - bounds.left), y: (y / Math.hypot(x, z) - bounds.top) / (bounds.bottom - bounds.top) };
}
export function fromPanorama(bounds, x, y) {
  const azimuth = bounds.left + x * (bounds.right - bounds.left);
  return [Math.sin(azimuth), bounds.top + y * (bounds.bottom - bounds.top), Math.cos(azimuth)];
}
export const panoramaAspect = bounds => (bounds.right - bounds.left) / (bounds.bottom - bounds.top);

/** Насколько точка далеко от края кадра: 0 на краю, 1 в центре. По этой величине камеры делят место в панораме. */
export function coverage(view, direction) {
  const point = toFrame(view, direction);
  if (!point) return 0;
  const [u, v] = point;
  return u <= 0 || u >= 1 || v <= 0 || v >= 1 ? 0 : 4 * Math.min(u, 1 - u) * Math.min(v, 1 - v);
}

/** Прямоугольник панорамы: без чёрных краёв, но и без потери больше четверти высоты кадра. */
export function panoramaBounds(cameras) {
  const views = cameras.map(lens), columns = [];
  const rows = Array.from({ length: 101 }, (_, i) => -1.5 + i * 0.03);
  for (let degree = -180; degree < 180; degree += 1.5) {
    const azimuth = degree * RAD;
    const seen = rows.map(h => views.some(view => coverage(view, [Math.sin(azimuth), h, Math.cos(azimuth)]) > 0));
    columns.push({ azimuth, seen, count: seen.filter(Boolean).length });
  }
  const tallest = Math.max(...columns.map(column => column.count));
  if (!tallest) return { left: -1, right: 1, top: -0.4, bottom: 0.4 };
  const used = columns.filter(column => column.count >= tallest * 0.5);
  const share = rows.map((_, i) => used.filter(column => column.seen[i]).length / used.length);
  const range = part => [share.findIndex(value => value >= part), share.findLastIndex(value => value >= part)];
  const whole = range(0.02);
  let picked = whole;
  for (const part of [0.97, 0.9, 0.8, 0.7, 0.6, 0.5, 0.35]) {
    const next = range(part);
    if (next[0] >= 0 && next[1] - next[0] >= (whole[1] - whole[0]) * 0.75) { picked = next; break; }
  }
  return { left: used[0].azimuth, right: used.at(-1).azimuth, top: rows[picked[0]], bottom: rows[picked[1]] };
}

/** Повернуть всю панораму: углы в градусах, взаимное положение камер не меняется. */
export function turnAll(cameras, { yaw = 0, pitch = 0, roll = 0 }) {
  const turn = rotation({ yaw, pitch, roll });
  return cameras.map(camera => ({ ...camera, ...angles(multiply(rotation(camera), turn)) }));
}

// ---- шов ----
const SEAM_SOFT = 0.8, SEAM_MARGIN = 0.05; // ширина сглаживания (доля перекрытия) и запас вокруг человека, радианы
/**
 * Где проходят швы: по камере { shift, soft } — сдвиг шва и ширина сглаживания. Обычно шов идёт посередине перекрытия.
 * Но камеры стоят не в одной точке, и близкий человек на шве двоился бы. Поэтому человек целиком берётся с одной камеры,
 * а переход между кадрами укладывается в свободное место рядом с ним. Если вблизи стопы не попали в её кадр, их покажет соседняя.
 * body — направления на точки тела. sides помнит выбранную камеру каждой пары, чтобы шов не прыгал туда-сюда.
 */
export function planSeams(cameras, body = [], sides = {}) {
  const order = cameras.map((camera, index) => ({ index, id: camera.id, view: lens(camera), yaw: camera.yaw })).sort((a, b) => a.yaw - b.yaw);
  const plan = cameras.map(() => ({ shift: 0, soft: SEAM_SOFT }));
  /** free — доля камеры own у края тела, обращённого к соседней камере. score — насколько камера подходит: главное, видеть всё тело. */
  const fit = (own, other, margin) => {
    const sin = Math.sin(margin), cos = Math.cos(margin), shares = [];
    for (const [x, y, z] of body) {
      const d = [x * cos + z * sin, y, z * cos - x * sin], mine = coverage(own, d);
      if (mine) shares.push(mine / (mine + coverage(other, d)));
    }
    const free = shares.sort((a, b) => a - b)[Math.floor(shares.length * 0.05)] ?? 0; // пара ошибочных точек ничего не решает
    return { free, score: free - 2 * (1 - shares.length / body.length) };
  };
  for (let i = 1; i < order.length; i++) {
    const [a, b] = [order[i - 1], order[i]], key = `${a.id} ${b.id}`;
    let middle = 0.5, soft = SEAM_SOFT; // middle — доля левой камеры на шве
    if (body.length) {
      const left = fit(a.view, b.view, SEAM_MARGIN), right = fit(b.view, a.view, -SEAM_MARGIN);
      sides[key] = left.score - right.score > ({ left: -0.15, right: 0.15 }[sides[key]] ?? 0) ? 'left' : 'right';
      const { free } = sides[key] === 'left' ? left : right;
      soft = Math.min(SEAM_SOFT, Math.max(0.02, free));
      middle = Math.min(0.5, free - soft / 2);
      if (sides[key] === 'right') middle = 1 - middle;
    }
    plan[b.index].shift = plan[a.index].shift + 2 * middle - 1;
    for (const { index } of [a, b]) plan[index].soft = Math.min(plan[index].soft, soft);
  }
  return plan;
}

// ---- выравнивание яркости ----
/** samples: по камере массив [r, g, b, видно] одних и тех же точек панорамы. Возвращает множители цвета для каждой камеры. */
export function balance(samples, limit = 0.6) {
  const count = samples.length, pairs = [];
  for (let a = 0; a < count; a++) for (let b = a + 1; b < count; b++) {
    const ratios = [[], [], []];
    for (let i = 0; i < samples[a].length; i += 4) {
      if (!samples[a][i + 3] || !samples[b][i + 3]) continue;
      for (let c = 0; c < 3; c++) {
        const x = samples[a][i + c], y = samples[b][i + c];
        if (x > 12 && y > 12 && x < 245 && y < 245) ratios[c].push(Math.log(x / y));
      }
    }
    if (ratios[0].length >= 8) pairs.push({ a, b, ratio: ratios.map(list => list.length ? list.sort((x, y) => x - y)[list.length >> 1] : 0) });
  }
  const logs = samples.map(() => [0, 0, 0]);
  for (let pass = 0; pass < 60; pass++) for (let i = 0; i < count; i++) for (let c = 0; c < 3; c++) {
    let sum = 0, weight = 0.05; // слабое притяжение к исходной яркости
    for (const { a, b, ratio } of pairs) {
      if (a === i) { sum += logs[b][c] - ratio[c]; weight++; }
      if (b === i) { sum += logs[a][c] + ratio[c]; weight++; }
    }
    logs[i][c] = clamp(sum / weight, -limit, limit);
  }
  return logs.map(row => row.map(Math.exp));
}

// ---- автосовмещение ----
/** Поворот, который переводит направления a в b (две пары точек). */
function rotationFrom(a1, a2, b1, b2) {
  const frame = (p, q) => { const n = unit(cross(p, q)); return [p, n, cross(p, n)]; };
  return multiply(transpose(frame(b1, b2)), frame(a1, a2));
}
const random = seed => () => (seed = (seed * 16807) % 2147483647) / 2147483647;

/** Ищет поворот между двумя камерами среди пар точек, где много ошибок. Возвращает { R, score, inliers }. */
function pairRotation(from, to, pixels, next, threshold = 9, tries = 100) {
  let best = { score: 0, R: null, inliers: 0 };
  const count = from.length;
  if (count < 2) return best;
  const limit = threshold / pixels;
  for (let attempt = 0; attempt < tries; attempt++) {
    const i = Math.floor(next() * count), j = Math.floor(next() * count);
    const spanA = dot(from[i], from[j]), spanB = dot(to[i], to[j]);
    if (spanA > 0.9998 || Math.abs(Math.acos(clamp(spanA, -1, 1)) - Math.acos(clamp(spanB, -1, 1))) > limit * 2) continue;
    const R = rotationFrom(from[i], from[j], to[i], to[j]);
    let score = 0, inliers = 0;
    for (let k = 0; k < count; k++) {
      const a = from[k], b = to[k], x = dot(R[0], a) - b[0], y = dot(R[1], a) - b[1], z = dot(R[2], a) - b[2], miss = (x * x + y * y + z * z) / (limit * limit);
      if (miss < 1) { score += 1 - miss; inliers++; }
    }
    if (score > best.score) best = { score, R, inliers };
  }
  return best;
}

function solveLinear(matrix, right) { // Гаусс с выбором главного элемента
  const n = right.length, m = matrix.map((row, i) => [...row, right[i]]);
  for (let i = 0; i < n; i++) {
    let pivot = i;
    for (let r = i + 1; r < n; r++) if (Math.abs(m[r][i]) > Math.abs(m[pivot][i])) pivot = r;
    if (Math.abs(m[pivot][i]) < 1e-14) return null;
    [m[i], m[pivot]] = [m[pivot], m[i]];
    for (let r = i + 1; r < n; r++) { const k = m[r][i] / m[i][i]; if (k) for (let c = i; c <= n; c++) m[r][c] -= k * m[i][c]; }
  }
  const x = Array(n).fill(0);
  for (let i = n - 1; i >= 0; i--) { let sum = m[i][n]; for (let c = i + 1; c < n; c++) sum -= m[i][c] * x[c]; x[i] = sum / m[i][i]; }
  return x;
}
function smallTurn([x, y, z]) {
  const angle = Math.hypot(x, y, z);
  if (angle < 1e-12) return [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  const [a, b, c] = [x / angle, y / angle, z / angle], s = Math.sin(angle), k = 1 - Math.cos(angle), o = Math.cos(angle);
  return [[o + a * a * k, a * b * k - c * s, a * c * k + b * s], [b * a * k + c * s, o + b * b * k, b * c * k - a * s], [c * a * k - b * s, c * b * k + a * s, o + c * c * k]];
}
/** Промах пары точек в пикселях: точку одной камеры переносим в кадр другой и обратно. */
function pairMiss(a, b, [ua, va, ub, vb]) {
  const miss = (from, to, u, v, x, y) => { const p = toFrame(to, toDirection(from, u, v)); return p ? [(p[0] - x) * WIDTH_PX, (p[1] - y) * WIDTH_PX * to.fx / to.fy] : [200, 200]; };
  return [...miss(a, b, ua, va, ub, vb), ...miss(b, a, ub, vb, ua, va)];
}

const PRIOR = [[60, state => state.logF, 'logF'], [40, state => state.k1, 'k1'], [60, state => state.k2 - 0.6 * state.k1 * state.k1, null]];
const stateView = state => makeView({ ...state, f: Math.exp(state.logF) });
/** Совместное уточнение поворотов, углов обзора и искажений всех связанных камер (Левенберг — Марквардт). */
function refine(states, links, starts) {
  const STEP = 1e-5, active = [...new Set(links.flatMap(link => [link.a, link.b]))].sort((x, y) => x - y);
  const free = active.flatMap((camera, order) => [0, 1, 2, 3, 4, 5].filter(k => (k < 3 ? order > 0 : !states[camera].fixed)).map(k => ({ camera, k })));
  const change = (state, k, value) => (k < 3 ? { ...state, R: multiply(smallTurn([0, 1, 2].map(i => (i === k ? value : 0))), state.R) }
    : { ...state, [['logF', 'k1', 'k2'][k - 3]]: state[['logF', 'k1', 'k2'][k - 3]] + value });
  // Слабая привязка к началу: общая зона узкая, и без неё угол обзора и искажение могли бы уйти вместе.
  const pull = (state, camera) => PRIOR.map(([weight, read, key]) => weight * (read(state) - (key ? starts[camera][key] : 0)));
  const loose = active.filter(camera => !states[camera].fixed);
  const cost = list => {
    const views = list.map(stateView);
    let sum = 0;
    for (const { a, b, points } of links) for (const point of points) {
      const miss = pairMiss(views[a], views[b], point);
      for (let i = 0; i < 4; i += 2) { const e = Math.hypot(miss[i], miss[i + 1]); sum += e < 2 ? e * e : 4 * e - 4; } // Хубер
    }
    for (const camera of loose) for (const value of pull(list[camera], camera)) sum += value * value;
    return sum;
  };
  let current = states, value = cost(current), damping = 1e-3;
  for (let round = 0; round < 40; round++) {
    const n = free.length, H = Array.from({ length: n }, () => Array(n).fill(0)), g = Array(n).fill(0);
    const add = (rows, slopes, base, w) => rows.forEach((x, i) => {
      for (let half = 0; half < base.length; half++) g[x] += w * slopes[i][half] * base[half];
      rows.forEach((y, j) => { for (let half = 0; half < base.length; half++) H[x][y] += w * slopes[i][half] * slopes[j][half]; });
    });
    const views = current.map(stateView), moved = free.map(({ camera, k }) => stateView(change(current[camera], k, STEP)));
    for (const { a, b, points } of links) {
      const rows = free.flatMap(({ camera }, i) => (camera === a || camera === b ? [i] : []));
      for (const point of points) {
        const base = pairMiss(views[a], views[b], point);
        const slopes = rows.map(i => pairMiss(free[i].camera === a ? moved[i] : views[a], free[i].camera === b ? moved[i] : views[b], point).map((v, j) => (v - base[j]) / STEP));
        for (let half = 0; half < 4; half += 2) {
          const e = Math.hypot(base[half], base[half + 1]);
          add(rows, slopes.map(row => row.slice(half, half + 2)), base.slice(half, half + 2), e < 2 ? 1 : 2 / e);
        }
      }
    }
    for (const camera of loose) {
      const rows = free.flatMap((item, i) => (item.camera === camera && item.k > 2 ? [i] : [])), base = pull(current[camera], camera);
      add(rows, rows.map(i => pull(change(current[camera], free[i].k, STEP), camera).map((v, j) => (v - base[j]) / STEP)), base, 1);
    }
    let improved = false;
    for (let attempt = 0; attempt < 6 && !improved; attempt++) {
      const delta = solveLinear(H.map((row, i) => row.map((v, j) => (i === j ? v * (1 + damping) + 1e-9 : v))), g.map(v => -v));
      if (!delta) { damping *= 10; continue; }
      const next = current.slice();
      free.forEach(({ camera, k }, i) => { next[camera] = change(next[camera], k, delta[i]); });
      for (const camera of loose) {
        const state = next[camera], k1 = clamp(state.k1, ...LIMITS.k1);
        next[camera] = { ...state, logF: clamp(state.logF, Math.log(0.25), Math.log(2)), k1, k2: clamp(state.k2, k1 < 0 ? 0.46 * k1 * k1 : 0, LIMITS.k2[1]) };
      }
      const nextValue = cost(next);
      if (nextValue < value) {
        improved = value - nextValue > value * 1e-6;
        current = next; value = nextValue; damping = Math.max(1e-7, damping / 5);
        if (!improved) return current;
      } else damping *= 6;
    }
    if (!improved) break;
  }
  return current;
}

/** Направление «вниз», общее для камер: горизонтальные края всех кадров должны лежать в горизонтальной плоскости. */
function level(matrices) {
  const m = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (const [across, down] of matrices) for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) m[i][j] += across[i] * across[j] + 0.02 * ((i === j ? 1 : 0) - down[i] * down[j]);
  const inverse = [0, 1, 2].map(i => solveLinear(m.map((row, r) => row.map((v, c) => v + (r === c ? 1e-6 : 0))), [0, 1, 2].map(k => (k === i ? 1 : 0))));
  let y = unit(matrices[0][1]);
  for (let i = 0; i < 60; i++) y = unit([0, 1, 2].map(r => inverse[0][r] * y[0] + inverse[1][r] * y[1] + inverse[2][r] * y[2]));
  const votes = matrices.reduce((sum, [, down]) => sum + Math.sign(dot(y, down)), 0);
  if (votes < 0 || (votes === 0 && dot(y, matrices[0][1]) < 0)) y = y.map(v => -v); // камеру могли закрепить вверх ногами: решает большинство
  const [first] = matrices, forward = unit(first[2].map((v, i) => v - y[i] * dot(first[2], y)));
  return [cross(y, forward), y, forward];
}

const MIN_INLIERS = 10;
const FOVS = [45, 55, 65, 75, 85, 95, 105, 115, 125], BENDS = [0, -0.1, -0.2, -0.3];
/** Первое приближение: перебор углов обзора каждой камеры и общего искажения. Камеры могут быть разных моделей. */
function coarse(cameras, links) {
  const next = random(20261225);
  let best = { score: 0 };
  for (const k1 of BENDS) {
    const options = cameras.map(camera => (camera.board ? [lens(camera)] : FOVS.map(fov => lens({ ...camera, fov, ...bendTerms(k1), cx: 0.5, cy: 0.5 }))));
    const rays = links.map(({ a, b, points }) => [options[a].map(view => points.map(([u, v]) => toRay(view, u, v))), options[b].map(view => points.map(([, , u, v]) => toRay(view, u, v)))]);
    const table = links.map(({ a, b }, i) => options[a].map((va, x) => options[b].map((vb, y) => pairRotation(rays[i][0][x], rays[i][1][y], WIDTH_PX * (va.fx + vb.fx) / 2, next))));
    // По одной камере за раз выбираем угол обзора, при котором сходится больше точек во всех её парах.
    for (let from = 0; from < FOVS.length; from++) {
      const pick = options.map(list => Math.min(from, list.length - 1));
      const total = () => links.reduce((sum, { a, b }, i) => sum + table[i][pick[a]][pick[b]].score, 0);
      let score = total();
      for (let moved = true; moved;) {
        moved = false;
        options.forEach((list, camera) => list.forEach((_, option) => {
          const old = pick[camera]; pick[camera] = option;
          const value = total();
          if (value > score) { score = value; moved = true; } else pick[camera] = old;
        }));
      }
      if (score > best.score) best = { score, views: options.map((list, i) => list[pick[i]]), found: links.map(({ a, b }, i) => table[i][pick[a]][pick[b]]) };
    }
  }
  return best.views ? best : null;
}
/**
 * Находит положение камер по общим деталям кадров.
 * links: [{ a, b, points: [[ua, va, ub, vb], …] }] — номера камер и совпавшие точки (среди них могут быть ошибки).
 * Возвращает { cameras, links: [{ a, b, points, inliers, error }], error, joined: [номера совмещённых камер] } или null.
 */
export function alignCameras(cameras, links) {
  const start = coarse(cameras, links);
  if (!start) return null;
  const { views: guess, found } = start;
  const tree = links.map((link, i) => ({ ...link, ...found[i] })).filter(link => link.inliers >= MIN_INLIERS).sort((x, y) => y.inliers - x.inliers);
  if (!tree.length) return null;
  const turns = new Map([[tree[0].a, [[1, 0, 0], [0, 1, 0], [0, 0, 1]]]]);
  for (let grown = true; grown;) {
    grown = false;
    for (const { a, b, R } of tree) {
      if (turns.has(a) === turns.has(b)) continue;
      if (turns.has(a)) turns.set(b, multiply(R, turns.get(a))); else turns.set(a, multiply(transpose(R), turns.get(b)));
      grown = true; break;
    }
  }
  const joined = [...turns.keys()].sort((x, y) => x - y);
  let states = cameras.map((camera, i) => ({
    R: turns.get(i) ?? rotation(camera), aspect: camera.aspect, fixed: !!camera.board, logF: Math.log(guess[i].fx), k1: guess[i].k1, k2: guess[i].k2, cx: guess[i].cx, cy: guess[i].cy,
  }));
  const starts = states;
  const usable = links.filter(({ a, b }) => turns.has(a) && turns.has(b));
  const sort = limit => { 
    const views = states.map(stateView);
    return usable.map(link => ({ ...link, points: link.points.filter(point => Math.hypot(...pairMiss(views[link.a], views[link.b], point)) / 2 < limit) })).filter(link => link.points.length >= MIN_INLIERS);
  };
  for (const limit of [14, 8, 5, 5]) {
    const kept = sort(limit);
    if (!kept.length) return null;
    states = refine(states, thin(kept), starts);
  }

  const views = states.map(stateView), report = usable.map(link => {
    const misses = link.points.map(point => Math.hypot(...pairMiss(views[link.a], views[link.b], point)) / 2).filter(miss => miss < 5).sort((x, y) => x - y);
    return { a: link.a, b: link.b, points: link.points.length, inliers: misses.length, error: misses.length ? misses[misses.length >> 1] : null };
  }).filter(link => link.inliers >= MIN_INLIERS);
  if (!report.length) return null;
  const world = level(joined.map(i => states[i].R));
  let result = cameras.map((camera, i) => (turns.has(i) ? {
    ...camera, ...angles(multiply(states[i].R, transpose(world))),
    ...(camera.board ? {} : { fov: fieldOfView(views[i].fx, states[i].k1, states[i].k2), k1: states[i].k1, k2: states[i].k2, cx: 0.5, cy: 0.5 }),
  } : camera));
  // Середина панорамы смотрит в середину между крайними камерами; отсчёт — от самой левой, чтобы не разорвать круг.
  const reference = result[joined[0]].yaw, relative = joined.map(i => wrap(result[i].yaw - reference));
  const middle = reference + (Math.min(...relative) + Math.max(...relative)) / 2;
  result = result.map((camera, i) => (turns.has(i) ? { ...camera, yaw: wrap(camera.yaw - middle) } : camera));
  return { cameras: result, links: report, joined, error: Math.max(...report.map(link => link.error)) };
}
const wrap = degrees => ((degrees + 180) % 360 + 360) % 360 - 180;
/** Для уточнения хватает 240 точек на пару: берём их равномерно. */
const thin = links => links.map(link => { const step = Math.max(1, link.points.length / 240); return { ...link, points: Array.from({ length: Math.min(link.points.length, 240) }, (_, i) => link.points[Math.floor(i * step)]) }; });

// Синтетические последовательности landmarks для unit-тестов логики подсчёта (прямая кинематика простой модели тела).
// Это НЕ живое видео: прохождение таких тестов проверяет конечные автоматы, а не точность распознавания реальных движений.
import { LM } from '../../public/js/fitness/pose.js';

export const FPS = 30;
const DEG = Math.PI / 180;

export function blank() {
  return { t: 0, aspect: 1, lm: Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, z: 0, v: 0 })), world: null };
}
const put = (f, i, x, y, v = 0.95) => { f.lm[i] = { x, y, z: 0, v }; };
const both = (f, l, r, p, v) => { put(f, l, p[0], p[1], v); put(f, r, p[0], p[1], v); };

/** Пересечение двух окружностей: точка на расстоянии u от A и f от B; side = -1 — левее (меньше x), +1 — правее. */
function elbowPoint(A, B, u, f, side) {
  const d = Math.hypot(B[0] - A[0], B[1] - A[1]);
  const a = (u * u - f * f + d * d) / (2 * d), h = Math.sqrt(Math.max(u * u - a * a, 0));
  const mx = A[0] + a * (B[0] - A[0]) / d, my = A[1] + a * (B[1] - A[1]) / d;
  const px = -(B[1] - A[1]) / d, py = (B[0] - A[0]) / d;
  const c1 = [mx + h * px, my + h * py], c2 = [mx - h * px, my - h * py];
  return (c1[0] < c2[0]) === (side < 0) ? c1 : c2;
}
const armDist = (e, u, f) => Math.sqrt(u * u + f * f - 2 * u * f * Math.cos(e * DEG));

export function pushupPose(e, { sag = 0, wob = 0 } = {}) {
  const f = blank(); const U = 0.13, F = 0.13;
  // Предплечье стоит над кистью с наклоном 5°, плечо идёт от локтя: при угле локтя 85° оно параллельно полу
  const W = [0.72, 0.78], tilt = 5 * DEG, arm = (e - 90) * DEG + tilt;
  const E = [W[0] - F * Math.sin(tilt), W[1] - F * Math.cos(tilt)];
  const S = [E[0] + U * Math.cos(arm), E[1] - U * Math.sin(arm)];
  const A = [0.18, 0.80];
  const H = [A[0] + 0.55 * (S[0] - A[0]), A[1] + 0.55 * (S[1] - A[1]) + sag];
  both(f, LM.L_SHOULDER, LM.R_SHOULDER, S); both(f, LM.L_ELBOW, LM.R_ELBOW, E); both(f, LM.L_WRIST, LM.R_WRIST, W);
  both(f, LM.L_HIP, LM.R_HIP, H); both(f, LM.L_ANKLE, LM.R_ANKLE, A); both(f, LM.L_KNEE, LM.R_KNEE, [(H[0] + A[0]) / 2, (H[1] + A[1]) / 2]);
  put(f, LM.NOSE, S[0] + 0.07, S[1] - 0.03);
  return f;
}

/** Отжимание лицом к камере, камера у пола: видны обе руки, плечи и таз за ними, ног не видно. */
export function pushupFrontPose(e, { dx = 0 } = {}) {
  const f = blank(); const U = 0.18, F = 0.18, arm = (e - 90) * DEG;
  for (const [sign, sh, el, wr, hip, ankle] of [[1, LM.L_SHOULDER, LM.L_ELBOW, LM.L_WRIST, LM.L_HIP, LM.L_ANKLE], [-1, LM.R_SHOULDER, LM.R_ELBOW, LM.R_WRIST, LM.R_HIP, LM.R_ANKLE]]) {
    const shoulder = [0.5 + dx + sign * 0.11, 0.8 - F - U * Math.sin(arm)], elbow = [shoulder[0] + sign * U * Math.cos(arm) * 0.7, 0.8 - F];
    put(f, sh, ...shoulder); put(f, el, ...elbow); put(f, wr, 0.5 + dx + sign * 0.19, 0.8);
    put(f, hip, 0.5 + dx + sign * 0.06, shoulder[1] + 0.02); put(f, ankle, 0.5 + dx + sign * 0.03, 0.72, 0.1);
  }
  put(f, LM.NOSE, 0.5 + dx, f.lm[LM.L_SHOULDER].y + 0.03);
  return f;
}

export function squatPose(k, { standing = false } = {}) {
  const f = blank(); const T = 0.22, S = 0.22;
  const phiS = Math.min(25, 0.3 * (180 - k)), thetaT = (k - 90) + phiS; // k = 90 + θ − φ
  const A = [0.45, 0.9];
  const K = [A[0] + S * Math.sin(phiS * DEG), A[1] - S * Math.cos(phiS * DEG)];
  const H = [K[0] - T * Math.cos(thetaT * DEG), K[1] - T * Math.sin(thetaT * DEG)];
  const lean = Math.min(50, 0.35 * (180 - k)) * DEG;
  const Sh = [H[0] + 0.30 * Math.sin(lean), H[1] - 0.30 * Math.cos(lean)];
  both(f, LM.L_ANKLE, LM.R_ANKLE, A); both(f, LM.L_KNEE, LM.R_KNEE, K); both(f, LM.L_HIP, LM.R_HIP, H); both(f, LM.L_SHOULDER, LM.R_SHOULDER, Sh);
  put(f, LM.NOSE, Sh[0] + 0.04, Sh[1] - 0.1);
  return f;
}

export function pullupPose(e, { sway = 0, bar = 0.2 } = {}) {
  const f = blank(); const U = 0.13, F = 0.13; const d = armDist(e, U, F);
  const WY = bar + 0.03, WL = [0.38, WY], WR = [0.62, WY]; // запястье ниже перекладины, хват чуть шире плеч
  const dx = 0.03, dy = Math.sqrt(Math.max(d * d - dx * dx, 0));
  const SL = [0.41, WY + dy], SR = [0.59, WY + dy];
  const EL = elbowPoint(SL, WL, U, F, -1), ER = elbowPoint(SR, WR, U, F, 1);
  const hipY = SL[1] + 0.26;
  put(f, LM.L_WRIST, ...WL); put(f, LM.R_WRIST, ...WR); put(f, LM.L_SHOULDER, ...SL); put(f, LM.R_SHOULDER, ...SR); put(f, LM.L_ELBOW, ...EL); put(f, LM.R_ELBOW, ...ER);
  put(f, LM.L_HIP, 0.45 + sway, hipY); put(f, LM.R_HIP, 0.55 + sway, hipY);
  put(f, LM.NOSE, 0.5, SL[1] - 0.12); put(f, LM.MOUTH_L, 0.49, SL[1] - 0.10); put(f, LM.MOUTH_R, 0.51, SL[1] - 0.10);
  return f;
}

/** Брусья: предплечье отвесно, плечевая кость поворачивается назад. Угол локтя e = 90° + наклон плечевой кости к полу. */
export function dipPose(e, { sway = 0 } = {}) {
  const f = blank(); const U = 0.13, F = 0.13, tilt = (e - 90) * DEG;
  const W = [0.5, 0.62], E = [0.5, W[1] - F], S = [E[0] + U * Math.cos(tilt), E[1] - U * Math.sin(tilt)];
  const H = [S[0] - 0.04, S[1] + 0.26]; const K = [H[0] - 0.08 + sway, H[1] + 0.2]; const A = [K[0] - 0.1 + sway, K[1] + 0.12];
  both(f, LM.L_WRIST, LM.R_WRIST, W); both(f, LM.L_SHOULDER, LM.R_SHOULDER, S); both(f, LM.L_ELBOW, LM.R_ELBOW, E);
  both(f, LM.L_HIP, LM.R_HIP, H); both(f, LM.L_KNEE, LM.R_KNEE, K); both(f, LM.L_ANKLE, LM.R_ANKLE, A);
  put(f, LM.NOSE, S[0] + 0.03, S[1] - 0.1);
  return f;
}

/** a — угол подъёма линии таз→плечо над горизонтом (0 — лёжа), headExtra — дополнительный подъём только головы. */
export function absPose(a, { headExtra = 0 } = {}) {
  const f = blank(); const H = [0.5, 0.8];
  const S = [H[0] - 0.28 * Math.cos(a * DEG), H[1] - 0.28 * Math.sin(a * DEG)];
  const K = [H[0] + 0.22 * Math.cos(55 * DEG), H[1] - 0.22 * Math.sin(55 * DEG)];
  const A = [K[0] + 0.18, H[1]];
  both(f, LM.L_SHOULDER, LM.R_SHOULDER, S); both(f, LM.L_HIP, LM.R_HIP, H); both(f, LM.L_KNEE, LM.R_KNEE, K); both(f, LM.L_ANKLE, LM.R_ANKLE, A);
  put(f, LM.NOSE, S[0] - 0.1 * Math.cos((a + 8) * DEG), S[1] - 0.1 * Math.sin((a + 8) * DEG) - headExtra);
  return f;
}

// ---- траектории ----
const ease = (u) => 0.5 - 0.5 * Math.cos(Math.PI * Math.min(Math.max(u, 0), 1));

/** Значения параметра: пауза в старте → к bottom за down мс → удержание hold мс → обратно за up мс → пауза в конце. */
export function cycleValues(start, bottom, { down = 1000, hold = 150, up = 1000, pre = 700, post = 700, fps = FPS } = {}) {
  const out = [];
  const n = (ms) => Math.max(1, Math.round(ms * fps / 1000));
  for (let i = 0; i < n(pre); i++) out.push(start);
  for (let i = 1; i <= n(down); i++) out.push(start + (bottom - start) * ease(i / n(down)));
  for (let i = 0; i < n(hold); i++) out.push(bottom);
  for (let i = 1; i <= n(up); i++) out.push(bottom + (start - bottom) * ease(i / n(up)));
  for (let i = 0; i < n(post); i++) out.push(start);
  return out;
}

/** Детерминированный «шум» ±amp (не зависит от Math.random). */
export const noise = (i, amp) => amp * (Math.sin(i * 12.9898) * 0.6 + Math.sin(i * 78.233 + 1.7) * 0.4);

/** Прогоняет значения через построитель позы и анализатор; возвращает последний результат. Время идёт от t0 с шагом 1000/FPS. */
export function play(analyzer, values, poseFn, { t0 = 0, jitter = 0, fps = FPS } = {}) {
  let last = null, t = t0;
  values.forEach((v, i) => {
    const val = jitter ? v + noise(i, jitter) : v;
    const f = poseFn(val); f.t = t; t += 1000 / fps;
    last = analyzer.update(f);
  });
  return { last, t };
}
export const frameAt = (poseFn, v, t) => { const f = poseFn(v); f.t = t; return f; };
export const emptyFrame = (t) => ({ t, aspect: 1, lm: null, world: null });

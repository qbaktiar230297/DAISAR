// Обученная модель глубины приседания: по картинке оценивает угол бёдер к полу (0° — параллельно, меньше нуля — ниже).
// Сравнивает нижнюю точку повтора со стойкой самого человека и учитывает ракурс: спереди и с высоты перспектива «поднимает»
// таз над коленями, поэтому модель смотрит, как развёрнуты плечи и насколько носки на картинке ниже пяток.
// Обучение: scripts/train-squats.py, проверка: scripts/evaluate-squats.mjs. Данные и точность: docs/AI_FITNESS.md.
import { clamp, quadratic } from './math.js';

// <weights> записывает scripts/train-squats.py, руками не менять
const WEIGHTS = {
  people: 19, repetitions: 1002,
  mean: [0.5181, 0.2501, 0.3580, 0.0280], scale: [0.1857, 0.3621, 0.1973, 0.0709],
  low: [0.063, -0.898, 0.000, -0.213], high: [0.978, 1.149, 0.673, 0.253],
  bias: 12.0198,
  terms: [[0, 8.7526], [1, 11.4199], [2, 0.1457], [3, -7.4148], [0, 0, 4.6905], [0, 1, -7.8979], [0, 2, 0.9046], [0, 3, 2.9261], [1, 1, 4.1962], [1, 2, -1.1782], [1, 3, -2.2510], [2, 2, 0.2039], [2, 3, -0.5666], [3, 3, 0.0813]],
};
// </weights>

/** До какого угла бёдер присед засчитывается. */
export const DEPTH_LIMIT = { standard: 10, strict: 7 };
const HALF_SQUAT = 35;   // менее глубокий присед калибровка не разрешает
const SPREAD = 2.6;      // насколько плавно меняется уверенность возле границы, градусы
const BOW_LEAN = 44;     // наклон корпуса, после которого неглубокий присед — это поклон

/** Признаки повтора: стойка перед ним (base) и его нижняя точка (low). */
export function squatFeatures(base, low) {
  const facing = base.facing ?? 0.3;
  return {
    hip: low.legH / base.legH, thigh: low.thighH / base.thighH, facing,
    foot: base.footH == null ? 0.02 + 0.15 * facing : base.footH / base.legH, // стоп не видно — обычная камера на высоте пояса
    knee: low.knee, lean: low.lean,
  };
}

export const thighAngle = x => quadratic(WEIGHTS, [x.hip, x.thigh, x.facing, x.foot]);

/** Спереди в самом низу MediaPipe ставит таз выше настоящего. Там глубину выдаёт сильно согнутое колено. */
const folded = x => x.facing >= 0.35 && x.hip <= 0.45 && x.knee <= 62;

/** Засчитывать ли повтор. own — личная граница из калибровки: она может быть только мягче общей. */
export function judgeSquat(x, mode, own = null) {
  const common = DEPTH_LIMIT[mode] ?? DEPTH_LIMIT.standard, limit = own === null ? common : clamp(own, common, HALF_SQUAT);
  const angle = thighAngle(x), ok = angle <= limit || folded(x), p = 1 / (1 + Math.exp((angle - limit) / SPREAD));
  return { ok, angle, p: ok ? Math.max(p, 0.5) : p, reason: x.lean > BOW_LEAN ? 'bow' : 'depth' };
}

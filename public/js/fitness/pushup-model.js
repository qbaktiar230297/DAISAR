// Обученная модель глубины отжимания: по картинке оценивает угол плеча (плечо–локоть) к полу.
// 0° — параллельно полу, плечи на уровне локтей; больше нуля — человек не опустился. Нижняя точка сравнивается с верхней
// точкой того же человека, ракурс учитывается по ширине плеч и по тому, насколько стопы на картинке выше кистей.
// Обучение: scripts/train-pushups.py, проверка: scripts/evaluate-exercise.mjs. Данные и точность: docs/AI_FITNESS.md.
import { clamp, quadratic } from './math.js';

// <weights> записывает scripts/train-pushups.py, руками не менять
const WEIGHTS = {
  people: 34347, repetitions: 34347,
  mean: [0.5951, 0.1936, 0.3837, 0.3121], scale: [0.2536, 0.2535, 0.2761, 0.4303],
  low: [-0.169, -0.541, -0.103, -1.730], high: [1.046, 0.734, 1.091, 1.883],
  bias: 20.6238,
  terms: [[0, 13.4321], [1, 12.1098], [2, 2.6633], [3, 2.6737], [0, 0, 0.1241], [0, 1, 1.5228], [0, 2, -4.4687], [0, 3, -1.0468], [1, 1, -0.8167], [1, 2, 3.6162], [1, 3, -0.0087], [2, 2, -0.6773], [2, 3, 1.9641], [3, 3, 0.2174]],
};
// </weights>

/** До какого угла плеча отжимание засчитывается. MediaPipe ставит точку плеча выше сустава, поэтому 0° на картинке — это около 10°. */
export const DEPTH_LIMIT = { standard: 18, strict: 12 };
const HALF_PUSHUP = 40;  // менее глубокое отжимание калибровка не разрешает
const SPREAD = 4;        // насколько плавно меняется уверенность возле границы, градусы

/** Признаки повтора: верхняя точка перед ним (base) и его нижняя точка в долях верхней (low). */
export function pushupFeatures(base, low) {
  const facing = (base.width ?? 0) / base.height, sides = ['left', 'right'].filter(s => base[s]);
  const wristY = sides.reduce((sum, s) => sum + base[s].wrist.y, 0) / sides.length;
  return {
    height: low.height, upper: low.upper, facing,
    feet: base.ankleY == null ? 0.2 + 0.45 * facing : (wristY - base.ankleY) / base.height, // ног не видно — обычная камера низко
  };
}

export const armAngle = x => quadratic(WEIGHTS, [x.height, x.upper, x.facing, x.feet]);

/** Засчитывать ли повтор. own — личная граница из калибровки: она может быть только мягче общей. */
export function judgePushup(x, mode, own = null) {
  const common = DEPTH_LIMIT[mode] ?? DEPTH_LIMIT.standard, limit = own === null ? common : clamp(own, common, HALF_PUSHUP);
  const angle = armAngle(x);
  return { ok: angle <= limit, angle, p: 1 / (1 + Math.exp((angle - limit) / SPREAD)), reason: 'depth' };
}

// Скакалка: корпус при прыжках описывает волну, каждая её вершина — один прыжок, с двух ног или с ноги на ногу.
// Всё меряется в длинах корпуса самого человека, поэтому рост и расстояние до камеры не важны.
// Границы подобраны на записях UCF101 и проверены на других людях, числа — в docs/AI_FITNESS.md.
import { LM, Pose } from '../fitness/pose.js';
import { median } from '../fitness/math.js';

const MIN_TURN = 0.045;              // меньшее движение — дрожание распознавания, а не разворот волны
const MIN_SWING = 0.10;              // средняя высота прыжка в серии; при ходьбе корпус качается слабее
const MIN_STEP_MS = 200, MAX_STEP_MS = 1100; // от 300 до 55 прыжков в минуту
const RHYTHM = 0.5;                  // насколько прыжок может отличаться по длительности от обычного в серии
const START = 3;                     // столько ровных прыжков подряд начинают серию, они засчитываются сразу все
const MAX_DRIFT = 0.45;              // сдвиг в сторону за прыжок: больше — человек идёт
const LOST_MS = 400;
const middle = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

export class RopeCounter {
  constructor() { this.reps = this.best = this.series = this.pace = 0; this.torso = null; this.drop(); }

  /** Серия закончилась: человек остановился, ушёл или пропал из кадра. */
  drop() { this.series = this.pace = 0; this.tops = []; this.turn = null; this.up = false; this.feet = []; this.lastSeen = null; }

  update(frame) {
    const pose = new Pose(frame, 0.5), points = [LM.L_SHOULDER, LM.R_SHOULDER, LM.L_HIP, LM.R_HIP].map(id => pose.pt(id));
    if (points.some(p => !p)) {
      if (this.lastSeen !== null && frame.t - this.lastSeen > LOST_MS) this.drop();
      return { ...this.result('Покажите в кадре тело целиком, вместе со стопами.'), status: 'low-visibility' };
    }
    if (this.lastSeen !== null && frame.t - this.lastSeen > LOST_MS) this.drop();
    this.lastSeen = frame.t;
    const shoulders = middle(points[0], points[1]), hips = middle(points[2], points[3]), torso = Math.hypot(shoulders.x - hips.x, shoulders.y - hips.y);
    if (!(torso > 0.05)) return this.result('Подойдите ближе к камере.');
    this.torso = this.torso === null || Math.abs(torso / this.torso - 1) > 0.5 ? torso : this.torso + 0.03 * (torso - this.torso);
    this.follow({ t: frame.t, height: -(shoulders.y + hips.y) / 2 / this.torso, x: hips.x / this.torso }, pose);
    if (this.series && frame.t - this.tops.at(-1).t > MAX_STEP_MS) { this.series = this.pace = 0; this.tops = []; }
    return this.result(this.series ? 'Держите темп: считается каждый прыжок.' : this.still ? 'Отрывайте стопы от пола.' : 'Начинайте прыгать. Серия засчитывается с третьего ровного прыжка.');
  }

  /** Разворот волны засчитан, когда корпус ушёл от крайней точки больше порога. Порог растёт вместе с высотой прыжков. */
  follow(now, pose) {
    const ankles = [LM.L_ANKLE, LM.R_ANKLE].map(id => pose.pt(id));
    this.feet.push({ t: now.t, left: ankles[0]?.y ?? null, right: ankles[1]?.y ?? null });
    if (this.feet.length > 90) this.feet.shift();
    this.turn ??= { ...now };
    const last = this.tops.at(-1), usual = median(this.tops.slice(-6).map(top => top.step).filter(Number.isFinite));
    const late = last && usual && now.t - last.t > 1.25 * usual; // обычной высоты прыжка нет слишком долго: возможно, прыжки стали ниже
    const threshold = Math.max(MIN_TURN, (late ? 0.12 : 0.35) * (median(this.tops.slice(-6).map(top => top.swing).filter(Number.isFinite)) || 0));
    if (this.up ? now.height > this.turn.height : now.height < this.turn.height) { this.turn = { ...now }; return; }
    if (Math.abs(now.height - this.turn.height) < threshold) return;
    if (this.up) this.top(this.turn); else this.bottom = this.turn;
    this.up = !this.up; this.turn = { ...now };
  }

  top(at) {
    const last = this.tops.at(-1), step = last ? at.t - last.t : null, usual = median(this.tops.slice(-6).map(top => top.step).filter(Number.isFinite));
    if (step !== null && step < MIN_STEP_MS) { if (at.height > last.height) Object.assign(last, { t: at.t, height: at.height }); return; }
    const top = { t: at.t, height: at.height, x: at.x, step, swing: this.bottom ? at.height - this.bottom.height : null, counted: false };
    if (step === null || step > MAX_STEP_MS || Math.abs(at.x - last.x) > MAX_DRIFT) { this.series = this.pace = 0; this.tops = [{ ...top, step: null }]; return; }
    // темп сменился: прошлый прыжок остаётся началом нового ритма, повторно он не считается
    this.tops = usual && Math.abs(step - usual) > RHYTHM * usual ? [{ ...last, step: null }, top] : [...this.tops, top].slice(-12);
    if (this.tops.length < START || median(this.tops.map(t => t.swing).filter(Number.isFinite)) < MIN_SWING) return;
    this.still = !this.feetMove(this.tops[0].t);
    if (this.still) return;
    for (const jump of this.tops) if (!jump.counted) { jump.counted = true; this.reps++; this.series++; }
    this.best = Math.max(this.best, this.series);
    this.pace = Math.round(60_000 / median(this.tops.slice(-6).map(t => t.step).filter(Number.isFinite)));
  }

  /** Приседать в такт, не отрывая ног, — не прыжки. Если стоп не видно, верим движению корпуса. */
  feetMove(from) {
    const range = side => { const list = this.feet.filter(f => f.t >= from && f[side] !== null).map(f => f[side]); return list.length < 4 ? null : (Math.max(...list) - Math.min(...list)) / this.torso; };
    const ranges = [range('left'), range('right')].filter(Number.isFinite);
    return !ranges.length || Math.max(...ranges) >= 0.05;
  }

  result(hint) { return { reps: this.reps, attempts: 0, hint, stats: { longest: this.best, pace: this.pace } }; }
}

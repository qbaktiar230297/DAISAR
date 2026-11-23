// Сглаживание координат суставов: адаптивный фильтр One Euro (меньше дрожания в покое, малая задержка в движении)
// и отсечение нереалистичных скачков. Чистая логика, время приходит из кадра (мс) — результат детерминирован.
import { isNum } from './math.js';

const alphaFor = (cutoff, dtSec) => { const tau = 1 / (2 * Math.PI * cutoff); return 1 / (1 + tau / dtSec); };

export class OneEuro {
  constructor({ minCutoff = 1.2, beta = 8, dCutoff = 1 } = {}) { Object.assign(this, { minCutoff, beta, dCutoff }); this.reset(); }
  reset() { this.x = null; this.dx = 0; this.t = null; }
  filter(v, tMs) {
    if (!isNum(v)) return this.x;
    if (this.x === null || this.t === null) { this.x = v; this.t = tMs; this.dx = 0; return v; }
    const dt = Math.max((tMs - this.t) / 1000, 1e-3);
    const rawD = (v - this.x) / dt;
    this.dx += alphaFor(this.dCutoff, dt) * (rawD - this.dx);
    const cutoff = this.minCutoff + this.beta * Math.abs(this.dx);
    this.x += alphaFor(cutoff, dt) * (v - this.x);
    this.t = tMs;
    return this.x;
  }
}

/**
 * Сглаживает кадр целиком (normalized + world). Параметры:
 *  maxJump — максимальное допустимое смещение точки между кадрами в долях высоты кадра (при dt ≤ jumpDtMs);
 *  более сильный скачок считается выбросом и игнорируется, если не повторяется jumpAcceptFrames кадров подряд.
 */
export class LandmarkSmoother {
  constructor({ minCutoff = 1.2, beta = 8, maxJump = 0.28, jumpDtMs = 120, jumpAcceptFrames = 3 } = {}) {
    Object.assign(this, { minCutoff, beta, maxJump, jumpDtMs, jumpAcceptFrames });
    this.filters = new Map();
    this.outliers = new Map();
    this.last = null;
  }
  reset() { this.filters.clear(); this.outliers.clear(); this.last = null; }

  _f(key) { let f = this.filters.get(key); if (!f) { f = new OneEuro({ minCutoff: this.minCutoff, beta: this.beta }); this.filters.set(key, f); } return f; }

  smooth(frame) {
    if (!frame || !Array.isArray(frame.lm)) return frame;
    const { t, aspect = 1 } = frame;
    const dt = this.last ? t - this.last.t : 0;
    const lm = frame.lm.map((p, i) => {
      if (!p || !isNum(p.x) || !isNum(p.y)) return p;
      const fx = this._f(`x${i}`), fy = this._f(`y${i}`);
      let { x, y } = p;
      if (fx.x !== null && dt > 0 && dt <= this.jumpDtMs && (p.v ?? 1) > 0.3) {
        const jump = Math.hypot((x - fx.x) * aspect, y - fy.x);
        if (jump > this.maxJump) {
          const n = (this.outliers.get(i) || 0) + 1;
          if (n < this.jumpAcceptFrames) { this.outliers.set(i, n); return { ...p, x: fx.x, y: fy.x, outlier: true }; }
        }
      }
      this.outliers.delete(i);
      return { ...p, x: fx.filter(x, t), y: fy.filter(y, t), z: isNum(p.z) ? this._f(`z${i}`).filter(p.z, t) : p.z };
    });
    const world = Array.isArray(frame.world) ? frame.world.map((p, i) => (p && isNum(p.x) && isNum(p.y) && isNum(p.z)
      ? { ...p, x: this._f(`wx${i}`).filter(p.x, t), y: this._f(`wy${i}`).filter(p.y, t), z: this._f(`wz${i}`).filter(p.z, t) } : p)) : frame.world;
    const out = { ...frame, lm, world };
    this.last = out;
    return out;
  }
}

/** Функция для разовых вызовов (в тестах): новое сглаживание на каждый вызов. */
export function smoothLandmarks(frames, opts) {
  const s = new LandmarkSmoother(opts);
  return frames.map(f => s.smooth(f));
}

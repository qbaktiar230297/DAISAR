// Скакалка и выпады. Движение разбирают счётчики vision/rope.js и vision/lunge.js (они же работают в «Разборе видео»),
// здесь — общий для тренера вид: голос, подсказки, подходы, несколько камер.
import { BaseAnalyzer } from './base.js';
import { LM, pickSide, sideGroup } from '../pose.js';
import { RopeCounter } from '../../vision/rope.js';
import { LungeCounter } from '../../vision/lunge.js';

const TRUNK = sideGroup('shoulder', 'hip');
const STOPPED_MS = 5000; // столько без выпадов — человек уже не занимается, хотя и стоит в кадре

class MotionAnalyzer extends BaseAnalyzer {
  constructor(id, opts) { super(id, opts); this.startPhase = 'STANDING'; }
  reset() { this.counter = null; this.lastRepAt = null; super.reset(); }
  /** Незаконченное движение отменяется, счёт остаётся. */
  onResetCycle() {
    if (!this.counter) { this.counter = this.makeCounter(); this.counter.onRep = rep => { this.lastRepMs = rep.ms; }; }
    this.counter.drop();
  }
  /** Показатели упражнения для истории: лучшая серия и темп или повторы на каждую ногу. */
  get stats() { return this.counter.result('').stats; }

  update(frame, options) { this.raw = frame; return super.update(frame, options); }
  measure() { return { valid: true, metrics: {}, hint: this.hint }; }
  /** Сглаживание съедает высоту быстрых прыжков, поэтому счётчик получает исходный кадр. */
  step(m, t) {
    const r = this.counter.update({ ...this.raw, t });
    while (this.reps < r.reps) { this.rep = { startT: Number.isFinite(this.lastRepMs) ? t - this.lastRepMs : null }; this.count(t); this.lastRepAt = t; }
    while (this.attempts < r.attempts) this.fail(t, 'depth', r.hint);
    this.rep = null; this.hint = m.hint = r.hint;
    this.phase = this.phaseOf(t);
  }
}

export class RopeAnalyzer extends MotionAnalyzer {
  constructor(opts) { super('rope', opts); this.sayEvery = 10; }
  makeCounter() { return new RopeCounter(); }
  visibility(pose) { return pickSide(pose, TRUNK) ? { ok: true } : { ok: false, hint: 'Покажите тело целиком, вместе со стопами' }; }
  phaseOf() { return this.counter.series ? 'JUMPING' : 'SEARCHING'; }
}

export class LungeAnalyzer extends MotionAnalyzer {
  constructor(opts) { super('lunges', opts); this.highlight = [LM.L_KNEE, LM.R_KNEE]; }
  makeCounter() { return new LungeCounter(); }
  visibility(pose) {
    const seen = (...ids) => ids.some(id => pose.pt(id, 0.3)), hips = pose.pt(LM.L_HIP) && pose.pt(LM.R_HIP);
    return hips && seen(LM.L_KNEE, LM.R_KNEE) && seen(LM.L_ANKLE, LM.R_ANKLE) ? { ok: true } : { ok: false, hint: 'Покажите ноги целиком: таз, колени и стопы' };
  }
  phaseOf(t) { return this.counter.rep ? 'LUNGE' : this.counter.stand === null || (this.lastRepAt !== null && t - this.lastRepAt > STOPPED_MS) ? 'SEARCHING' : 'STANDING'; }
}

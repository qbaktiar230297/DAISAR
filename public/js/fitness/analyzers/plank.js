// Планка: счёт — секунды удержания правильного положения. Фазы: SEARCHING → HOLDING → BROKEN.
// Время копится по меткам кадров (а не по числу кадров). Если положение нарушено дольше допуска (graceMs) — попытка
// завершается и результат фиксируется (как в зачёте); новая попытка — «Сбросить». Короткие помарки в допуск не входят в потерю.
import { BaseAnalyzer, LEVEL } from './base.js';
import { pickSide, sideGroup, SIDE_IDS, LM } from '../pose.js';
import { inclinationFromVertical, calculateBodyAlignment, isNum } from '../math.js';

const BODY = sideGroup('shoulder', 'hip', 'ankle');

export class PlankAnalyzer extends BaseAnalyzer {
  constructor(opts) {
    super('plank', opts);
    this.unit = 'sec';
    this.startPhase = 'HOLDING';
    this.holdMs = 0; this.broken = false;
  }
  reset() { super.reset(); this.holdMs = 0; this.broken = false; }
  onResetCycle() { this.badSince = null; this.lastT = null; this.warning = false; }

  visibility(pose) {
    const body = pickSide(pose, BODY);
    if (!body) return { ok: false, hint: 'Покажите всё тело: плечи, таз и лодыжки' };
    return { ok: true, body };
  }

  measure(pose) {
    const v = this.visibility(pose); const side = v.body === 'right' ? 'right' : 'left';
    const sh = pose.pt(SIDE_IDS.shoulder[side]), hp = pose.pt(SIDE_IDS.hip[side]), an = pose.pt(SIDE_IDS.ankle[side]);
    const incl = inclinationFromVertical(sh, an); // наклон всего тела: упор лёжа — почти горизонталь
    const align = calculateBodyAlignment(sh, hp, an);
    if (incl === null || !align) return { valid: false, hint: 'Не удаётся уверенно определить положение тела' };
    const { cfg } = this;
    const metrics = { bodyAngle: align.angle, deviation: align.deviation, incl };
    this.highlight = [LM.L_HIP, LM.R_HIP, LM.L_SHOULDER, LM.R_SHOULDER];
    if (incl < cfg.plankMinInclination) return { valid: false, hint: 'Прими упор лёжа и повернись к камере боком', metrics };
    const good = align.angle >= cfg.bodyLineMin && Math.abs(align.deviation) <= cfg.maxDeviation;
    return { valid: true, primary: align.angle, good, sag: align.deviation > 0, align, metrics };
  }

  step(m, t) {
    const { cfg } = this; const dt = this.lastT == null ? 0 : Math.min(t - this.lastT, 200); this.lastT = t;
    if (this.broken) { this.phase = 'BROKEN'; return; }
    if (this.phase === 'SEARCHING') {
      if (this.held('start', m.good, t, this.tcfg.startHoldMs)) { this.phase = 'HOLDING'; this.badSince = null; this.say('ready', 'Держите планку', LEVEL.info, { speak: false }); }
      else this.say('start', 'Прими планку: корпус прямой, тело боком к камере', LEVEL.info, { cooldownMs: 3000, speak: false });
      return;
    }
    if (m.good) {
      this.badSince = null; this.warning = false; this.holdMs += dt;
      const sec = Math.floor(this.holdMs / 1000);
      if (sec > this.reps) { this.reps = sec; this.completedNow = true; this.quality = 'ok'; this.qualityUntil = t + 400; }
      return;
    }
    // положение нарушено: короткая помарка допускается, затем попытка завершается
    this.badSince = this.badSince ?? t; this.warning = true;
    this.say('body', m.sag ? 'Подними таз — корпус ровно' : 'Опусти таз — корпус ровно', LEVEL.warn, { cooldownMs: 3000, priority: 2 });
    if (t - this.badSince >= cfg.graceMs) {
      this.broken = true; this.phase = 'BROKEN'; this.warning = false;
      this.repLog.push({ failed: true, t, reason: 'broken', seconds: this.reps });
      this.attempts++; this.quality = 'bad'; this.qualityUntil = t + 2000;
      this.say('end', `Планка завершена: ${this.reps} с`, LEVEL.error, { cooldownMs: 0, priority: 3 });
    }
  }
}

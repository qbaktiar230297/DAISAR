// Отжимания. Фазы: TOP → DESCENDING → BOTTOM → ASCENDING → TOP. Сигнал — угол локтя; дополнительно проверяется упор лёжа
// (торс близок к горизонтали) и линия плечо–таз–лодыжка (провисание/«домик» — предупреждение, не блокировка).
import { BaseAnalyzer, LEVEL } from './base.js';
import { pickSide, overSides, sideGroup, SIDE_IDS, LM } from '../pose.js';
import { inclinationFromVertical, calculateBodyAlignment, isNum } from '../math.js';

const ARM = sideGroup('shoulder', 'elbow', 'wrist');
const BODY = sideGroup('shoulder', 'hip', 'ankle');

export class PushupAnalyzer extends BaseAnalyzer {
  constructor(opts) {
    super('pushups', opts);
    this.startPhase = 'TOP';
    this.calibKeys = { low: 'bottomElbow', lowExit: 'bottomElbowExit', high: 'topElbow', highExit: 'topElbowExit' };
    this.defCalibLimits = { bottom: [80, 115], top: [150, 172] };
  }
  onResetCycle() { this.bodyBadSince = null; this.warning = false; this.topRef = null; }

  visibility(pose) {
    const arms = pickSide(pose, ARM), body = pickSide(pose, BODY);
    if (!arms) return { ok: false, hint: 'Покажите руки полностью: плечи, локти и кисти' };
    if (!body) return { ok: false, hint: 'Покажите всё тело: плечи, таз и лодыжки' };
    return { ok: true, arms, body };
  }

  measure(pose) {
    const { cfg } = this;
    const v = this.visibility(pose);
    const elbow = overSides(v.arms, s => pose.angle(SIDE_IDS.shoulder[s], SIDE_IDS.elbow[s], SIDE_IDS.wrist[s]));
    const sh = pose.mid(LM.L_SHOULDER, LM.R_SHOULDER, 0.3) || pose.pt(v.body === 'right' ? LM.R_SHOULDER : LM.L_SHOULDER);
    const hp = pose.mid(LM.L_HIP, LM.R_HIP, 0.3) || pose.pt(v.body === 'right' ? LM.R_HIP : LM.L_HIP);
    const an = pose.mid(LM.L_ANKLE, LM.R_ANKLE, 0.3) || pose.pt(v.body === 'right' ? LM.R_ANKLE : LM.L_ANKLE);
    if (!isNum(elbow) || !sh || !hp || !an) return { valid: false, hint: 'Не удаётся уверенно определить положение тела' };
    const incl = inclinationFromVertical(sh, an); // наклон всего тела (плечо→лодыжка): провисание таза не должно «ломать» упор лёжа
    const align = calculateBodyAlignment(sh, hp, an);
    const torso = pose.torsoLength(0.3);
    const metrics = { elbow, incl, bodyAngle: align?.angle ?? null, deviation: align?.deviation ?? null, torso };
    if (torso !== null && torso > cfg.scaleTooCloseTorso) return { valid: false, hint: 'Отойди немного от камеры', metrics };
    const plank = incl !== null && incl >= cfg.plankMinInclination;
    if (!plank) return { valid: false, hint: 'Прими упор лёжа и повернись к камере боком', metrics };
    this.highlight = [LM.L_ELBOW, LM.R_ELBOW, LM.L_SHOULDER, LM.R_SHOULDER];
    return { valid: true, primary: elbow, elbow, align, metrics };
  }

  step(m, t) {
    const { cfg } = this; const e = m.elbow; const P = this.phase;
    this.checkBody(m, t);
    if (P === 'SEARCHING') {
      if (this.held('start', e >= cfg.topElbow, t, this.tcfg.startHoldMs)) { this.phase = 'TOP'; this.say('ready', 'Готово. Начинайте', LEVEL.info, { priority: 1, speak: false }); }
      else this.say('start', 'Прими упор лёжа, руки прямые', LEVEL.info, { cooldownMs: 3000, speak: false });
      return;
    }
    if (P === 'TOP') {
      this.rep = null;
      this.topRef = this.topRef == null ? e : 0.8 * this.topRef + 0.2 * e;
      if (e < cfg.topElbowExit) { this.phase = 'DESCENDING'; this.rep = { startT: t, min: e, max: Math.max(this.topRef, e) }; }
      return;
    }
    const r = this.rep || (this.rep = { startT: t, min: e, max: e });
    r.min = Math.min(r.min, e); r.max = Math.max(r.max, e);
    if (P === 'DESCENDING') {
      if (e <= cfg.bottomElbow) { this.phase = 'BOTTOM'; r.bottomT = t; }
      else if (e >= cfg.topElbow) {
        if (r.min <= cfg.topElbowExit - 15) this.fail(t, 'depth', 'Опустись ниже'); // лёгкое покачивание руками — не попытка
        this.phase = 'TOP'; this.rep = null;
      }
      return;
    }
    if (P === 'BOTTOM') {
      if (e <= cfg.bottomElbow) r.bottomT = r.bottomT ?? t;
      if (e >= cfg.bottomElbowExit) {
        if (t - (r.bottomT ?? t) >= cfg.minBottomMs) { this.phase = 'ASCENDING'; r.ascT = t; }
        else this.phase = 'DESCENDING'; // касание порога на один-два кадра — шум
      }
      return;
    }
    if (P === 'ASCENDING') {
      if (e <= cfg.bottomElbow) { this.phase = 'BOTTOM'; r.bottomT = t; return; }
      if (e >= cfg.topElbow) {
        const range = r.max - r.min, dur = t - r.startT;
        if (range >= cfg.minRangeDeg && dur >= cfg.minRepMs && dur <= cfg.maxRepMs) this.count(t, { range: Math.round(range), min: Math.round(r.min) });
        else if (dur < cfg.minRepMs) { /* дребезг сигнала, а не попытка */ }
        else this.fail(t, 'incomplete', 'Выполни полное повторение');
        this.phase = 'TOP'; this.rep = null;
      }
    }
  }

  checkBody(m, t) {
    const { cfg } = this;
    const moving = ['DESCENDING', 'BOTTOM', 'ASCENDING'].includes(this.phase);
    const dev = m.align?.deviation, ang = m.align?.angle;
    let bad = null;
    if (moving && isNum(dev) && isNum(ang) && ang < cfg.bodyLineMin) { if (dev > cfg.sagDeviation) bad = 'sag'; else if (dev < -cfg.pikeDeviation) bad = 'pike'; }
    if (bad) { this.bodyBadSince = this.bodyBadSince ?? t; if (t - this.bodyBadSince >= cfg.bodyWarnMs) { this.warning = true; this.say('body', 'Держи корпус ровно', LEVEL.warn, { cooldownMs: 3000, priority: 2 }); } }
    else { this.bodyBadSince = null; this.warning = false; }
  }
}

// Приседания. Фазы: STANDING → DESCENDING → SQUAT_BOTTOM → ASCENDING → STANDING. Низ определяется сочетанием признаков:
// угол колена, глубина (таз относительно колена) и опускание таза относительно стойки. Один угол не решает.
import { BaseAnalyzer, LEVEL } from './base.js';
import { pickSide, overSides, sideGroup, SIDE_IDS, LM } from '../pose.js';
import { inclinationFromVertical, distance, isNum } from '../math.js';

const LEG = sideGroup('hip', 'knee', 'ankle');

export class SquatAnalyzer extends BaseAnalyzer {
  constructor(opts) {
    super('squats', opts);
    this.startPhase = 'STANDING';
    this.calibKeys = { low: 'bottomKnee', lowExit: 'bottomKneeExit', high: 'standKnee', highExit: 'standKneeExit', lowGap: 14, highGap: 10 };
    this.defCalibLimits = { bottom: [85, 125], top: [155, 175] };
  }
  onResetCycle() { this.base = null; this.warning = false; this.leanSince = null; }

  visibility(pose) {
    const legs = pickSide(pose, LEG);
    if (!legs) return { ok: false, hint: 'Покажите ноги полностью: таз, колени и лодыжки' };
    return { ok: true, legs };
  }

  measure(pose) {
    const v = this.visibility(pose);
    const side = (s) => ({ hip: pose.pt(SIDE_IDS.hip[s]), knee: pose.pt(SIDE_IDS.knee[s]), ankle: pose.pt(SIDE_IDS.ankle[s]), sh: pose.pt(SIDE_IDS.shoulder[s], 0.35) });
    const sides = v.legs === 'both' ? ['left', 'right'] : [v.legs];
    const knee = overSides(v.legs, s => pose.angle(SIDE_IDS.hip[s], SIDE_IDS.knee[s], SIDE_IDS.ankle[s]));
    if (!isNum(knee)) return { valid: false, hint: 'Не удаётся уверенно определить положение тела' };
    let hipY = 0, depth = 0, legLen = 0, lean = null, hipAngle = null, n = 0, nl = 0;
    for (const s of sides) {
      const p = side(s); const thigh = distance(p.hip, p.knee), shin = distance(p.knee, p.ankle);
      if (!thigh || !shin) continue;
      hipY += p.hip.y; depth += (p.hip.y - p.knee.y) / thigh; legLen += thigh + shin; n++;
      if (p.sh) { const l = inclinationFromVertical(p.hip, p.sh); if (l !== null) { lean = (lean ?? 0) + l; nl++; } const ha = pose.angle(SIDE_IDS.shoulder[s], SIDE_IDS.hip[s], SIDE_IDS.knee[s], 0.35); if (isNum(ha)) hipAngle = (hipAngle ?? 0) + ha; }
    }
    if (!n) return { valid: false, hint: 'Не удаётся уверенно определить положение тела' };
    hipY /= n; depth /= n; legLen /= n; if (nl) { lean /= nl; hipAngle = hipAngle !== null ? hipAngle / nl : null; }
    const metrics = { knee, hipAngle, depth, lean, hipY, legLen };
    this.highlight = [LM.L_KNEE, LM.R_KNEE, LM.L_HIP, LM.R_HIP];
    return { valid: true, primary: knee, knee, hipAngle, depth, lean, hipY, legLen, metrics };
  }

  atBottom(m) {
    const { cfg } = this;
    const dropOk = !this.base || (m.hipY - this.base.hipY) / this.base.legLen >= cfg.minDropLeg;
    const deepAngle = m.knee <= cfg.bottomKnee;
    const deepByPosition = m.depth >= cfg.parallelDepth && m.knee <= cfg.looseBottomKnee;
    return dropOk && (deepAngle || deepByPosition);
  }

  step(m, t) {
    const { cfg } = this; const k = m.knee; const P = this.phase;
    const standing = k >= cfg.standKnee && (m.hipAngle == null || m.hipAngle >= cfg.standHip);
    if (P === 'SEARCHING') {
      if (this.held('start', standing, t, this.tcfg.startHoldMs)) { this.phase = 'STANDING'; this.base = { hipY: m.hipY, legLen: m.legLen }; this.say('ready', 'Готово. Приседайте', LEVEL.info, { speak: false }); }
      else this.say('start', 'Встаньте прямо, ноги целиком в кадре', LEVEL.info, { cooldownMs: 3000, speak: false });
      return;
    }
    if (P === 'STANDING') {
      this.rep = null;
      if (standing) this.base = { hipY: this.base ? 0.85 * this.base.hipY + 0.15 * m.hipY : m.hipY, legLen: this.base ? 0.85 * this.base.legLen + 0.15 * m.legLen : m.legLen };
      if (k < cfg.standKneeExit) { this.phase = 'DESCENDING'; this.rep = { startT: t, min: k, maxDepth: m.depth }; }
      return;
    }
    const r = this.rep || (this.rep = { startT: t, min: k, maxDepth: m.depth });
    r.min = Math.min(r.min, k); r.maxDepth = Math.max(r.maxDepth, m.depth);
    this.checkLean(m, t);
    if (P === 'DESCENDING') {
      if (this.atBottom(m)) { this.phase = 'SQUAT_BOTTOM'; r.bottomT = t; }
      else if (k >= cfg.standKnee) {
        if (r.min <= cfg.standKneeExit - 12) this.fail(t, 'depth', 'Присядь глубже');
        this.phase = 'STANDING'; this.rep = null;
      }
      return;
    }
    if (P === 'SQUAT_BOTTOM') {
      if (this.atBottom(m)) r.bottomT = r.bottomT ?? t;
      if (k >= cfg.bottomKneeExit) {
        if (t - (r.bottomT ?? t) >= cfg.minBottomMs) { this.phase = 'ASCENDING'; } else this.phase = 'DESCENDING';
      }
      return;
    }
    if (P === 'ASCENDING') {
      if (this.atBottom(m) && k <= cfg.bottomKnee) { this.phase = 'SQUAT_BOTTOM'; return; }
      if (standing) {
        const dur = t - r.startT;
        if (dur >= cfg.minRepMs && dur <= cfg.maxRepMs) this.count(t, { min: Math.round(r.min), depth: Number(r.maxDepth.toFixed(2)) });
        else if (dur > cfg.maxRepMs) this.fail(t, 'slow', 'Вернись в исходное положение быстрее');
        this.phase = 'STANDING'; this.rep = null;
      }
    }
  }

  checkLean(m, t) {
    const { cfg } = this;
    if (m.lean != null && m.lean > cfg.trunkMaxLean) { this.leanSince = this.leanSince ?? t; if (t - this.leanSince > 400) { this.warning = true; this.say('lean', 'Держи корпус устойчиво', LEVEL.warn, { cooldownMs: 3500, priority: 2 }); } }
    else { this.leanSince = null; this.warning = false; }
  }
}

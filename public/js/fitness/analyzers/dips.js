// Брусья. Фазы: TOP_SUPPORT → DESCENDING → BOTTOM → ASCENDING → TOP_SUPPORT. Отличие от отжиманий — геометрия опоры:
// корпус близок к вертикали, плечи выше кистей (отжимания: корпус горизонтален). Упражнение выбирает пользователь,
// автоматически «угадывать» его по одному кадру анализатор не пытается.
import { BaseAnalyzer, LEVEL } from './base.js';
import { pickSide, overSides, sideGroup, SIDE_IDS, LM } from '../pose.js';
import { TimeWindow, inclinationFromVertical, isNum, mean } from '../math.js';

const ARM = sideGroup('shoulder', 'elbow', 'wrist');

export class DipAnalyzer extends BaseAnalyzer {
  constructor(opts) {
    super('dips', opts);
    this.startPhase = 'TOP_SUPPORT';
    this.calibKeys = { low: 'bottomElbow', lowExit: 'bottomElbowExit', high: 'topElbow', highExit: 'topElbowExit', lowGap: 14, highGap: 12 };
    this.defCalibLimits = { bottom: [75, 112], top: [150, 172] };
  }
  onResetCycle() { this.sway = new TimeWindow(1500); this.warning = false; this.baseShY = null; }

  visibility(pose) {
    const arms = pickSide(pose, ARM);
    if (!arms) return { ok: false, hint: 'Покажите руки полностью: плечи, локти и кисти' };
    const hip = pose.vis(LM.L_HIP) >= pose.minVis || pose.vis(LM.R_HIP) >= pose.minVis;
    if (!hip) return { ok: false, hint: 'Покажите корпус до таза' };
    return { ok: true, arms };
  }

  measure(pose, t) {
    const v = this.visibility(pose);
    const sides = v.arms === 'both' ? ['left', 'right'] : [v.arms];
    const elbow = overSides(v.arms, s => pose.angle(SIDE_IDS.shoulder[s], SIDE_IDS.elbow[s], SIDE_IDS.wrist[s]));
    const shY = mean(sides.map(s => pose.pt(SIDE_IDS.shoulder[s])?.y));
    const wrY = mean(sides.map(s => pose.pt(SIDE_IDS.wrist[s])?.y));
    const sh = pose.mid(LM.L_SHOULDER, LM.R_SHOULDER, 0.3) || pose.pt(LM.L_SHOULDER, 0.3) || pose.pt(LM.R_SHOULDER, 0.3);
    const hp = pose.mid(LM.L_HIP, LM.R_HIP, 0.3) || pose.pt(LM.L_HIP, 0.3) || pose.pt(LM.R_HIP, 0.3);
    const torso = pose.torsoLength(0.3);
    if (!isNum(elbow) || !isNum(shY) || !isNum(wrY) || !sh || !hp || !torso) return { valid: false, hint: 'Не удаётся уверенно определить положение тела' };
    const incl = inclinationFromVertical(hp, sh);
    const gap = (wrY - shY) / torso; // >0 — плечи выше кистей
    const knee = pose.mid(LM.L_KNEE, LM.R_KNEE, 0.35) || pose.pt(LM.L_KNEE, 0.35) || pose.pt(LM.R_KNEE, 0.35);
    if (knee) this.sway.push(t, (knee.x - hp.x) / torso);
    const swayRange = this.sway.span > 400 ? this.sway.range() : 0;
    const metrics = { elbow, gap, incl, shY, torso, swayRange };
    this.highlight = [LM.L_ELBOW, LM.R_ELBOW, LM.L_SHOULDER, LM.R_SHOULDER];
    if (incl === null || incl > this.cfg.torsoMaxInclination) return { valid: false, hint: 'Прими упор на брусьях: корпус вертикально', metrics };
    return { valid: true, primary: elbow, elbow, gap, shY, torso, swayRange, metrics };
  }

  step(m, t) {
    const { cfg } = this; const e = m.elbow; const P = this.phase;
    const swaying = m.swayRange > cfg.swayMax;
    this.warning = swaying && P !== 'SEARCHING';
    if (this.warning) this.say('sway', 'Избегай сильного раскачивания', LEVEL.warn, { cooldownMs: 3500, priority: 2 });
    const support = e >= cfg.topElbow && m.gap >= cfg.supportGapMin;
    const drop = this.baseShY == null ? 0 : (m.shY - this.baseShY) / m.torso; // >0 — плечи опустились
    const atBottom = e <= cfg.bottomElbow && drop >= cfg.minDropTorso;
    if (P === 'SEARCHING') {
      if (this.held('start', support, t, this.tcfg.startHoldMs)) { this.phase = 'TOP_SUPPORT'; this.baseShY = m.shY; this.say('ready', 'Готово. Опускайтесь', LEVEL.info, { speak: false }); }
      else this.say('start', 'Прими упор на брусьях, руки прямые', LEVEL.info, { cooldownMs: 3000, speak: false });
      return;
    }
    if (P === 'TOP_SUPPORT') {
      this.rep = null;
      if (support) this.baseShY = this.baseShY == null ? m.shY : 0.85 * this.baseShY + 0.15 * m.shY;
      if (e < cfg.topElbowExit) { this.phase = 'DESCENDING'; this.rep = { startT: t, min: e, max: Math.max(e, this.topRef ?? e), minGap: m.gap }; }
      else this.topRef = this.topRef == null ? e : 0.8 * this.topRef + 0.2 * e;
      return;
    }
    const r = this.rep || (this.rep = { startT: t, min: e, max: e });
    r.min = Math.min(r.min, e); r.max = Math.max(r.max, e);
    if (P === 'DESCENDING') {
      if (atBottom) { this.phase = 'BOTTOM'; r.bottomT = t; }
      else if (e >= cfg.topElbow) {
        if (r.min <= cfg.topElbowExit - 15) this.fail(t, 'depth', 'Опустись ниже');
        this.phase = 'TOP_SUPPORT'; this.rep = null;
      }
      return;
    }
    if (P === 'BOTTOM') {
      if (atBottom) r.bottomT = r.bottomT ?? t;
      if (e >= cfg.bottomElbowExit) { if (t - (r.bottomT ?? t) >= cfg.minBottomMs) this.phase = 'ASCENDING'; else this.phase = 'DESCENDING'; }
      return;
    }
    if (P === 'ASCENDING') {
      if (atBottom) { this.phase = 'BOTTOM'; return; }
      if (e >= cfg.topElbow) {
        const range = r.max - r.min, dur = t - r.startT;
        if (range >= cfg.minRangeDeg && dur >= cfg.minRepMs && dur <= cfg.maxRepMs) this.count(t, { min: Math.round(r.min), range: Math.round(range) });
        else if (dur > cfg.maxRepMs) this.fail(t, 'slow', 'Поднимись до верхнего положения');
        this.phase = 'TOP_SUPPORT'; this.rep = null;
      }
    }
  }
}

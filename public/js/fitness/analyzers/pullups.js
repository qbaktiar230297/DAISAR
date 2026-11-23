// Подтягивания. Фазы: DEAD_HANG → PULLING_UP → TOP → LOWERING → DEAD_HANG.
// ВАЖНО: MediaPipe не видит перекладину. Без калибровки «линией хвата» считаются кисти (они держат перекладину), поэтому
// «подбородок выше хвата» — оценка по геометрии тела. Точнее — отметить перекладину (setBar) и не двигать камеру.
import { BaseAnalyzer, LEVEL } from './base.js';
import { pickSide, overSides, sideGroup, SIDE_IDS, LM } from '../pose.js';
import { TimeWindow, isNum, mean } from '../math.js';

const ARM = sideGroup('shoulder', 'elbow', 'wrist');

export class PullupAnalyzer extends BaseAnalyzer {
  constructor(opts = {}) {
    super('pullups', opts);
    this.startPhase = 'DEAD_HANG';
    this.barY = isNum(opts.barY) ? opts.barY : null; // нормализованная y перекладины на кадре (0..1) или null
    this.calibKeys = { low: 'topElbow', lowExit: 'topElbowExit', high: 'hangElbow', highExit: 'hangElbowExit', lowGap: 12, highGap: 12 };
    this.defCalibLimits = { bottom: [60, 100], top: [150, 170] };
  }
  onResetCycle() { this.sway = new TimeWindow(this.cfg?.swayWindowMs || 1500); this.warning = false; this.swaying = false; this.hangRef = null; }
  /** Отметка перекладины пользователем: y на кадре в нормализованных координатах (0 — верх кадра). Камера после этого не должна двигаться. */
  setBar(y) { this.barY = isNum(y) ? Math.min(Math.max(y, 0), 1) : null; }
  get barCalibrated() { return this.barY !== null; }

  visibility(pose) {
    const arms = pickSide(pose, ARM);
    if (!arms) return { ok: false, hint: 'Кисти и плечи должны быть видны' };
    const hip = pose.vis(LM.L_HIP) >= pose.minVis || pose.vis(LM.R_HIP) >= pose.minVis;
    if (!hip) return { ok: false, hint: 'Покажите корпус до таза' };
    return { ok: true, arms };
  }

  measure(pose, t) {
    const v = this.visibility(pose);
    const elbow = overSides(v.arms, s => pose.angle(SIDE_IDS.shoulder[s], SIDE_IDS.elbow[s], SIDE_IDS.wrist[s]));
    const sides = v.arms === 'both' ? ['left', 'right'] : [v.arms];
    const wristY = mean(sides.map(s => pose.pt(SIDE_IDS.wrist[s])?.y));
    const wristX = mean(sides.map(s => pose.pt(SIDE_IDS.wrist[s])?.x));
    const shY = mean(sides.map(s => pose.pt(SIDE_IDS.shoulder[s])?.y));
    const hipM = pose.mid(LM.L_HIP, LM.R_HIP, 0.3) || pose.pt(LM.L_HIP, 0.3) || pose.pt(LM.R_HIP, 0.3);
    const torso = pose.torsoLength(0.3);
    if (!isNum(elbow) || !isNum(wristY) || !isNum(shY) || !torso || !hipM) return { valid: false, hint: 'Не удаётся уверенно определить положение тела' };
    const gap = (shY - wristY) / torso; // >0 — плечи ниже кистей (вис)
    const mouth = mean([pose.pt(LM.MOUTH_L, 0.35)?.y, pose.pt(LM.MOUTH_R, 0.35)?.y]);
    const nose = pose.pt(LM.NOSE, 0.35)?.y;
    const chinY = isNum(mouth) ? mouth : isNum(nose) ? nose + 0.15 * torso : null;
    const gripY = this.barY !== null ? this.barY : wristY;
    const chinAbove = isNum(chinY) ? chinY <= gripY + this.cfg.chinTol * torso : null;
    const relX = (hipM.x - wristX) / torso;
    this.sway.push(t, relX);
    const swayRange = this.sway.span > 400 ? this.sway.range() : 0;
    const metrics = { elbow, gap, chinAbove, swayRange, torso, barCalibrated: this.barCalibrated, criterion: this.barCalibrated ? 'bar' : 'wrists' };
    this.highlight = [LM.L_ELBOW, LM.R_ELBOW, LM.L_SHOULDER, LM.R_SHOULDER, LM.NOSE];
    if (this.cfg.wristsMustBeAbove && gap <= 0.05) return { valid: false, hint: 'Кисти должны быть выше плеч — возьмитесь за перекладину', metrics };
    return { valid: true, primary: elbow, elbow, gap, chinAbove, swayRange, metrics };
  }

  step(m, t) {
    const { cfg } = this; const e = m.elbow; const P = this.phase;
    const swaying = m.swayRange > cfg.swayMax;
    this.swaying = swaying; this.warning = swaying && P !== 'SEARCHING';
    if (swaying && P !== 'SEARCHING') this.say('sway', 'Не раскачивайся', LEVEL.warn, { cooldownMs: 3500, priority: 2 });
    const hang = e >= cfg.hangElbow && m.gap >= cfg.hangGapMin;
    const topCond = e <= cfg.topElbow && m.gap <= cfg.topGapMax && m.chinAbove !== false;
    if (P === 'SEARCHING') {
      if (this.held('start', hang && !swaying, t, this.tcfg.startHoldMs)) { this.phase = 'DEAD_HANG'; this.say('ready', 'Готово. Подтягивайтесь', LEVEL.info, { speak: false }); }
      else this.say('start', 'Начни с полного виса', LEVEL.info, { cooldownMs: 3000, speak: false });
      return;
    }
    if (P === 'DEAD_HANG') {
      this.rep = null;
      this.hangRef = this.hangRef == null ? e : 0.8 * this.hangRef + 0.2 * e;
      if (e < cfg.hangElbowExit) { this.phase = 'PULLING_UP'; this.rep = { startT: t, min: e, max: Math.max(this.hangRef, e), minGap: m.gap, swayMax: m.swayRange }; }
      return;
    }
    const r = this.rep || (this.rep = { startT: t, min: e, max: e, minGap: m.gap, swayMax: m.swayRange });
    r.min = Math.min(r.min, e); r.minGap = Math.min(r.minGap, m.gap); r.swayMax = Math.max(r.swayMax, m.swayRange);
    if (P === 'PULLING_UP') {
      if (topCond) { this.phase = 'TOP'; r.topT = t; }
      else if (e >= cfg.hangElbow) {
        if (r.min <= cfg.hangElbowExit - 20) this.fail(t, 'height', 'Поднимись выше');
        this.phase = 'DEAD_HANG'; this.rep = null;
      }
      return;
    }
    if (P === 'TOP') {
      if (topCond) r.topT = r.topT ?? t;
      if (e >= cfg.topElbowExit) { if (t - (r.topT ?? t) >= cfg.minTopMs) this.phase = 'LOWERING'; else this.phase = 'PULLING_UP'; }
      return;
    }
    if (P === 'LOWERING') {
      if (topCond && e <= cfg.topElbow) { this.phase = 'TOP'; return; }
      if (hang) {
        const range = r.max - r.min, dur = t - r.startT;
        if (cfg.swayBlocksCount && r.swayMax > cfg.swayMax) this.fail(t, 'sway', 'Не раскачивайся');
        else if (range >= cfg.minRangeDeg && dur >= cfg.minRepMs && dur <= cfg.maxRepMs) this.count(t, { min: Math.round(r.min), range: Math.round(range), sway: Number(r.swayMax.toFixed(2)) });
        else if (dur > cfg.maxRepMs) this.fail(t, 'slow', 'Полностью опусти тело');
        this.phase = 'DEAD_HANG'; this.rep = null;
      }
    }
  }
}


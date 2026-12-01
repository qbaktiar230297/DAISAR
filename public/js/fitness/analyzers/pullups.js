// Подтягивания. Фазы: DEAD_HANG → PULLING_UP → TOP → LOWERING → DEAD_HANG.
// ВАЖНО: MediaPipe не видит перекладину. Без калибровки «линией хвата» считаются кисти (они держат перекладину), поэтому
// «подбородок выше хвата» — оценка по геометрии тела. Точнее — отметить перекладину (setBar) и не двигать камеру.
import { BaseAnalyzer, LEVEL } from './base.js';
import { overSides, sideGroup, SIDE_IDS, LM } from '../pose.js';
import { TimeWindow, isNum, mean } from '../math.js';

const ARM = sideGroup('shoulder', 'elbow', 'wrist');
const MAX_TOP_FRAME_GAP_MS = 250;
const MIN_BAR_SPAN = 0.06;

function barPoint(point) {
  return point && [point.x, point.y].every(value => isNum(value) && value >= 0 && value <= 1);
}

export class PullupAnalyzer extends BaseAnalyzer {
  constructor(opts = {}) {
    super('pullups', opts);
    this.startPhase = 'DEAD_HANG';
    this.barY = isNum(opts.barY) ? opts.barY : null; // нормализованная y перекладины на кадре (0..1) или null
    this.barLine = null;
    if (opts.barLine) this.setBarLine(opts.barLine.start, opts.barLine.end);
    this.calibKeys = { low: 'topElbow', lowExit: 'topElbowExit', high: 'hangElbow', highExit: 'hangElbowExit', lowGap: 12, highGap: 12 };
    this.defCalibLimits = { bottom: [60, 100], top: [150, 170] };
  }
  onResetCycle() {
    this.sway = new Map();
    this.warning = false; this.swaying = false; this.hangRef = null;
  }
  /** Отметка перекладины пользователем: y на кадре в нормализованных координатах (0 — верх кадра). Камера после этого не должна двигаться. */
  setBar(y) {
    this.barY = isNum(y) ? Math.min(Math.max(y, 0), 1) : null;
    this.barLine = null;
    this.resetCycle();
  }

  setBarLine(first, second) {
    if (!barPoint(first) || !barPoint(second) || Math.abs(first.x - second.x) < MIN_BAR_SPAN) return false;
    const [start, end] = first.x < second.x ? [first, second] : [second, first];
    this.barLine = { start: { ...start }, end: { ...end } };
    this.barY = null;
    this.resetCycle();
    return true;
  }

  get barCalibrated() { return this.barLine !== null || this.barY !== null; }

  barHeightAt(x) {
    if (!this.barLine) return this.barY;
    const { start, end } = this.barLine;
    if (!isNum(x) || x < start.x || x > end.x) return null;
    return start.y + (end.y - start.y) * (x - start.x) / (end.x - start.x);
  }

  update(frame, options) {
    const result = super.update(frame, options);
    if (result.tracking !== 'tracking' && this.holdStart) this.holdStart.start = null;
    if (this.phase === 'PULLING_UP' && this.rep && result.status !== 'active') {
      this.rep.topSince = this.rep.topLast = null;
    }
    return result;
  }

  visibility(pose) {
    const left = ARM.left.every(id => pose.inFrame(id));
    const right = ARM.right.every(id => pose.inFrame(id));
    const arms = left && right ? 'both' : left ? 'left' : right ? 'right' : null;
    if (!arms) return { ok: false, hint: 'Кисти и плечи должны быть видны' };
    if (!pose.inFrame(LM.L_HIP) && !pose.inFrame(LM.R_HIP)) return { ok: false, hint: 'Покажите корпус до таза' };
    return { ok: true, arms };
  }

  measure(pose, t) {
    const v = this.visibility(pose);
    const elbow = overSides(v.arms, s => pose.angle(SIDE_IDS.shoulder[s], SIDE_IDS.elbow[s], SIDE_IDS.wrist[s]));
    const sides = v.arms === 'both' ? ['left', 'right'] : [v.arms];
    const wristY = mean(sides.map(s => pose.pt(SIDE_IDS.wrist[s])?.y));
    const shY = mean(sides.map(s => pose.pt(SIDE_IDS.shoulder[s])?.y));
    const torso = pose.torsoLength(0.3);
    if (!isNum(elbow) || !isNum(wristY) || !isNum(shY) || !torso) return { valid: false, hint: 'Не удаётся уверенно определить положение тела' };
    const gap = (shY - wristY) / torso; // >0 — плечи ниже кистей (вис)
    const headPoint = id => pose.inFrame(id, 0.35) ? pose.pt(id, 0.35) : null;
    const mouth = [headPoint(LM.MOUTH_L), headPoint(LM.MOUTH_R)].filter(Boolean);
    const nose = headPoint(LM.NOSE);
    const chinY = mouth.length ? mean(mouth.map(point => point.y)) : nose ? nose.y + 0.15 * torso : null;
    const chinX = (mouth.length ? mean(mouth.map(point => point.x)) : nose?.x) / pose.aspect;
    const gripY = this.barCalibrated ? this.barHeightAt(chinX) : wristY;
    const barOutside = isNum(chinY) && this.barLine !== null && !isNum(gripY);
    const chinAbove = isNum(chinY) && isNum(gripY) ? chinY <= gripY + this.cfg.chinTol * torso : null;
    const ranges = sides.flatMap(side => {
      const sameHip = SIDE_IDS.hip[side];
      const otherHip = SIDE_IDS.hip[side === 'left' ? 'right' : 'left'];
      const hipId = pose.inFrame(sameHip, 0.3) ? sameHip : otherHip;
      if (!pose.inFrame(hipId, 0.3)) return [];
      const hip = pose.pt(hipId, 0.3);
      const wrist = pose.pt(SIDE_IDS.wrist[side]);
      // Keep the same hip–wrist pairing throughout each window.
      const pair = `${side}:${hipId}`;
      let window = this.sway.get(pair);
      if (!window) {
        window = new TimeWindow(this.cfg.swayWindowMs);
        this.sway.set(pair, window);
      }
      window.push(t, (hip.x - wrist.x) / torso);
      return window.span > 400 ? [window.range()] : [];
    });
    const swayRange = mean(ranges) ?? 0;
    const metrics = { elbow, gap, chinAbove, swayRange, torso, barCalibrated: this.barCalibrated, criterion: this.barCalibrated ? 'bar' : 'wrists' };
    this.highlight = [LM.L_ELBOW, LM.R_ELBOW, LM.L_SHOULDER, LM.R_SHOULDER, LM.NOSE];
    if (this.cfg.wristsMustBeAbove && this.phase === 'SEARCHING' && gap <= 0.05) return { valid: false, hint: 'Кисти должны быть выше плеч — возьмитесь за перекладину', metrics };
    return { valid: true, primary: elbow, elbow, gap, chinAbove, barOutside, swayRange, metrics };
  }

  step(m, t) {
    const { cfg } = this; const e = m.elbow; const P = this.phase;
    const swaying = m.swayRange > cfg.swayMax;
    this.swaying = swaying; this.warning = swaying && P !== 'SEARCHING';
    if (swaying && P !== 'SEARCHING') this.say('sway', 'Не раскачивайся', LEVEL.warn, { cooldownMs: 3500, priority: 2 });
    const hang = e >= cfg.hangElbow && m.gap >= cfg.hangGapMin;
    const topGeometry = e <= cfg.topElbow && m.gap <= cfg.topGapMax;
    const topCond = topGeometry && m.chinAbove === true;
    if (P === 'SEARCHING') {
      if (this.held('start', hang && !swaying, t, this.tcfg.startHoldMs)) { this.phase = 'DEAD_HANG'; this.say('ready', 'Готово. Подтягивайтесь', LEVEL.info, { speak: false }); }
      else this.say('start', 'Начни с полного виса', LEVEL.info, { cooldownMs: 3000, speak: false });
      return;
    }
    if (P === 'DEAD_HANG') {
      this.rep = null;
      if (hang) this.hangRef = this.hangRef == null ? e : 0.8 * this.hangRef + 0.2 * e;
      if (e < cfg.hangElbowExit) { this.phase = 'PULLING_UP'; this.rep = { startT: t, min: e, max: Math.max(this.hangRef ?? e, e), swayMax: m.swayRange }; }
      return;
    }
    const r = this.rep;
    r.min = Math.min(r.min, e); r.swayMax = Math.max(r.swayMax, m.swayRange);
    if (P === 'PULLING_UP') {
      if (topCond) {
        if (r.topLast == null || t - r.topLast > MAX_TOP_FRAME_GAP_MS) r.topSince = t;
        r.topLast = t;
        if (t - r.topSince >= cfg.minTopMs) this.phase = 'TOP';
      } else {
        r.topSince = r.topLast = null;
        if (topGeometry && m.chinAbove === null) {
          if (m.barOutside) {
            r.barOutside = true;
            this.say('bar-coverage', 'Займите место между отметками перекладины', LEVEL.info, { speak: false });
          } else {
            r.headMissing = true;
            this.say('head', 'Покажите голову целиком', LEVEL.info, { speak: false });
          }
        }
        if (m.chinAbove === true && m.gap <= cfg.topGapMax && e > cfg.topElbow && e <= cfg.topElbowExit) {
          r.elbowUnconfirmed = true;
        }
      }
      if (hang) {
        if (r.min <= cfg.hangElbowExit - 20) {
          if (r.barOutside) this.fail(t, 'bar-coverage', 'Займите место между отметками перекладины');
          else if (r.headMissing) this.fail(t, 'head-missing', 'В верхней точке не видно голову');
          else if (r.elbowUnconfirmed) this.fail(t, 'elbow-unconfirmed', 'Не удалось подтвердить сгибание рук. Поставьте камеру немного сбоку.');
          else this.fail(t, 'height', 'Поднимись выше');
        }
        this.phase = 'DEAD_HANG'; this.rep = null;
      }
      return;
    }
    if (P === 'TOP') {
      if (e >= cfg.topElbowExit) this.phase = 'LOWERING';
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


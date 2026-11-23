// Пресс: два варианта — CRUNCH (скручивания) и SITUP (подъёмы корпуса). Фазы: LYING → RISING → TOP → LOWERING → LYING.
// Сигнал — «подъём плеч»: угол линии таз→плечо над горизонтом относительно исходного положения лёжа (калибруется на старте).
// Движение только головой или руками не считается: нос/руки в расчёте подъёма не участвуют.
import { BaseAnalyzer, LEVEL } from './base.js';
import { pickSide, sideGroup, SIDE_IDS, LM } from '../pose.js';
import { elevationAngle, clamp, isNum } from '../math.js';

const TORSO = sideGroup('shoulder', 'hip', 'knee');
const VARIANT_LIMITS = { crunch: { top: [14, 32] }, situp: { top: [42, 72] } };

export class AbsAnalyzer extends BaseAnalyzer {
  constructor(opts = {}) {
    super('abs', { ...opts, variant: opts.variant === 'situp' ? 'situp' : 'crunch' });
    this.startPhase = 'LYING';
  }
  get v() { return this.cfg[this.variant]; }
  onResetCycle() { this.warning = false; this.baseElev = null; this.baseNose = null; }

  visibility(pose) {
    const side = pickSide(pose, TORSO);
    if (!side) return { ok: false, hint: 'Покажите плечи, таз и колени (камера сбоку)' };
    return { ok: true, side };
  }

  measure(pose) {
    const vis = this.visibility(pose);
    const s = vis.side === 'right' ? 'right' : 'left';
    const sh = pose.pt(SIDE_IDS.shoulder[s]), hp = pose.pt(SIDE_IDS.hip[s]);
    const elev = elevationAngle(hp, sh);
    const hipFlex = pose.angle(SIDE_IDS.shoulder[s], SIDE_IDS.hip[s], SIDE_IDS.knee[s]);
    const nose = pose.pt(LM.NOSE, 0.35);
    const headElev = nose ? elevationAngle(sh, nose) : null;
    if (!isNum(elev)) return { valid: false, hint: 'Не удаётся уверенно определить положение тела' };
    const lift = this.baseElev == null ? 0 : elev - this.baseElev;
    const metrics = { elev, lift, hipFlex, headElev };
    this.highlight = [LM.L_SHOULDER, LM.R_SHOULDER, LM.L_HIP, LM.R_HIP];
    return { valid: true, primary: elev - (this.baseElev ?? 0), elev, lift, hipFlex, headElev, metrics };
  }

  step(m, t) {
    const { cfg } = this; const v = this.v; const P = this.phase;
    const lift = m.lift;
    if (P === 'SEARCHING') {
      // лёжа: торс близок к горизонтали; запоминаем исходный угол плеч
      const lying = m.elev <= cfg.lyingMaxElevation;
      if (this.held('start', lying, t, this.tcfg.startHoldMs)) { this.phase = 'LYING'; this.baseElev = m.elev; this.baseNose = m.headElev; this.say('ready', 'Готово. Выполняйте повторения', LEVEL.info, { speak: false }); }
      else { this.baseElev = null; this.say('start', 'Лягте на спину, колени согнуты', LEVEL.info, { cooldownMs: 3000, speak: false }); }
      return;
    }
    if (P === 'LYING') {
      this.rep = null;
      if (lift < v.liftRest) this.baseElev = 0.9 * this.baseElev + 0.1 * m.elev; // исходный угол плеч медленно уточняется; ориентир головы фиксируется при старте
      // только голова: нос поднялся, плечи — нет
      if (isNum(m.headElev) && this.baseNose != null && m.headElev - this.baseNose > 18 && lift < cfg.headOnlyShoulderMax) this.say('headonly', 'Подними корпус, а не только голову', LEVEL.warn, { cooldownMs: 3500 });
      if (lift >= v.liftEnter) { this.phase = 'RISING'; this.rep = { startT: t, maxLift: lift, hipFlexMin: m.hipFlex ?? 180 }; }
      return;
    }
    const r = this.rep || (this.rep = { startT: t, maxLift: lift, hipFlexMin: m.hipFlex ?? 180 });
    r.maxLift = Math.max(r.maxLift, lift); if (isNum(m.hipFlex)) r.hipFlexMin = Math.min(r.hipFlexMin, m.hipFlex);
    const topOk = lift >= v.liftTop && (this.variant !== 'situp' || !isNum(m.hipFlex) || m.hipFlex <= v.hipFlexMax);
    if (P === 'RISING') {
      if (topOk) { this.phase = 'TOP'; r.topT = t; }
      else if (lift <= v.liftRest) { this.fail(t, 'range', 'Подними корпус'); this.phase = 'LYING'; this.rep = null; }
      return;
    }
    if (P === 'TOP') {
      if (topOk) r.topT = r.topT ?? t;
      if (lift < v.liftExit) { if (t - (r.topT ?? t) >= cfg.topHoldMs) this.phase = 'LOWERING'; else this.phase = 'RISING'; }
      return;
    }
    if (P === 'LOWERING') {
      if (topOk) { this.phase = 'TOP'; return; }
      if (lift <= v.liftRest) {
        const dur = t - r.startT;
        if (dur >= cfg.minRepMs && dur <= cfg.maxRepMs) this.count(t, { lift: Math.round(r.maxLift) });
        else if (dur > cfg.maxRepMs) this.fail(t, 'slow', 'Выполни полный цикл');
        this.phase = 'LYING'; this.rep = null;
      }
    }
  }

  adapt(rom) {
    const lim = VARIANT_LIMITS[this.variant].top;
    const rise = rom.max - rom.min;
    if (rise < lim[0] * 0.8) return { applied: false, reason: `Амплитуда слишком мала (${Math.round(rise)}°) — оставлены стандартные пороги` };
    const top = clamp(0.7 * rise, lim[0], lim[1]);
    const cur = this.cfg[this.variant];
    this.overrides = { ...this.overrides, [this.variant]: { liftTop: top, liftExit: top * 0.72, liftEnter: Math.min(cur.liftEnter, top * 0.55) } };
    this.cfg = this.buildConfig();
    return { applied: true, top: Math.round(top) };
  }
}

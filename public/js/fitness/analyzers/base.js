// Общий каркас анализатора упражнения: сглаживание, проверка видимости, потеря/возврат человека, счётчики,
// обратная связь и калибровка диапазона. Конечные автоматы (step) и измерения (measure) у каждого упражнения свои.
import { TRACKING, resolveConfig } from '../config.js';
import { LandmarkSmoother } from '../smoothing.js';
import { Pose } from '../pose.js';
import { isNum, clamp, calculateRangeOfMotion } from '../math.js';

export const LEVEL = { ok: 'ok', info: 'info', warn: 'warn', error: 'error' };

/** Отслеживание «человек в кадре с видимыми ключевыми суставами» с аннулированием цикла и повторной фиксацией. */
/** Причины отказа, при которых движение всё же было повтором, только неполным. */
const PARTIAL = new Set(['depth', 'height', 'range']);

export class TrackingGate {
  constructor({ cycleInvalidateMs, relockMs, maxFrameGapMs }) { Object.assign(this, { cycleInvalidateMs, relockMs, maxFrameGapMs }); this.reset(); }
  reset() { this.lostSince = null; this.okSince = null; this.invalidated = false; this.lastT = null; this.relocking = false; }
  /** Возвращает { state: 'tracking'|'degraded'|'lost'|'relocking', invalidate: bool (один раз за потерю) }. */
  update(t, ok) {
    let invalidate = false;
    if (this.lastT !== null && t - this.lastT > this.maxFrameGapMs) { // вкладка спала/кадры не приходили
      this.lostSince = this.lastT; this.okSince = null;
    }
    this.lastT = t;
    if (!ok) {
      if (this.lostSince === null) this.lostSince = t;
      this.okSince = null;
      if (!this.invalidated && t - this.lostSince >= this.cycleInvalidateMs) { this.invalidated = true; this.relocking = true; invalidate = true; }
      return { state: this.invalidated ? 'lost' : 'degraded', invalidate };
    }
    if (this.lostSince !== null && !this.invalidated && t - this.lostSince >= this.cycleInvalidateMs) { this.invalidated = true; this.relocking = true; invalidate = true; }
    this.lostSince = null;
    if (this.okSince === null) this.okSince = t;
    if (this.relocking) {
      if (t - this.okSince >= this.relockMs) { this.relocking = false; this.invalidated = false; return { state: 'tracking', invalidate }; }
      return { state: 'relocking', invalidate };
    }
    this.invalidated = false;
    return { state: 'tracking', invalidate };
  }
  /** Принудительно потребовать повторную фиксацию (после паузы). */
  forceRelock() { this.relocking = true; this.invalidated = true; this.okSince = null; }
}

export class BaseAnalyzer {
  constructor(exerciseId, { mode = 'standard', variant = null, overrides = {}, tracking = {} } = {}) {
    this.exerciseId = exerciseId; this.mode = mode; this.partial = 0; this.variant = variant; this.overrides = overrides;
    this.tcfg = { ...TRACKING, ...tracking };
    this.cfg = this.buildConfig();
    this.smoother = new LandmarkSmoother(this.tcfg.smoothing);
    this.gate = new TrackingGate(this.tcfg);
    this.startPhase = 'SEARCHING';
    this.paused = false;
    this.calib = null;
    this.reps = 0; this.attempts = 0; this.repLog = [];
    this.events = []; this.cooldowns = new Map(); this.metrics = {}; this.message = null;
    this.resetCycle();
    this.lastResult = null;
  }

  buildConfig() { return resolveConfig(this.exerciseId, this.mode, this.overrides); }

  // ---- управление ----
  reset() {
    this.reps = 0; this.attempts = 0; this.repLog = []; this.cooldowns = new Map(); this.message = null;
    this.smoother.reset(); this.gate.reset(); this.cfg = this.buildConfig(); this.resetCycle(); this.lastResult = null; this.paused = false;
  }
  pause() { this.paused = true; }
  resume() { if (!this.paused) return; this.paused = false; this.smoother.reset(); this.gate.forceRelock(); this.resetCycle(); }

  /** Сбросить незавершённое повторение (счётчик не меняется). */
  resetCycle() {
    this.phase = 'SEARCHING'; this.holdStart = null; this.rep = null; this.hints = new Set();
    if (!this.cooldowns) this.cooldowns = new Map();
    this.onResetCycle?.();
  }

  // ---- калибровка пробным движением (не попадает в счётчик) ----
  startCalibration() { this.calib = { values: [], poses: [], active: true }; this.resetCycle(); }
  finishCalibration() {
    const c = this.calib; this.calib = null;
    if (!c) return { applied: false, reason: 'Калибровка не запускалась' };
    const rom = calculateRangeOfMotion(c.values);
    this.resetCycle(); this.gate.forceRelock();
    if (rom.n < 10) return { applied: false, reason: 'Пробное движение не обнаружено — оставлены стандартные пороги', ...rom };
    return { ...this.adapt(rom, c.poses), ...rom };
  }
  get calibrating() { return !!this.calib?.active; }

  /** По умолчанию: сдвигает пороги «низ/верх» по наблюдаемому диапазону, не выходя за допустимые пределы. */
  adapt(rom) {
    const k = this.calibKeys; const lim = this.defCalibLimits;
    if (!k || !lim) return { applied: false, reason: 'Для этого упражнения калибровка не требуется' };
    const need = this.cfg.minRangeDeg ?? 40;
    if (rom.range < need) return { applied: false, reason: `Слишком малая амплитуда (${Math.round(rom.range)}°, нужно от ${need}°) — оставлены стандартные пороги` };
    const low = clamp(rom.min + 0.25 * rom.range, lim.bottom[0], lim.bottom[1]);
    const high = clamp(rom.max - 0.12 * rom.range, lim.top[0], lim.top[1]);
    this.overrides = { ...this.overrides, ...(k.low && { [k.low]: low, [k.lowExit]: low + (k.lowGap ?? 14) }), [k.high]: high, [k.highExit]: high - (k.highGap ?? 10) };
    this.cfg = this.buildConfig();
    return { applied: true, low: Math.round(low), high: Math.round(high) };
  }

  // ---- обратная связь ----
  say(code, text, level = LEVEL.info, { cooldownMs = 2200, priority = 1, speak = level !== LEVEL.info } = {}) {
    const t = this.t ?? 0;
    const last = this.cooldowns.get(code);
    if (last !== undefined && t - last < cooldownMs) return;
    this.cooldowns.set(code, t);
    const ev = { code, text, level, priority, speak, t };
    this.events.push(ev);
    this.message = { text, level, until: t + (level === LEVEL.ok ? 1500 : 2600) };
  }

  /** Условие должно держаться непрерывно ms миллисекунд (для взведения стартовой позы). */
  held(key, cond, t, ms) {
    if (!cond) { this.holdStart = this.holdStart || {}; this.holdStart[key] = null; return false; }
    this.holdStart = this.holdStart || {};
    if (this.holdStart[key] == null) this.holdStart[key] = t;
    return t - this.holdStart[key] >= ms;
  }

  count(t, extra = {}) {
    this.reps++;
    const rep = this.rep || {};
    const durationMs = rep.startT != null ? t - rep.startT : null;
    this.repLog.push({ n: this.reps, t, durationMs, ...extra });
    this.completedNow = true;
    this.say('rep', 'Повторение засчитано', LEVEL.ok, { cooldownMs: 0, priority: 3, speak: false });
    this.quality = 'ok'; this.qualityUntil = t + 600;
  }
  fail(t, code, text, extra = {}) {
    if (this.mode === 'free' && PARTIAL.has(code)) { this.partial++; this.count(t, { ...extra, partial: code }); this.say(code, text, LEVEL.warn, { cooldownMs: 6000, priority: 1 }); return; }
    this.attempts++;
    this.repLog.push({ n: null, failed: true, t, reason: code, ...extra });
    this.say(code, text, LEVEL.error, { cooldownMs: 1800, priority: 2 });
    this.quality = 'bad'; this.qualityUntil = t + 1200;
  }

  // ---- основной шаг ----
  update(frame, { occludedHint = null } = {}) {
    this.events = []; this.completedNow = false;
    const t = isNum(frame?.t) ? frame.t : (this.t ?? 0);
    this.t = t;
    if (this.paused) return this.result('paused', 'tracking', null);

    if (!frame?.lm || occludedHint) {
      const g = this.gate.update(t, false);
      if (g.invalidate) this.resetCycle();
      if (occludedHint) {
        this.metrics = {};
        return this.result('low-visibility', g.state, null, occludedHint);
      }
      return this.result('no-person', g.state, null, 'Человек не обнаружен');
    }
    const smooth = this.smoother.smooth(frame);
    const pose = new Pose(smooth, this.tcfg.minVisibility);
    const vis = this.visibility(pose);
    const g = this.gate.update(t, vis.ok);
    if (g.invalidate) this.resetCycle();
    if (!vis.ok) {
      this.metrics = {};
      return this.result('low-visibility', g.state, pose, vis.hint || 'Не удаётся уверенно определить положение тела');
    }
    if (g.state === 'relocking') return this.result('positioning', g.state, pose, 'Займите исходное положение');

    const m = this.measure(pose, t);
    this.metrics = m?.metrics || {};
    if (!m || !m.valid) {
      // положение не соответствует упражнению: незавершённый цикл не продолжаем
      if (this.phase !== 'SEARCHING' && this.notValidSince == null) this.notValidSince = t;
      if (this.phase !== 'SEARCHING' && t - this.notValidSince > 400) this.resetCycle();
      return this.result('positioning', g.state, pose, m?.hint || 'Займите исходное положение');
    }
    this.notValidSince = null;
    if (this.calib?.active) {
      if (isNum(m.primary)) { this.calib.values.push(m.primary); this.calib.poses.push(m); }
      return this.result('calibrating', g.state, pose, 'Выполните одно пробное движение');
    }
    this.step(m, t);
    if (this.quality && t > (this.qualityUntil || 0)) this.quality = null;
    return this.result(this.phase === this.startPhase || this.phase === 'SEARCHING' ? (this.phase === 'SEARCHING' ? 'positioning' : 'ready') : 'active', g.state, pose, m.hint);
  }

  result(status, tracking, pose, hint = null) {
    if (this.message && this.t > this.message.until) this.message = null;
    const quality = tracking === 'lost' || status === 'no-person' || status === 'low-visibility' ? 'lost'
      : (this.quality || (this.warning ? 'warn' : (status === 'active' ? 'warn' : status === 'ready' ? 'ok' : 'idle')));
    const r = {
      t: this.t, exercise: this.exerciseId, variant: this.variant, mode: this.mode,
      status, tracking, phase: this.phase, reps: this.reps, attempts: this.attempts,
      repCompleted: this.completedNow, feedback: this.events,
      message: this.message, hint, quality, metrics: this.metrics || {}, highlight: this.highlight || [],
      calibrating: !!this.calib?.active, frame: pose ? { lm: pose.lm, aspect: pose.aspect } : null,
    };
    this.lastResult = r;
    return r;
  }

  // ---- переопределяются в упражнениях ----
  visibility() { return { ok: true }; }
  measure() { return { valid: false }; }
  step() {}
}

export const finite = (...vals) => vals.every(isNum);

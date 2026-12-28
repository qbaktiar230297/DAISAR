// Несколько камер на одного человека: у каждой камеры свой анализатор, а счёт общий.
// Повтор засчитывается, если его подтвердила хотя бы одна камера; одно движение, увиденное с разных сторон, считается один раз.
import { createAnalyzer } from './analyzers/index.js';
import { DetectionLoop } from './loop.js';
import { Pose } from './pose.js';

const HOLD_OVERLAP_MS = 1000; // планка: другая камера «держит» попытку, если видела удержание не раньше этого
const COUNTED_BADGE_MS = 1500;

/**
 * Можно ли измерять этот кадр. view — основная камера (контроллер) или дополнительная: у обеих одинаковые поля
 * analyzer, exercise, suspension, lastFrame, occludedSince, relockSince, lastMeasuredAt и методы suspend(), measuring().
 * Сбойный кадр или рука, на миг закрывшая кисть, тренировку не останавливают: анализатор терпит потерю столько же.
 */
export function measureView(view, frame) {
  const { maxFrameGapMs, cycleInvalidateMs, relockMs, minVisibility } = view.analyzer.tcfg, first = view.lastFrame === null;
  const gap = !first && frame.t - view.lastFrame > maxFrameGapMs;
  view.lastFrame = frame.t;
  let reason = null;
  if (frame.candidates > 1) reason = 'В зоне несколько человек. Останьтесь в кадре один.';
  else if (!frame.lm) reason = 'Покажите тело целиком.';
  else {
    const visibility = view.analyzer.visibility(new Pose(frame, minVisibility));
    if (!visibility.ok) reason = visibility.hint || 'Покажите нужные суставы.';
  }
  if (reason) view.occludedSince ??= frame.t;
  const lost = view.occludedSince !== null && frame.t - view.occludedSince >= cycleInvalidateMs;
  if (gap || lost || (reason && (first || view.suspension))) {
    view.suspend(reason || (gap ? 'Кадры прервались. Займите исходное положение.' : 'Часть тела пропала из кадра. Займите исходное положение.'), view.lastMeasuredAt);
    return null;
  }
  if (reason) return { occludedHint: reason };
  view.occludedSince = null;
  if (view.suspension) {
    view.relockSince ??= frame.t;
    if (frame.t - view.relockSince < relockMs) return null;
    view.suspension = null;
    view.measuring();
  }
  return { occludedHint: null };
}

/** Сводит повторы нескольких анализаторов в один счёт. Метки времени у всех камер — одни и те же часы страницы. */
export class RepFusion {
  constructor() { this.reset(); }
  reset() {
    this.reps = 0; this.attempts = 0; this.ended = false;
    this.events = []; this.read = new WeakMap(); this.lastEvent = new WeakMap();
    this.holdMs = 0; this.heldUntil = -Infinity; this.holds = new Map();
  }

  /** Забирает новые повторы анализатора. t — время последнего кадра. */
  add(analyzer, t) {
    if (analyzer.unit === 'sec') return this.addHold(analyzer, t);
    const from = this.read.get(analyzer) ?? 0;
    this.read.set(analyzer, analyzer.repLog.length);
    for (const entry of analyzer.repLog.slice(from)) this.addRep(analyzer, entry);
    this.events = this.events.filter(event => t - event.t < 6000);
  }

  addRep(analyzer, { t, failed = false, durationMs = null }) {
    const event = this.match(analyzer, t, durationMs);
    if (!event) {
      const created = { t, durationMs, failed, sources: new Set([analyzer]) };
      this.events.push(created);
      this.lastEvent.set(analyzer, t);
      if (failed) this.attempts++; else this.reps++;
      return;
    }
    event.sources.add(analyzer);
    this.lastEvent.set(analyzer, event.t);
    // одной камере движение показалось неполным, а другая увидела его целиком
    if (event.failed && !failed) { event.failed = false; this.attempts--; this.reps++; }
  }

  /** То же движение глазами другой камеры: конец близок по времени, и эта камера его ещё не отмечала. */
  match(analyzer, t, durationMs) {
    const after = this.lastEvent.get(analyzer) ?? -Infinity;
    let best = null;
    for (const event of this.events) {
      if (event.sources.has(analyzer) || event.t <= after) continue;
      const window = Math.min(1500, Math.max(700, 0.75 * Math.max(durationMs ?? 0, event.durationMs ?? 0)));
      const distance = Math.abs(t - event.t);
      if (distance <= window && (!best || distance < Math.abs(t - best.t))) best = event;
    }
    return best;
  }

  /** Планка: время, когда правильное положение видела хотя бы одна камера, без двойного учёта. */
  addHold(analyzer, t) {
    const known = this.holds.get(analyzer) ?? { ms: 0, at: -Infinity, broken: false };
    const added = Math.max(0, analyzer.holdMs - known.ms);
    if (added && !this.ended) {
      this.holdMs += Math.max(0, t - Math.max(t - added, this.heldUntil));
      this.heldUntil = Math.max(this.heldUntil, t);
    }
    const brokeNow = analyzer.broken && !known.broken;
    this.holds.set(analyzer, { ms: analyzer.holdMs, at: added ? t : known.at, broken: analyzer.broken });
    if (brokeNow && !this.ended) {
      const held = [...this.holds].some(([other, hold]) => other !== analyzer && !hold.broken && t - hold.at < HOLD_OVERLAP_MS);
      if (!held) { this.ended = true; this.attempts++; }
    }
    this.reps = Math.floor(this.holdMs / 1000 + 1e-9);
  }
}

/** Виртуальная камера: смотрит на триангулированную 3D-позу с идеального ракурса и участвует в общем счёте как ещё одна. */
export const SPACE_ID = '3d';
/** Дополнительная камера: свой детектор, цикл и анализатор. Счёт, сессию и голос ведёт контроллер. */
export class ExtraView {
  constructor(ctl, id, { video, renderer = null }) {
    Object.assign(this, { ctl, id, video, renderer });
    this.detector = null; this.loop = null; this.removed = false; this.error = null; this.countedAt = -Infinity;
    this.select();
  }
  get exercise() { return this.ctl.exercise; }
  get lastMeasuredAt() { return this.ctl.lastMeasuredAt; }
  /** Камера сейчас видит человека и может засчитать повтор. */
  get active() { return !this.removed && !!this.loop?.running && !this.suspension && !this.analyzer.broken; }

  select() {
    this.analyzer = createAnalyzer(this.ctl.exercise, { mode: this.ctl.mode, variant: this.ctl.variant });
    this.clearReady();
    this.restart();
  }
  clearReady() { this.ready = null; this.readyAt = -Infinity; }
  /** Начало тренировки: сразу считает только камера, которая уже видит человека целиком. */
  restart() {
    this.analyzer.reset();
    this.lastResult = null; this.lastFrame = this.occludedSince = this.relockSince = null; this.countedAt = -Infinity;
    this.suspension = this.ready?.ready ? null : 'Займите исходное положение.';
  }

  async start() {
    if (this.removed) return;
    try {
      this.detector = this.ctl.viewDetectorFactory();
      await this.detector.init?.({ model: 'lite' }); // лёгкая модель: камер несколько, а процессор один
    } catch (error) { this.error = error?.message || 'Распознавание недоступно'; }
    if (this.removed) { this.release(); return; }
    if (!this.error) {
      this.loop = new DetectionLoop({
        video: this.video, detect: (v, ts) => this.detector.detect(v, ts),
        minIntervalMs: 66,
        stallMs: this.analyzer.tcfg.maxFrameGapMs,
        onFrame: frame => this.ctl.onExtraFrame(this, frame),
        onStall: () => { this.stalled = true; this.clearReady(); this.suspend('Камера не передаёт кадры.', this.lastMeasuredAt); this.renderer?.clear?.(); this.ctl.emit(); },
        onError: () => { this.error = 'Распознавание остановилось'; this.suspend(this.error, this.lastMeasuredAt); this.ctl.emit(); },
      }, this.ctl.loopDeps);
      this.loop.start();
    }
    this.ctl.emit();
  }

  suspend(reason, at) {
    this.relockSince = this.occludedSince = null;
    const first = !this.suspension;
    this.suspension = reason;
    if (!first) return;
    this.analyzer.resetCycle();
    this.analyzer.smoother.reset();
    this.analyzer.gate.reset(); // возвращения в кадр дожидается measureView
    this.ctl.pauseIfBlind(at);
  }
  measuring() { this.ctl.session.resume(); }

  get status() {
    if (this.error) return { id: this.id, text: this.error, kind: 'warn' };
    if (!this.loop) return { id: this.id, text: 'Загрузка распознавания…', kind: 'idle' };
    if (this.ctl.stage === 'running') {
      if (this.ctl.now() - this.countedAt < COUNTED_BADGE_MS) return { id: this.id, text: 'Повтор засчитан', kind: 'ok' };
      return this.active ? { id: this.id, text: 'Считает', kind: 'ok' } : { id: this.id, text: this.suspension || 'Попытка завершена', kind: 'warn' };
    }
    if (this.ctl.stage !== 'preview' || !this.ready) return { id: this.id, text: '', kind: 'idle' };
    if (this.ready.ready) return { id: this.id, text: 'Видит человека', kind: 'ok' };
    return { id: this.id, text: this.ready.person ? this.ready.message : 'Человека не видно', kind: 'warn' };
  }

  release() {
    this.loop?.stop();
    try { this.detector?.dispose?.(); } catch { /* */ }
    this.detector = null;
  }
  remove() {
    if (this.removed) return;
    this.removed = true;
    if (this.loop || this.error) this.release(); // пока модель загружается, её освободит start()
    this.renderer?.clear?.();
  }
}

export class SpaceView extends ExtraView {
  constructor(ctl) { super(ctl, SPACE_ID, {}); }
  get active() { return !this.removed && !this.suspension && !this.analyzer.broken; }
}

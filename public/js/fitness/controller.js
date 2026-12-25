// Контроллер тренировки: собирает камеру, детектор, цикл, анализатор, сессию, голос и отрисовку. Не трогает DOM сам —
// всё внедряется (video, renderer, callbacks), поэтому логика проверяется в Node с заглушками.
import { createAnalyzer } from './analyzers/index.js';
import { CameraManager } from './camera.js';
import { DetectionLoop } from './loop.js';
import { WorkoutSession } from './session.js';
import { Pose } from './pose.js';
import { checkReadiness } from './readiness.js';
import { Coach, remainingPhrase, beep } from './voice.js';

const PULLUP_OCCLUSION_MS = 180;

export class TrainerController {
  constructor({ video, renderer = null, onState = () => {}, model = 'lite', camera = new CameraManager(), detectorFactory, coach = new Coach(), loopDeps = {}, now = () => Date.now(), sound = beep, getFit = () => 'contain' }) {
    Object.assign(this, { video, renderer, onState, model, camera, detectorFactory, coach, loopDeps, now, sound, getFit });
    this.detector = null; this.loop = null; this.analyzer = null; this.session = null;
    this.exercise = null; this.variant = null; this.mode = 'standard'; this.goal = 10;
    this.stage = 'idle'; // idle → camera → preview → running → paused → done
    this.autoStart = true; this.autoStartMs = 1500; this.readySince = null; this.autoProgress = 0;
    this.barEditing = false;
    this.error = null; this.showSkeleton = true; this.disposed = false; this.lastResult = null; this.lastReady = null; this.stats = {};
    this.cameraGeneration = 0; this.suspension = null; this.cameraIssue = null; this.lastFrame = null; this.usedModels = new Set();
    this.occludedSince = null;
    this.camera.onEnded = () => {
      if (this.disposed) return;
      this.interruptCamera('Камера отключилась. Включите её снова.');
      this.fail('Камера отключилась. Включите её снова.');
    };
  }

  // ---- выбор упражнения ----
  selectExercise(id, { variant = null, mode = this.mode, goal = this.goal, barY = null, barLine = null } = {}) {
    this.exercise = id; this.variant = variant; this.mode = mode; this.goal = goal;
    this.analyzer = createAnalyzer(id, { mode, variant, barY, barLine }); // новый экземпляр: состояние прошлого упражнения не переносится
    this.setBarEditing(false);
    this.session = new WorkoutSession({ exercise: id, variant, mode, goal, now: this.now, onGoal: (n) => this.onGoal(n) });
    this.lastResult = null; this.lastReady = null; this.lastPoseFrame = null; this.suspension = null; this.lastFrame = null;
    this.occludedSince = null;
    if (this.stage === 'running' || this.stage === 'paused' || this.stage === 'done') this.stage = this.camera.active ? 'preview' : 'idle';
    this.emit();
  }

  // ---- камера ----
  async enableCamera() {
    if (this.enabling || this.loadingModel || this.disposed) return false;
    const generation = ++this.cameraGeneration;
    const continuing = ['running', 'paused'].includes(this.stage);
    this.enabling = true;
    this.error = null;
    this.emit();
    try {
      await this.camera.start(this.video);
      if (generation !== this.cameraGeneration) return false;
      if (!continuing) this.stage = 'preview';
      this.loadingModel = true;
      this.emit({ loading: 'Загрузка модели распознавания…' });
      this.detector = this.detector || this.detectorFactory();
      await this.detector.init?.({ model: this.model });
      if (generation !== this.cameraGeneration) return false;
      this.loadingModel = false;
      this.startLoop();
      this.emit();
      return true;
    } catch (e) {
      if (generation !== this.cameraGeneration) return false;
      this.loadingModel = false;
      this.cleanupMedia();
      if (!continuing) this.stage = 'idle';
      this.fail(e?.message || 'Не удалось запустить камеру', e?.code);
      return false;
    } finally {
      if (generation === this.cameraGeneration) { this.enabling = false; this.emit(); }
    }
  }
  async switchCamera(deviceId = undefined) {
    if (!this.camera.active || this.enabling || this.loadingModel || this.disposed) return false;
    const generation = ++this.cameraGeneration;
    this.enabling = true;
    this.error = null;
    this.cameraIssue = null;
    this.clearBarReference();
    this.invalidatePose('Камера изменена. Займите исходное положение.');
    this.stopLoop();
    this.renderer?.clear?.();
    try {
      const pending = deviceId === undefined ? this.camera.switchFacing(this.video) : this.camera.start(this.video, { deviceId, facing: 'environment' });
      this.emit();
      await pending;
      if (generation !== this.cameraGeneration) return false;
      this.startLoop();
      return true;
    } catch (error) {
      if (generation !== this.cameraGeneration) return false;
      this.cleanupMedia();
      if (this.stage === 'preview') this.stage = 'idle';
      this.fail(error?.message || 'Не удалось переключить камеру', error?.code);
      return false;
    } finally {
      if (generation === this.cameraGeneration) { this.enabling = false; this.emit(); }
    }
  }
  disableCamera() { this.interruptCamera('Включите камеру и займите исходное положение.'); }

  interruptCamera(reason) {
    this.cameraGeneration++;
    this.enabling = this.loadingModel = false;
    this.clearBarReference();
    this.invalidatePose(reason);
    this.cleanupMedia();
    this.detector?.dispose?.();
    this.detector = null;
    if (!['running', 'paused', 'done'].includes(this.stage)) this.stage = 'idle';
    this.emit();
  }

  invalidatePose(reason) {
    this.lastFrame = this.readySince = this.lastReady = this.lastPoseFrame = null;
    this.autoProgress = 0;
    if (this.stage === 'running' || this.stage === 'paused') this.suspend(reason);
  }

  suspend(reason, at) {
    this.relockSince = null;
    this.occludedSince = null;
    if (!this.suspension) {
      this.session.pause(at);
      this.analyzer.resetCycle();
      this.analyzer.smoother.reset();
      this.analyzer.gate.forceRelock();
      this.coach.cancel();
    }
    this.suspension = reason;
  }

  measurementFor(frame) {
    const gap = this.lastFrame !== null && frame.t - this.lastFrame > this.analyzer.tcfg.maxFrameGapMs;
    this.lastFrame = frame.t;
    let reason;
    if (frame.candidates > 1) reason = 'В зоне несколько человек. Останьтесь в кадре один.';
    else if (!frame.lm) reason = 'Покажите тело целиком.';
    else {
      const visibility = this.analyzer.visibility(new Pose(frame, this.analyzer.tcfg.minVisibility));
      if (!visibility.ok) reason = visibility.hint || 'Покажите нужные суставы.';
    }
    if (this.exercise === 'pullups' && frame.candidates === 1 && frame.lm && !gap && !this.suspension) {
      if (reason) this.occludedSince ??= frame.t;
      if (this.occludedSince !== null) {
        if (frame.t - this.occludedSince >= PULLUP_OCCLUSION_MS) {
          this.suspend(reason || 'Часть тела пропала из кадра. Займите исходное положение.', this.lastMeasuredAt);
          return null;
        }
        if (reason) return { occludedHint: reason };
      }
    }
    if (reason || gap) {
      this.suspend(reason || 'Кадры прервались. Займите исходное положение.', this.lastMeasuredAt);
      return null;
    }
    this.occludedSince = null;
    if (this.suspension) {
      this.relockSince ??= frame.t;
      if (frame.t - this.relockSince < this.analyzer.tcfg.relockMs) return null;
      this.suspension = null;
      this.session.resume();
    }
    return { occludedHint: null };
  }

  startLoop() {
    if (this.loop) { this.loop.start(); return; }
    this.loop = new DetectionLoop({
      video: this.video, detect: (v, ts) => this.detector.detect(v, ts),
      onFrame: (frame, stats) => this.onFrame(frame, stats),
      stallMs: this.analyzer.tcfg.maxFrameGapMs,
      onStall: () => {
        this.cameraIssue = 'Камера перестала передавать кадры.';
        if (this.stage === 'running') this.suspend('Кадры прервались. Займите исходное положение.', this.lastMeasuredAt);
        this.lastReady = this.readySince = this.lastPoseFrame = null; this.autoProgress = 0;
        this.renderer?.clear?.();
        this.emit();
      },
      onError: () => {
        this.interruptCamera('Распознавание остановилось.');
        this.fail('Распознавание остановилось. Попробуйте включить камеру или выбрать лёгкую модель.');
      },
    }, this.loopDeps);
    this.loop.start();
  }
  stopLoop() { this.loop?.stop(); }

  // ---- кадр ----
  onFrame(frame, stats = {}) {
    if (this.disposed) return;
    this.stats = stats;
    this.lastPoseFrame = frame;
    this.cameraIssue = null;
    let result = null;
    const measurement = this.stage === 'running' && frame ? this.measurementFor(frame) : null;
    if (this.stage === 'preview' && this.analyzer?.calibrating) {
      result = this.analyzer.update(frame);
    } else if (this.stage === 'preview') {
      this.lastReady = checkReadiness(frame, this.exercise);
      // автостарт: тело найдено, нужные суставы видны и уверенность достаточна — удерживается autoStartMs, затем тренировка начинается сама
      if (this.autoStart && this.lastReady.ready && !this.loadingModel && !this.barEditing) {
        this.readySince = this.readySince ?? frame.t;
        this.autoProgress = Math.min(1, (frame.t - this.readySince) / this.autoStartMs);
        if (this.autoProgress >= 1) { this.readySince = null; this.autoProgress = 0; this.startWorkout(); }
      } else { this.readySince = null; this.autoProgress = 0; }
    } else if (measurement) {
      if (!measurement.occludedHint) {
        this.lastMeasuredAt = this.now();
        if (this.detector?.model) this.usedModels.add(this.detector.model);
      }
      result = this.analyzer.update(frame, measurement);
      const { repAdded, goalJustReached } = this.session.apply(result);
      if (repAdded && !goalJustReached) {
        if (this.analyzer.unit === 'sec') { if (result.reps % 10 === 0) this.coach.count(result.reps); } // планка: озвучиваем каждые 10 секунд
        else { this.coach.count(result.reps); this.speakRemaining(); }
      }
      for (const ev of result.feedback) if (ev.speak && ev.code !== 'rep') this.coach.say(ev.text, { priority: ev.priority >= 2 ? 2 : 1 });
    }
    this.lastResult = result || this.lastResult;
    if (this.renderer) {
      this.renderer.render({ frame: result?.frame ? { lm: result.frame.lm } : frame, result: this.stage === 'preview' && !result ? { quality: this.lastReady?.ready ? 'ok' : 'warn', highlight: [] } : result,
        mirrored: this.camera.mirrored, fit: this.getFit(), videoW: this.video.videoWidth, videoH: this.video.videoHeight, showSkeleton: this.showSkeleton });
    }
    this.emit();
  }
  frameForDetail() {
    if (!this.camera.active || this.enabling || this.loadingModel || this.cameraIssue || !this.loop?.running) return null;
    return this.lastPoseFrame;
  }
  speakRemaining() {
    const left = this.session.remaining;
    if (left && left <= 3 && left > 0 && this.session.goal && this.session.reps >= this.session.goal - 2) this.coach.say(remainingPhrase(left), { priority: 2 });
  }
  onGoal(n) {
    this.coach.say(`Цель достигнута: ${n}. Отлично!`, { priority: 4 });
    if (this.coach.enabled) this.sound();
  }

  // ---- управление тренировкой ----
  async startWorkout() {
    if (!this.camera.active || !this.analyzer || this.loadingModel || this.barEditing) return false;
    this.analyzer.reset(); this.session.reset();
    this.usedModels.clear(); this.suspension = null; this.lastFrame = null; this.occludedSince = null;
    this.lastMeasuredAt = this.now();
    this.session.start(); this.stage = 'running'; this.emit(); return true;
  }
  pause() { if (this.stage !== 'running') return; this.session.pause(); this.analyzer.pause(); this.stage = 'paused'; this.coach.cancel(); this.emit(); }
  resume() {
    if (this.stage !== 'paused') return;
    this.occludedSince = null;
    if (!this.suspension) { this.session.resume(); this.lastMeasuredAt = this.now(); }
    this.analyzer.resume(); this.stage = 'running'; this.emit();
  }
  finish() {
    if (this.stage !== 'running' && this.stage !== 'paused') return null;
    if (this.loop?.running && this.now() - this.lastMeasuredAt > this.loop.stallMs) this.session.pause(this.lastMeasuredAt);
    const summary = this.session.finish();
    this.stage = 'done';
    this.coach.cancel();
    this.emit();
    return summary;
  }
  reset() {
    const wasRunning = this.stage === 'running' || this.stage === 'paused';
    this.usedModels.clear(); this.suspension = null; this.lastFrame = null; this.occludedSince = null;
    this.analyzer?.reset(); this.session?.reset(); this.coach.cancel(); this.readySince = null; this.autoProgress = 0;
    if (wasRunning && this.camera.active) { this.session.start(); this.stage = 'running'; } // сброс во время тренировки: счёт с нуля, тренировка продолжается
    else this.stage = this.camera.active ? 'preview' : 'idle';
    this.lastResult = null; this.emit();
  }
  setGoal(g) { this.goal = g; this.session?.setGoal(g); this.emit(); }
  setMode(mode) { if (this.stage === 'running') return false; this.mode = mode; if (this.exercise) this.selectExercise(this.exercise, { variant: this.variant, mode }); return true; }
  async setModel(model) {
    if (this.enabling || this.loadingModel || this.disposed) return false;
    if (!this.camera.active || !this.detector) { this.model = model; return true; }
    this.loadingModel = true;
    this.error = null;
    const generation = this.cameraGeneration;
    this.invalidatePose('Модель меняется. Снова займите исходное положение.');
    this.stopLoop();
    this.emit({ loading: 'Загрузка модели распознавания…' });
    try {
      await this.detector.init?.({ model });
      if (generation !== this.cameraGeneration) return false;
      this.model = model;
      return true;
    } catch (e) {
      if (generation === this.cameraGeneration) this.fail(e?.message || 'Не удалось загрузить модель');
      return false;
    } finally {
      if (generation === this.cameraGeneration) {
        this.loadingModel = false;
        if (this.camera.active && this.detector?.ready) this.startLoop();
        this.emit();
      }
    }
  }
  setSound(on) { this.coach.setEnabled(on); this.emit(); }
  setSkeleton(on) { this.showSkeleton = !!on; if (!on) this.renderer?.clear(); this.emit(); }

  setBarEditing(active) {
    if (active && (this.exercise !== 'pullups' || this.stage !== 'preview' || !this.camera.active ||
        this.enabling || this.loadingModel || this.cameraIssue || this.analyzer.calibrating)) return false;
    this.barEditing = active;
    this.readySince = null;
    this.autoProgress = 0;
    return true;
  }
  clearBarReference() {
    this.setBarEditing(false);
    if (this.analyzer?.barCalibrated) this.analyzer.setBar(null);
  }

  /** Пробное движение: не попадает в счётчик. */
  startCalibration() { if (this.stage !== 'preview' || this.barEditing) return false; this.analyzer.startCalibration(); this.emit(); return true; }
  finishCalibration() { const r = this.analyzer.finishCalibration(); this.emit(); return r; }

  // ---- служебное ----
  fail(message, code = null) { this.error = { message, code }; this.emit(); }
  emit(extra = {}) {
    if (this.disposed) return;
    this.onState({
      stage: this.stage, error: this.error, suspension: this.suspension, cameraIssue: this.cameraIssue, enabling: this.enabling, exercise: this.exercise, variant: this.variant, mode: this.mode, result: this.lastResult, readiness: this.lastReady,
      session: this.session ? { state: this.session.state, reps: this.session.reps, attempts: this.session.attempts, goal: this.session.goal, goalReached: this.session.goalReached, elapsedMs: this.session.elapsedMs, remaining: this.session.remaining } : null,
      sound: this.coach.enabled, showSkeleton: this.showSkeleton, cameraActive: this.camera.active, facing: this.camera.facing, stats: this.stats, activeModel: this.detector?.model, calibrating: !!this.analyzer?.calibrating, autoProgress: this.autoProgress, ...extra,
    });
  }
  cleanupMedia() {
    this.stopLoop();
    this.camera.stop();
    this.cameraIssue = null;
    this.lastPoseFrame = null;
    this.renderer?.clear?.();
  }

  /** Полное освобождение: цикл, камера (все треки), модель, речь. */
  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.cameraGeneration++;
    this.stopLoop(); this.loop = null;
    this.camera.stop();
    try { this.detector?.dispose?.(); } catch { /* */ } this.detector = null;
    this.coach.dispose();
    this.renderer?.clear?.();
  }
}

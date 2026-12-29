// Контроллер тренировки: собирает камеру, детектор, цикл, анализатор, сессию, голос и отрисовку. Не трогает DOM сам —
// всё внедряется (video, renderer, callbacks), поэтому логика проверяется в Node с заглушками.
import { createAnalyzer } from './analyzers/index.js';
import { CameraManager } from './camera.js';
import { DetectionLoop } from './loop.js';
import { WorkoutSession } from './session.js';
import { checkReadiness } from './readiness.js';
import { ExtraView, SpaceView, SPACE_ID, RepFusion, measureView } from './views.js';
import { PoseFusion, virtualFrame, singleCameraPose } from './fusion3d.js';
import { Coach, remainingPhrase, beep } from './voice.js';
import { median } from './math.js';

const SPACE_STALE_MS = 1000;   // 3D-поза без новых данных двух камер дольше этого не действует
const READY_GAP_MS = 500;      // столько человек может пропадать во время отсчёта автостарта
const IDLE_MS = 10000;         // столько можно быть вне исходного положения, потом подход заканчивается сам
const ENDED_MS = 3000;         // планка уже прервана: ждать дольше нечего
const HOLDING_STAGES = ['running', 'paused', 'rest']; // камеру можно выключить и включить снова, тренировка продолжится
const FAILOVER_MS = 4000;      // основная камера молчит дольше этого — её заменяет другая

export class TrainerController {
  constructor({ video, renderer = null, onState = () => {}, model = 'lite', camera = new CameraManager(), detectorFactory, viewDetectorFactory = detectorFactory, coach = new Coach(), loopDeps = {}, now = () => Date.now(), sound = beep, getFit = () => 'contain' }) {
    Object.assign(this, { video, renderer, onState, model, camera, detectorFactory, viewDetectorFactory, coach, loopDeps, now, sound, getFit });
    this.detector = null; this.loop = null; this.analyzer = null; this.session = null;
    this.exercise = null; this.variant = null; this.mode = 'standard'; this.goal = 10;
    this.stage = 'idle'; // idle → camera → preview → running → paused → (rest → preview →) … → done
    this.autoStart = true; this.autoStartMs = 1500; this.readySince = null; this.autoProgress = 0;
    this.barEditing = false;
    this.waiting = null; this.mayRetry = () => true; // чего ждёт подключение камеры; страница запрещает повтор, пока вкладка скрыта
    this.error = null; this.showSkeleton = true; this.disposed = false; this.lastResult = null; this.lastReady = null; this.stats = {};
    this.cameraGeneration = 0; this.suspension = null; this.cameraIssue = null; this.lastFrame = null; this.usedModels = new Set();
    this.occludedSince = null; this.mainReady = null;
    this.inPositionAt = null; this.idleLeft = null; this.onSetEnd = () => {}; // человек закончил подход и ушёл
    this.fusion = new RepFusion(); this.views = new Map(); this.viewQueue = Promise.resolve(); // дополнительные камеры
    this.space = null; this.pose3d = null; this.mainPoseAt = -Infinity; this.onMainLost = null; this.lostTimer = null;
    this.camera.onEnded = () => {
      if (this.disposed || this.replaceMain()) return;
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
    this.occludedSince = null; this.mainReady = null; this.fusion.reset();
    for (const view of this.views.values()) view.select();
    if ([...HOLDING_STAGES, 'done'].includes(this.stage)) this.stage = this.camera.active ? 'preview' : 'idle';
    this.emit();
  }

  // ---- камера ----
  /** Мост или камеры могут ещё запускаться, например сразу после перезагрузки: повторяем сами, пока человек не отменит. */
  async openCamera(generation, open = () => this.camera.start(this.video)) {
    for (;;) {
      try {
        await open();
        if (generation === this.cameraGeneration) this.waiting = null;
        return;
      } catch (error) {
        if (!error?.retryMs || generation !== this.cameraGeneration) throw error;
        this.waiting = error.message;
        this.emit();
        do await new Promise(resolve => { setTimeout(resolve, error.retryMs); }); while (generation === this.cameraGeneration && !this.mayRetry());
        if (generation !== this.cameraGeneration) throw error;
        open = () => this.camera.start(this.video); // за время ожидания могли выбрать другую камеру
      }
    }
  }
  async enableCamera() {
    if (this.enabling || this.loadingModel || this.disposed) return false;
    const generation = ++this.cameraGeneration;
    const continuing = HOLDING_STAGES.includes(this.stage);
    this.enabling = true;
    this.error = null;
    this.emit();
    try {
      await this.openCamera(generation);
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
  async switchCamera(deviceId = undefined, { lost = false } = {}) {
    if ((!this.camera.active && !lost) || this.enabling || this.loadingModel || this.disposed) return false;
    const generation = ++this.cameraGeneration;
    this.enabling = true;
    this.error = null;
    this.cameraIssue = null;
    this.clearBarReference();
    this.invalidatePose('Камера изменена. Займите исходное положение.');
    this.stopLoop();
    this.renderer?.clear?.();
    try {
      const pending = this.openCamera(generation, () => (deviceId === undefined ? this.camera.switchFacing(this.video) : this.camera.start(this.video, { deviceId, facing: 'environment' })));
      this.emit();
      await pending;
      if (generation !== this.cameraGeneration) return false;
      await this.detector?.init?.({ model: this.model }); // панораму распознаёт другой поток, он мог ещё не загрузиться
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
    this.enabling = this.loadingModel = false; this.waiting = null;
    this.clearBarReference();
    for (const view of this.views.values()) { view.clearReady(); view.suspend(reason, this.lastMeasuredAt); }
    this.invalidatePose(reason);
    this.cleanupMedia();
    this.detector?.dispose?.();
    this.detector = null;
    if (![...HOLDING_STAGES, 'done'].includes(this.stage)) this.stage = 'idle';
    this.emit();
  }

  invalidatePose(reason) {
    this.lastFrame = this.readySince = this.lastReady = this.mainReady = this.lastPoseFrame = null;
    this.autoProgress = 0;
    if (this.stage === 'running' || this.stage === 'paused') this.suspend(reason);
  }

  suspend(reason, at) {
    this.relockSince = null;
    this.occludedSince = null;
    const first = !this.suspension;
    this.suspension = reason;
    if (!first) return;
    this.analyzer.resetCycle();
    this.analyzer.smoother.reset();
    this.analyzer.gate.reset(); // возвращения в кадр дожидается measureView
    this.pauseIfBlind(at);
  }
  measuring() { this.session.resume(); }

  // ---- дополнительные камеры: тот же человек с другой стороны, счёт общий ----
  addView(id, media) {
    if (this.disposed || !this.exercise) return;
    this.removeView(id);
    const view = new ExtraView(this, id, media);
    this.views.set(id, view);
    this.viewQueue = this.viewQueue.then(() => view.start()).catch(() => {}); // модели загружаются по очереди
  }
  removeView(id) {
    const view = this.views.get(id);
    if (!view) return;
    this.views.delete(id);
    view.remove();
    this.pauseIfBlind(this.lastMeasuredAt);
  }
  /** Основная камера пропала: её место занимает камера, которая сейчас видит человека (или хотя бы работает). */
  replaceMain() {
    const working = [...this.views.values()].filter(view => view.loop?.running && !view.stalled);
    const next = working.find(view => view.active || view.ready?.ready) ?? working[0];
    return !!next && !this.enabling && !this.loadingModel && !!this.onMainLost?.(next.id);
  }

  // ---- единая 3D-поза ----
  /** cameras: Map из parseCalibration или null. С калибровкой 3D-поза участвует в счёте. */
  setCalibration(cameras) {
    this.removeView(SPACE_ID);
    this.space = cameras ? new PoseFusion(cameras) : null; this.pose3d = null;
    if (this.space && this.exercise) this.views.set(SPACE_ID, new SpaceView(this));
    this.emit();
  }
  trackPose(id, frame, main) {
    if (this.stage === 'done') return;
    const pose = this.space?.push(id?.replace(/^ip:/, ''), frame);
    if (pose) {
      this.pose3d = pose;
      this.onExtraFrame(this.views.get(SPACE_ID), virtualFrame(pose, this.exercise));
      return;
    }
    if (this.pose3d && frame.t - this.pose3d.t < SPACE_STALE_MS && this.pose3d.error !== null) return;
    const space = this.views.get(SPACE_ID);
    if (space) { space.clearReady(); space.suspend('Для точной 3D нужны две камеры.', this.lastMeasuredAt); }
    if (!main && frame.t - this.mainPoseAt < SPACE_STALE_MS / 2) return; // приблизительная модель — по одной камере, без скачков
    const single = singleCameraPose(frame);
    if (single) { this.pose3d = single; if (main) this.mainPoseAt = frame.t; }
    else if (this.pose3d && frame.t - this.pose3d.t > SPACE_STALE_MS) this.pose3d = null;
  }
  get activeView() { return [...this.views.values()].find(view => view.active) ?? null; }
  /** Чьи подсказки показывать и озвучивать: основная камера, а если ей не видно — та, которой видно. */
  get leadView() { return this.suspension || this.analyzer?.broken ? this.activeView ?? this : this; }
  /** Время тренировки идёт, пока человека видит хотя бы одна камера. */
  pauseIfBlind(at) {
    if (this.stage !== 'running' || !this.suspension || this.activeView) return;
    if (this.session.pause(at)) this.coach.cancel();
  }

  measurementFor(frame) { return measureView(this, frame); }

  startLoop() {
    if (this.loop) { this.loop.start(); return; }
    this.loop = new DetectionLoop({
      video: this.video, detect: (v, ts) => this.detector.detect(v, ts),
      onFrame: (frame, stats) => this.onFrame(frame, stats),
      stallMs: this.analyzer.tcfg.maxFrameGapMs,
      onStall: () => {
        this.cameraIssue = 'Камера перестала передавать кадры.';
        this.lostTimer = setTimeout(() => { if (!this.disposed && this.cameraIssue) this.replaceMain(); }, FAILOVER_MS);
        this.lostTimer.unref?.();
        if (this.stage === 'running') this.suspend('Кадры прервались. Займите исходное положение.', this.lastMeasuredAt);
        this.lastReady = this.mainReady = this.readySince = this.lastPoseFrame = null; this.autoProgress = 0;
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
    if (frame) this.trackPose(this.camera.deviceId, frame, true);
    let result = null;
    const measurement = this.stage === 'running' && frame ? this.measurementFor(frame) : null;
    if (this.stage === 'preview' && this.analyzer?.calibrating) {
      result = this.analyzer.update(frame);
    } else if (this.stage === 'preview') {
      this.mainReady = checkReadiness(frame, this.exercise);
      this.tickReadiness(frame?.t);
    } else if (measurement) {
      if (!measurement.occludedHint) {
        this.lastMeasuredAt = this.now();
        if (this.detector?.model) this.usedModels.add(this.detector.model);
      }
      result = this.analyzer.update(frame, measurement);
      this.takeResult(this, result);
    }
    this.lastResult = result || this.lastResult;
    this.watchIdle(this, frame);
    if (this.renderer) {
      this.renderer.render({ frame: result?.frame ? { lm: result.frame.lm } : frame, result: this.stage === 'preview' && !result ? { quality: this.mainReady?.ready ? 'ok' : 'warn', highlight: [] } : result,
        mirrored: this.camera.mirrored, fit: this.getFit(), videoW: this.video.videoWidth, videoH: this.video.videoHeight, showSkeleton: this.showSkeleton });
    }
    this.emit({}, true);
  }
  /** Автостарт: человека целиком видит хотя бы одна камера, поза удерживается autoStartMs — тренировка начинается сама. */
  tickReadiness(t) {
    const extra = this.mainReady?.ready ? null : [...this.views.values()].find(view => view.ready?.ready && t - view.readyAt < 500);
    this.lastReady = extra ? extra.ready : this.mainReady;
    const ready = !!this.lastReady?.ready;
    if (ready) this.readySeen = t;
    // сустав, мигнувший на пару кадров, отсчёт не сбрасывает: человек уже лёг или взялся за перекладину и ждёт
    if (!this.autoStart || this.loadingModel || this.barEditing || !(t - this.readySeen <= READY_GAP_MS)) { this.readySince = null; this.autoProgress = 0; return; }
    this.readySince ??= t;
    this.autoProgress = Math.min(1, (t - this.readySince) / this.autoStartMs);
    if (this.autoProgress >= 1 && ready) { this.readySince = null; this.autoProgress = 0; this.startWorkout(); }
  }
  /** Результат кадра любой камеры → общий счёт, сессия и голос. */
  takeResult(view, result) {
    this.fusion.add(view.analyzer, result.t);
    const before = this.session.reps, { repAdded, goalJustReached } = this.session.apply(this.fusion);
    const reps = this.session.reps, every = view.analyzer.sayEvery ?? (view.analyzer.unit === 'sec' ? 10 : 1);
    if (repAdded) view.countedAt = this.now();
    if (repAdded && !goalJustReached) {
      if (every > 1) { if (Math.floor(reps / every) > Math.floor(before / every)) this.coach.count(reps - reps % every); } // секунды планки и прыжки — десятками
      else { this.coach.count(reps); this.speakRemaining(); }
    }
    if (this.leadView !== view) return;
    for (const ev of result.feedback) if (ev.speak && ev.code !== 'rep') this.coach.say(ev.text, { priority: ev.priority >= 2 ? 2 : 1 });
  }
  /**
   * Человек сделал повторы и ушёл из исходного положения: подход заканчивается сам, к экрану идти не нужно.
   * Посторонний в кадре и остановка камеры уходом не считаются.
   */
  watchIdle(view, frame) {
    const now = this.now(), gap = now - (this.idleCheckedAt ?? now);
    this.idleCheckedAt = now;
    const inPlace = !view.suspension && !view.analyzer.broken && ['active', 'ready'].includes(view.lastResult?.status);
    if (this.stage !== 'running' || !this.session.reps || inPlace || frame?.candidates > 1 || this.inPositionAt === null) { this.inPositionAt = now; this.idleLeft = null; return; }
    if (gap > this.analyzer.tcfg.maxFrameGapMs) this.inPositionAt += gap;
    this.idleLeft = Math.max(0, (this.fusion.ended ? ENDED_MS : IDLE_MS) - (now - this.inPositionAt));
    if (this.idleLeft) return;
    const at = this.inPositionAt;
    this.inPositionAt = this.idleLeft = null;
    this.onSetEnd(at);
  }
  onExtraFrame(view, frame) {
    if (this.disposed || view.removed) return;
    view.stalled = false;
    if (view.id !== SPACE_ID) this.trackPose(view.id, frame, false);
    let result = null;
    if (this.stage === 'preview' && !this.analyzer.calibrating) {
      view.ready = checkReadiness(frame, this.exercise); view.readyAt = frame.t;
      this.tickReadiness(frame.t);
    } else if (this.stage === 'running') {
      const measurement = measureView(view, frame);
      if (measurement) {
        if (!measurement.occludedHint) {
          this.lastMeasuredAt = this.now();
          if (view.detector?.model) this.usedModels.add(view.detector.model);
        }
        result = view.lastResult = view.analyzer.update(frame, measurement);
        this.takeResult(view, result);
      }
      this.watchIdle(view, frame);
    }
    view.renderer?.render({ frame: result?.frame ? { lm: result.frame.lm } : frame, result: result ?? { quality: view.ready?.ready ? 'ok' : 'warn', highlight: [] },
      mirrored: false, fit: 'contain', videoW: view.video.videoWidth, videoH: view.video.videoHeight, showSkeleton: this.showSkeleton, showAngles: false });
    if (view.id !== SPACE_ID) this.emit({}, true);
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
    this.analyzer.reset(); this.session.reset(); this.fusion.reset();
    for (const view of this.views.values()) view.restart();
    this.usedModels.clear(); this.suspension = null; this.lastFrame = null; this.occludedSince = null;
    this.lastMeasuredAt = this.now(); this.inPositionAt = this.idleLeft = this.idleCheckedAt = null;
    this.session.start(); this.stage = 'running'; this.emit(); return true;
  }
  pause() { if (this.stage !== 'running') return; this.session.pause(); this.analyzer.pause(); for (const view of this.views.values()) view.analyzer.pause(); this.stage = 'paused'; this.coach.cancel(); this.emit(); }
  resume() {
    if (this.stage !== 'paused') return;
    this.occludedSince = null;
    if (!this.suspension || this.activeView) { this.session.resume(); this.lastMeasuredAt = this.now(); }
    for (const view of this.views.values()) { view.occludedSince = null; view.analyzer.resume(); }
    this.analyzer.resume(); this.stage = 'running'; this.emit();
  }
  /** Почему повторы не засчитаны и сколько длился засчитанный. Берём камеру, которая увидела больше движений. */
  review() {
    const log = [this, ...this.views.values()].map(view => view.analyzer?.repLog ?? []).reduce((a, b) => (b.length > a.length ? b : a));
    const misses = {}, times = [];
    for (const rep of log) {
      const code = rep.failed ? rep.reason : rep.partial; if (code) misses[code] = (misses[code] ?? 0) + 1;
      else if (rep.durationMs) times.push(rep.durationMs);
    }
    return { misses, tempo_ms: times.length ? Math.round(median(times)) : null };
  }
  /** Закрывает подход. at — когда человек ушёл из исходного положения: время после этого в длительность не входит. */
  close(stage, at) {
    if (this.stage !== 'running' && this.stage !== 'paused') return null;
    if (Number.isFinite(at)) this.session.pause(at);
    else if (this.loop?.running && this.now() - this.lastMeasuredAt > this.loop.stallMs) this.session.pause(this.lastMeasuredAt);
    const summary = { ...this.session.finish(), ...this.review(), ...(this.analyzer.stats && { vision_stats: this.analyzer.stats }), pose_model: this.usedModels.size === 1 ? [...this.usedModels][0] : null };
    this.stage = stage; this.idleLeft = null;
    this.coach.cancel();
    this.emit();
    return summary;
  }
  finish(at) { return this.close('done', at); }
  /** Впереди ещё подход: камера и распознавание остаются включёнными, счёт ждёт. */
  endSet(at) { return this.close('rest', at); }
  /** Отдых закончен: следующий подход начнётся сам, когда человек займёт исходное положение. */
  nextSet() { if (this.stage === 'rest') this.reset(); }
  /** Все подходы закончены раньше срока, прямо из отдыха. */
  stopResting() { if (this.stage === 'rest') { this.stage = 'done'; this.coach.cancel(); this.emit(); } }
  reset() {
    const wasRunning = this.stage === 'running' || this.stage === 'paused';
    this.usedModels.clear(); this.suspension = null; this.lastFrame = null; this.occludedSince = null;
    this.analyzer?.reset(); this.session?.reset(); this.fusion.reset(); this.coach.cancel();
    for (const view of this.views.values()) view.restart();
    this.readySince = null; this.autoProgress = 0;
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
  fail(message, code = null) { this.waiting = null; this.error = { message, code }; this.emit(); }
  /** live — обычный кадр: страница может объединить несколько таких обновлений в одно. */
  emit(extra = {}, live = false) {
    if (this.disposed) return;
    const lead = this.leadView;
    this.onState({
      stage: this.stage, error: this.error, suspension: lead === this ? this.suspension : null, cameraIssue: this.cameraIssue, enabling: this.enabling, waiting: this.waiting, exercise: this.exercise, variant: this.variant, mode: this.mode, result: lead.lastResult, readiness: this.lastReady, views: [...this.views.values()].filter(view => view.id !== SPACE_ID).map(view => view.status), pose3d: this.pose3d,
      session: this.session ? { state: this.session.state, reps: this.session.reps, attempts: this.session.attempts, goal: this.session.goal, goalReached: this.session.goalReached, elapsedMs: this.session.elapsedMs, remaining: this.session.remaining } : null,
      sound: this.coach.enabled, showSkeleton: this.showSkeleton, cameraActive: this.camera.active, facing: this.camera.facing, stats: this.stats, activeModel: this.detector?.model, calibrating: !!this.analyzer?.calibrating, autoProgress: this.autoProgress, idleLeft: this.idleLeft, ...extra,
    }, live);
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
    clearTimeout(this.lostTimer);
    this.stopLoop(); this.loop = null;
    for (const view of this.views.values()) view.remove();
    this.views.clear();
    this.camera.stop();
    try { this.detector?.dispose?.(); } catch { /* */ } this.detector = null;
    this.coach.dispose();
    this.renderer?.clear?.();
  }
}

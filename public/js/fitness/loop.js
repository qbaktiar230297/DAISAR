// Цикл детекции: ровно один на страницу, без повторной обработки одного кадра, частота inference отделена от отрисовки
// и адаптивно снижается при задержках (перегрев/слабое устройство).
const defaultDeps = () => ({
  now: () => performance.now(),
  watch: (callback, delay) => { const id = setTimeout(callback, delay); return () => clearTimeout(id); },
  schedule: (video, cb) => {
    if (typeof video.requestVideoFrameCallback === 'function') { const id = video.requestVideoFrameCallback((now, meta) => cb(meta)); return () => video.cancelVideoFrameCallback?.(id); }
    const id = requestAnimationFrame(() => cb(null)); return () => cancelAnimationFrame(id);
  },
});

export class DetectionLoop {
  /**
   * detect(video, ts) → frame; onFrame(frame, stats). Бюджет: целевой интервал растёт, если среднее время inference выше порога,
   * и возвращается назад, когда устройство справляется.
   */
  constructor({ video, detect, onFrame, onError, onStall, stallMs = 400, minIntervalMs = 0, maxIntervalMs = 140, budgetMs = 38 }, deps = {}) {
    Object.assign(this, { video, detect, onFrame, onError, onStall, stallMs, minIntervalMs, maxIntervalMs, budgetMs });
    this.d = { ...defaultDeps(), ...deps };
    this.running = false; this.cancel = null; this.lastRun = -Infinity; this.lastMediaTime = -1;
    this.interval = minIntervalMs; this.avgInfer = 0; this.fps = 0; this.frames = 0; this.degraded = false; this.errors = 0;
    this.fpsWindow = [];
  }

  start() {
    if (this.running) return false; // второй цикл не запускаем
    this.running = true; this.lastMediaTime = -1; this.lastRun = -Infinity; this.errors = 0;
    const tick = (meta) => {
      if (!this.running || this.tick !== tick) return;
      try { this.run(meta); this.errors = 0; } catch (e) { this.errors++; if (this.errors >= 5) { this.stop(); this.onError?.(e); return; } }
      if (this.running && this.tick === tick) this.cancel = this.d.schedule(this.video, tick);
    };
    this.tick = tick;
    this.cancel = this.d.schedule(this.video, tick);
    this.armWatchdog();
    return true;
  }

  run(meta) {
    const v = this.video; const now = this.d.now();
    if (!v || v.readyState < 2 || v.videoWidth === 0) return;
    const mediaTime = meta?.mediaTime ?? v.currentTime;
    if (mediaTime === this.lastMediaTime) return;          // тот же кадр — повторно не обрабатываем
    if (now - this.lastRun < this.interval) return;       // отделяем частоту inference от частоты кадров
    this.lastMediaTime = mediaTime; this.lastRun = now;
    const t0 = this.d.now();
    const frame = this.detect(v, t0);
    const dt = this.d.now() - t0;
    this.avgInfer = this.avgInfer ? this.avgInfer * 0.85 + dt * 0.15 : dt;
    this.adapt();
    this.fpsWindow.push(now); while (this.fpsWindow.length && now - this.fpsWindow[0] > 1000) this.fpsWindow.shift();
    this.fps = this.fpsWindow.length; this.frames++;
    this.armWatchdog();
    this.onFrame?.(frame, { fps: this.fps, inferMs: this.avgInfer, intervalMs: this.interval, degraded: this.degraded });
  }

  adapt() {
    if (this.avgInfer > this.budgetMs && this.interval < this.maxIntervalMs) { this.interval = Math.min(this.maxIntervalMs, Math.max(this.interval, 10) * 1.25); this.degraded = true; }
    else if (this.avgInfer < this.budgetMs * 0.6 && this.interval > this.minIntervalMs) { this.interval = Math.max(this.minIntervalMs, this.interval * 0.85); if (this.interval <= this.minIntervalMs + 1) this.degraded = false; }
  }

  armWatchdog() {
    if (!this.onStall) return;
    this.cancelWatchdog?.();
    const tick = this.tick;
    this.cancelWatchdog = this.d.watch(() => {
      if (this.running && this.tick === tick) this.onStall();
    }, this.stallMs);
  }

  stop() { this.running = false; this.cancelWatchdog?.(); this.cancelWatchdog = null; try { this.cancel?.(); } catch { /* */ } this.cancel = null; }
}

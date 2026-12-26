// Обёртка над MediaPipe Pose Landmarker (@mediapipe/tasks-vision, режим VIDEO). Работает только в браузере.
// Файлы wasm и модели отдаёт наш же сервер (/vendor/mediapipe) — внешние CDN не нужны, видео никуда не передаётся.
// Основная камера распознаётся в потоке страницы (GPU), нагрузка снижается адаптивной частотой inference (см. loop.js).
// Дополнительные камеры — WorkerPoseDetector: лёгкая модель на процессоре в фоновом потоке, страница не тормозит.
// Панорама распознаётся тем же потоком, но на видеокарте и выбранной моделью (см. SourceDetector в panorama.js).
import { toFrame } from './pose.js';

const BASE = '/vendor/mediapipe';
export const MODELS = Object.fromEntries(['lite', 'full', 'heavy'].map(id => [id, `${BASE}/models/pose_landmarker_${id}.task`]));
export function modelOrder(model, { mobile = false, memory = 0, cores = 0 } = {}) {
  const preferred = model === 'auto' ? (!mobile && (!memory || memory >= 8) && cores >= 8 ? 'heavy' : memory > 0 && memory <= 2 ? 'lite' : 'full') : model;
  return preferred === 'heavy' ? ['heavy', 'full', 'lite'] : preferred === 'full' ? ['full', 'lite'] : ['lite'];
}

export class DetectorError extends Error { constructor(message, cause) { super(message); this.name = 'DetectorError'; this.cause = cause; } }

let visionPromise = null, attempts = 0;
// Браузер запоминает неудачную загрузку модуля до перезагрузки страницы, поэтому при повторе меняем адрес (?r=N)
export const loadVision = () => (visionPromise ||= import(`${BASE}/vision_bundle.mjs${attempts++ ? `?r=${Date.now()}` : ''}`)
  .then(async (m) => ({ m, fileset: await m.FilesetResolver.forVisionTasks(`${BASE}/wasm`) }))
  .catch(error => { visionPromise = null; throw error; }));

export class PoseDetector {
  constructor() { this.landmarker = null; this.delegate = null; this.model = null; this.requestedModel = null; this.lastTs = 0; this.initializing = null; this.generation = 0; }
  get ready() { return !!this.landmarker; }

  async init({ model = 'lite', delegate = 'GPU' } = {}) {
    if (this.landmarker && this.requestedModel === model) return this;
    if (this.initializing) return this.initializing;
    const generation = this.generation;
    this.initializing = (async () => {
      if (typeof WebAssembly !== 'object') throw new DetectorError('Браузер не поддерживает WebAssembly — AI-тренер недоступен. Обновите браузер.');
      let vision;
      try { vision = await loadVision(); } catch (e) { throw new DetectorError('Не удалось загрузить модуль распознавания. Повторите при стабильном соединении.', e); }
      const opts = (base) => ({ baseOptions: base, runningMode: 'VIDEO', numPoses: 2, minPoseDetectionConfidence: 0.5, minPosePresenceConfidence: 0.5, minTrackingConfidence: 0.5 });
      // Варианты запуска по порядку. На iPhone/iPad GPU-режим MediaPipe нестабилен, поэтому начинаем с процессора;
      // модель можно передать готовым буфером: так не зависим от потоковой загрузки внутри MediaPipe.
      const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
      const mobile = ios || /Android|Mobile/.test(navigator.userAgent);
      const delegates = ios || delegate === 'CPU' ? ['CPU'] : [delegate, 'CPU'];
      const errors = [];
      for (const candidate of modelOrder(model, { mobile, memory: navigator.deviceMemory, cores: navigator.hardwareConcurrency })) {
        if (generation !== this.generation) return this;
        let buffer;
        try {
          const response = await fetch(MODELS[candidate]);
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          buffer = new Uint8Array(await response.arrayBuffer());
        } catch (e) { errors.push(e); continue; }
        for (const d of delegates) {
          if (generation !== this.generation) return this;
          try {
            const next = await vision.m.PoseLandmarker.createFromOptions(vision.fileset, opts({ modelAssetBuffer: buffer, delegate: d }));
            if (generation !== this.generation) { next.close(); return this; }
            this.landmarker?.close();
            this.landmarker = next;
            this.model = candidate; this.requestedModel = model; this.delegate = d; this.lastTs = 0;
            return this;
          } catch (e) { errors.push(e); }
        }
      }
      throw new DetectorError('Не удалось запустить модель позы. Проверьте соединение или выберите «Быстрая».', errors);
    })();
    try { return await this.initializing; } finally { this.initializing = null; }
  }

  /** Один кадр: возвращает «кадр» для анализаторов. ts — монотонно растущие миллисекунды. */
  detect(video, ts, region) {
    if (!this.landmarker) throw new DetectorError('Модель ещё не загружена');
    const t = Math.max(Math.round(ts), this.lastTs + 1); // MediaPipe требует строго возрастающие метки времени
    this.lastTs = t;
    const res = this.landmarker.detectForVideo(video, t);
    const aspect = video.videoWidth && video.videoHeight ? video.videoWidth / video.videoHeight : 1;
    return toFrame(res, ts, aspect, region);
  }

  dispose() { this.generation++; try { this.landmarker?.close(); } catch { /* */ } this.landmarker = null; this.model = null; }
}

const WORKER_WIDTH = 640; // модель всё равно уменьшает кадр; маленькая копия дешевле для передачи в поток

/** Тот же контракт, что у PoseDetector, но detect возвращает Promise. Один поток на камеру. */
export class WorkerPoseDetector {
  /** attempts(model) — какие пары [модель, исполнитель] пробовать по порядку. */
  constructor({ createWorker = () => new Worker('/js/fitness/pose-worker.js'), grab = (video, options) => createImageBitmap(video, options), attempts = model => [[model, 'CPU']] } = {}) {
    Object.assign(this, { createWorker, grab, attempts });
    this.worker = null; this.model = null; this.requested = null; this.waiting = new Map(); this.lastId = 0; this.generation = 0;
  }
  get ready() { return !!this.model; }

  async init({ model = 'lite' } = {}) {
    if (this.ready && this.requested === model) return this;
    this.dispose();
    const { generation } = this;
    let failure;
    for (const [candidate, delegate] of this.attempts(model)) {
      try {
        this.start();
        await this.call({ type: 'init', base: BASE, model: MODELS[candidate], delegate });
        this.model = candidate; this.requested = model;
        return this;
      } catch (error) { failure = error; }
      if (generation !== this.generation) break; // камеру выключили, пока модель загружалась
      this.stop();
    }
    throw new DetectorError('Распознавание недоступно', failure);
  }
  start() {
    this.worker = this.createWorker();
    this.worker.onmessage = ({ data }) => {
      const call = this.waiting.get(data.id);
      this.waiting.delete(data.id);
      if (data.error) call?.reject(new DetectorError(data.error)); else call?.resolve(data.result);
    };
    this.worker.onerror = event => this.fail(new DetectorError(event.message || 'Фоновое распознавание остановилось'));
  }

  async detect(video, ts) {
    if (!this.model) throw new DetectorError('Модель ещё не загружена');
    const { videoWidth: w, videoHeight: h } = video;
    const scale = Math.min(1, WORKER_WIDTH / Math.max(w, h));
    return this.detectImage(await this.grab(video, { resizeWidth: Math.round(w * scale), resizeHeight: Math.round(h * scale), resizeQuality: 'low' }), ts, w / h);
  }
  /** Готовый снимок (ImageBitmap). Он уходит в поток целиком, без копирования. */
  async detectImage(image, ts, aspect) {
    if (!this.model) { image.close(); throw new DetectorError('Распознавание остановлено'); }
    return toFrame(await this.call({ type: 'detect', image, t: ts }, [image]), ts, aspect);
  }

  call(message, transfer = []) {
    return new Promise((resolve, reject) => {
      const id = ++this.lastId;
      this.waiting.set(id, { resolve, reject });
      this.worker.postMessage({ ...message, id }, transfer);
    });
  }
  fail(error) { for (const call of this.waiting.values()) call.reject(error); this.waiting.clear(); }
  stop() { this.worker?.terminate(); this.worker = null; this.model = null; this.fail(new DetectorError('Распознавание остановлено')); }
  dispose() { this.generation++; this.stop(); }
}

// Панорама: кадры всех IP-камер сходятся в одно видео. Для тренера это обычный источник видео (см. Screen):
// человека он видит через «вид спортсмена» — плоский вырез панорамы, который сам находит человека и следует за ним.
import { openBridgeStream, CameraError, IP_PREFIX } from './camera.js';
import { createMultiView } from './multiview.js';
import { modelOrder, PoseDetector, WorkerPoseDetector } from './detector.js';
import { balance, coverage, defaultCameras, fromPanorama, lens, panoramaAspect, panoramaBounds, parseCamera, planSeams, toPanorama } from './stitch.js';
import { Stitcher, GRID } from './stitch-gl.js';
import { LM } from './pose.js';

export const PANORAMA_ID = `${IP_PREFIX}*`; // в имени потока звёздочки быть не может, с камерой не совпадёт
const HEIGHT = 512, MAX_WIDTH = 2048;      // размер картинки панорамы
const WAIT_MS = 200;                       // камеру, которая молчит дольше, панорама не ждёт
const SILENT_MS = 1500;                    // а через столько убирает её застывший кадр
const BALANCE_MS = 2000;
const PERSON_MS = 1500;                    // шов обходит всё место, которое человек занимал за это время

export const panoramaSupported = () => typeof WebGL2RenderingContext === 'function' && 'requestVideoFrameCallback' in (globalThis.HTMLVideoElement?.prototype ?? {});

/** Настройки для подключённых камер. Незнакомая камера встаёт справа от остальных; если знакомых нет — обычный веер. */
export function restoreCameras(saved, ids) {
  const known = new Map((Array.isArray(saved) ? saved : []).map(parseCamera).filter(Boolean).map(camera => [camera.id, camera]));
  const fan = defaultCameras(ids);
  if (!ids.some(id => known.has(id))) return fan;
  let last = Math.max(...ids.flatMap(id => (known.has(id) ? [known.get(id).yaw] : [])));
  return ids.map((id, i) => known.get(id) ?? { ...fan[i], yaw: last = Math.min(180, last + 60) });
}

// ---- синхронизация ----
/** Время кадра по часам самой камеры (метка RTP). Сеть доставляет кадры рывками, а метки идут ровно. */
export class FrameClock {
  constructor() { this.fastest = []; }
  time({ rtpTimestamp, receiveTime } = {}, now) {
    const received = receiveTime ?? now;
    if (!Number.isFinite(rtpTimestamp)) return received;
    const media = rtpTimestamp / 90, delay = received - media;
    if (this.fastest.length && Math.abs(delay - this.fastest[0].delay) > 2000) this.fastest = []; // камера перезапустилась
    // Опора — самая быстрая доставка за последние 10 секунд: остальные кадры просто задержались в сети.
    this.fastest = this.fastest.filter(item => now - item.now < 10000 && item.delay < delay);
    this.fastest.push({ now, delay });
    return media + this.fastest[0].delay;
  }
}

/**
 * Кадры одного момента. lanes: [{ frames: [{ t }], delay, live }]. Ориентир — самая отстающая из работающих камер:
 * ждать лишнего не нужно, а у остальных берётся кадр, ближайший к её времени.
 */
export function pickFrames(lanes) {
  const times = lanes.filter(lane => lane.live && lane.frames.length).map(lane => lane.frames.at(-1).t + lane.delay);
  const moment = times.length ? Math.min(...times) : null;
  const picked = lanes.map(lane => (moment === null ? lane.frames.at(-1) ?? null
    : lane.frames.reduce((best, frame) => (!best || Math.abs(frame.t + lane.delay - moment) <= Math.abs(best.t + lane.delay - moment) ? frame : best), null)));
  return { moment, picked };
}

/** Насколько второй ряд движений отстаёт от первого. Ряды: [{ t, value }]. Возвращает { lag, score } или null. */
export function estimateLag(first, second, { range = 600, step = 10 } = {}) {
  const from = Math.max(first[0]?.t, second[0]?.t), to = Math.min(first.at(-1)?.t, second.at(-1)?.t);
  const count = Math.floor((to - from) / step);
  if (!(count > 3 * range / step)) return null;
  const even = list => {
    let at = 0;
    return Array.from({ length: count }, (_, i) => {
      const t = from + i * step;
      while (list[at + 1].t < t) at++;
      const [a, b] = [list[at], list[at + 1]];
      return a.value + (b.value - a.value) * (t - a.t) / Math.max(b.t - a.t, 1e-6);
    });
  };
  const a = even(first), b = even(second), shift = Math.round(range / step);
  let best = null;
  for (let lag = -shift; lag <= shift; lag++) {
    const n = count - Math.abs(lag), i0 = Math.max(0, -lag);
    let sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0;
    for (let i = i0; i < i0 + n; i++) { const x = a[i], y = b[i + lag]; sa += x; sb += y; saa += x * x; sbb += y * y; sab += x * y; }
    const score = (n * sab - sa * sb) / (Math.sqrt((n * saa - sa * sa) * (n * sbb - sb * sb)) || 1);
    if (!best || score > best.score) best = { lag: lag * step, score };
  }
  return best;
}

// ---- вид спортсмена ----
const RAD = Math.PI / 180, SCAN_MS = 900, SCAN_STEP = 50 * RAD, SCAN_LOOKS = 2;
/** Точка плоского вида (0..1) → направление, и обратно. */
export function fromView({ azimuth, left, right, top, bottom }, x, y) {
  const across = left + x * (right - left);
  return [Math.sin(azimuth) + Math.cos(azimuth) * across, top + y * (bottom - top), Math.cos(azimuth) - Math.sin(azimuth) * across];
}
export function toView({ azimuth, left, right, top, bottom }, [x, y, z]) {
  const ahead = x * Math.sin(azimuth) + z * Math.cos(azimuth);
  if (ahead <= 1e-6) return null;
  return { x: ((x * Math.cos(azimuth) - z * Math.sin(azimuth)) / ahead - left) / (right - left), y: (y / ahead - top) / (bottom - top) };
}

/**
 * Куда смотреть распознаванию. Панорама слишком широкая, чтобы искать в ней человека целиком: пока его нет, вид обходит
 * её по частям, а найдя — стоит на месте и сдвигается, только если человек уходит к краю. Прямые линии в нём остаются прямыми.
 */
export class AthleteView {
  constructor({ isLocked = () => false } = {}) { this.isLocked = isLocked; this.reset(null); }
  reset(bounds) { this.bounds = bounds; this.view = null; this.stop = 0; this.looks = 0; this.seenAt = -Infinity; }
  at(azimuth) {
    const { left, right, top, bottom } = this.bounds, half = Math.min(45 * RAD, (right - left) / 2), wide = Math.tan(half), spare = half * 0.6;
    const centre = right - left <= 2 * spare ? (left + right) / 2 : Math.min(right - spare, Math.max(left + spare, azimuth));
    const view = { azimuth: centre, left: -wide, right: wide, top: top * 1.2, bottom: bottom * 1.2 };
    return { ...view, aspect: (view.right - view.left) / (view.bottom - view.top) };
  }
  get stops() {
    const { left, right } = this.bounds, half = Math.min(45 * RAD, (right - left) / 2), free = right - left - 2 * half, count = Math.ceil(free / SCAN_STEP - 1e-6);
    return count < 1 ? [(left + right) / 2] : Array.from({ length: count + 1 }, (_, i) => left + half + free * i / count);
  }
  /** Вид для следующего кадра. */
  next(t) {
    const { stops, bounds } = this;
    if (!this.view) { this.view = this.at((bounds.left + bounds.right) / 2); this.stop = Math.ceil(stops.length / 2) - 1; } // чаще всего человек в середине
    else if (t - this.seenAt > SCAN_MS && !this.isLocked() && ++this.looks >= SCAN_LOOKS) {
      this.looks = 0; this.stop = (this.stop + 1) % stops.length;
      this.view = this.at(stops[this.stop]);
    }
    return this.view;
  }
  /** Результат распознавания: если человек уходит к краю, следующий кадр будет снят с нового места. */
  follow(frame, t) {
    if (!frame.candidates) return;
    this.seenAt = t; this.looks = 0;
    if (!frame.lm || this.isLocked()) return;
    const body = [LM.L_SHOULDER, LM.R_SHOULDER, LM.L_HIP, LM.R_HIP].map(id => frame.lm[id]).filter(point => point.v >= 0.3);
    if (!body.length) return;
    const x = body.reduce((sum, point) => sum + point.x, 0) / body.length;
    const edge = frame.lm.some(point => point.v >= 0.5 && (point.x < 0.04 || point.x > 0.96));
    if (Math.abs(x - 0.5) < (edge ? 0.06 : 0.24)) return;
    const [dx, , dz] = fromView(this.view, x, 0.5), moved = this.at(Math.atan2(dx, dz));
    if (Math.abs(moved.azimuth - this.view.azimuth) > 4 * RAD) this.view = moved;
  }
  /** Вид неподвижно встаёт на это направление (разметка перекладины). */
  hold(azimuth) { this.view = this.at(azimuth); return this.view; }
}

// ---- панорама ----
export class Panorama {
  /**
   * onStatus([{ id, name, live, message }]) — связь с камерами; onSize() — изменился размер картинки; onMove() — следующие
   * координаты распознавания отсчитываются от нового вида.
   */
  constructor({ canvas, open = openBridgeStream, stitcher = new Stitcher(canvas), doc = globalThis.document, now = () => performance.now(),
    frame = callback => requestAnimationFrame(callback), cancel = id => cancelAnimationFrame(id), snapshot = (...args) => createImageBitmap(...args),
    onStatus = () => {}, onSize = () => {}, onMove = () => {}, isLocked = () => false }) {
    Object.assign(this, { canvas, open, stitcher, doc, now, frame, cancel, snapshot, onStatus, onSize, onMove });
    this.sources = []; this.cameras = []; this.lanes = new Map(); this.callbacks = new Map(); this.lastCallback = 0;
    this.athlete = new AthleteView({ isLocked }); this.shownView = null; this.guide = null; this.hold = null;
    this.bounds = null; this.reset();
    stitcher.onRestore = () => {
      for (const lane of this.lanes.values()) lane.frames = [];
      for (const layer of this.layers ?? []) layer.slot = null;
    };
  }
  reset() {
    this.readyState = 0; this.currentTime = 0; this.bodies = []; this.sides = {}; this.balancedAt = -Infinity; this.shown = ''; this.layers = null;
    this.athlete.reset(this.bounds); this.shownView = null;
  }
  get videoWidth() { return this.canvas.width; }
  get videoHeight() { return this.canvas.height; }

  /** sources: [{ id, name }], cameras: их настройки в том же порядке (см. stitch.js). */
  configure(sources, cameras) {
    this.sources = sources; this.cameras = cameras;
    this.layout();
    this.sync();
  }
  /** Изменились только настройки камер: соединения не трогаем. */
  adjust(cameras) {
    const switched = cameras.some((camera, i) => !!camera.off !== !!this.cameras[i]?.off);
    this.cameras = cameras;
    this.layout();
    if (switched) { this.sync(); this.notify(); }
    this.redraw();
  }
  /** Пока человек двигает ползунки, рамка панорамы стоит на месте: иначе картинка прыгала бы вслед за каждой правкой. */
  holdFrame(on) { this.hold = on ? this.bounds : null; if (!on) { this.layout(); this.redraw(); } }
  get active() { return this.cameras.map((camera, index) => ({ camera, index })).filter(({ camera }) => !camera.off); }
  layout() {
    const cameras = this.active.map(item => item.camera);
    this.views = new Map(cameras.map(camera => [camera.id, lens(camera)]));
    const bounds = this.hold ?? panoramaBounds(cameras), before = JSON.stringify(this.bounds);
    this.bounds = bounds;
    const aspect = panoramaAspect(bounds), width = Math.round(Math.min(MAX_WIDTH, HEIGHT * aspect) / 2) * 2;
    const height = Math.round(width / aspect / 2) * 2, resized = this.canvas.width !== width || this.canvas.height !== height;
    this.stitcher.resize(width, height);
    if (before !== JSON.stringify(bounds)) { this.athlete.reset(bounds); this.bodies = []; }
    if (resized) this.onSize();
  }

  // ---- связь с камерами ----
  /** Открывает камеры. Обещание исполняется с первым кадром: остальные камеры присоединяются по мере готовности. */
  start({ signal } = {}) {
    this.close();
    const first = new Promise((resolve, reject) => { this.waiting = { resolve, reject, failed: new Map() }; });
    const stop = () => { this.waiting?.reject(new CameraError('cancelled', 'Запуск камеры отменён.')); this.waiting = null; this.close(); };
    signal?.addEventListener('abort', stop, { once: true });
    this.links = createMultiView({
      container: this.doc.createElement('div'), doc: this.doc, onSelect() {}, // окна не показываем: нужны только соединения
      open: async (name, options) => {
        const id = IP_PREFIX + name;
        this.report(id, { live: false, message: 'Подключение…' });
        try { return await this.open(name, options); } catch (error) { this.failed(id, error); throw error; }
      },
      onOpen: (id, { video }) => this.join(id, video),
      onClose: id => this.leave(id),
    });
    this.sync();
    const track = { kind: 'video', readyState: 'live', stop() { this.readyState = 'ended'; } };
    return first.then(() => ({ stream: { panorama: this, getTracks: () => [track], getVideoTracks: () => [track] }, peer: { close: () => this.close() } }),
      error => { this.close(); throw error; });
  }
  sync() {
    this.links?.sync(this.active.map(({ index }) => ({ deviceId: this.sources[index].id, name: this.sources[index].name })));
  }
  failed(id, error) {
    this.report(id, { live: false, message: error.message });
    if (!this.waiting) return;
    this.waiting.failed.set(id, error);
    if (!this.active.every(({ camera }) => this.waiting.failed.has(camera.id))) return;
    this.waiting.reject([...this.waiting.failed.values()].find(item => item.retryMs) ?? error); // хоть одна камера может ответить позже
    this.waiting = null;
  }
  report(id, state) {
    this.status = { ...this.status, [id]: { ...this.status?.[id], ...state } };
    this.notify();
  }
  notify() { this.onStatus(this.active.map(({ index }) => ({ ...this.sources[index], live: false, message: '', ...this.status?.[this.sources[index].id] }))); }
  join(id, video) {
    this.leave(id);
    const lane = { id, video, clock: new FrameClock(), frames: [], at: -Infinity, gain: [1, 1, 1], even: false, seam: null, motion: null };
    const next = (now, meta) => {
      if (this.lanes.get(id) !== lane) return;
      lane.request = video.requestVideoFrameCallback(next);
      this.take(lane, meta);
    };
    this.lanes.set(id, lane);
    lane.request = video.requestVideoFrameCallback(next);
  }
  leave(id) {
    const lane = this.lanes.get(id);
    if (!lane) return;
    this.lanes.delete(id);
    lane.video.cancelVideoFrameCallback?.(lane.request);
    this.stitcher.forget(id, lane.frames.map(frame => frame.slot));
    for (const layer of this.layers ?? []) if (layer.camera.id === id) layer.slot = null;
    this.report(id, { live: false, message: 'Связь потеряна. Переподключаю…' });
    this.redraw();
  }
  close() {
    this.links?.stop(); this.links = null;
    this.cancel(this.pending); this.pending = 0;
    this.callbacks.clear();
    this.status = {};
    this.reset();
  }

  // ---- кадры ----
  take(lane, meta) {
    if (this.stitcher.broken || !lane.video.videoWidth) return;
    const now = this.now(), frame = { t: lane.clock.time(meta, now), slot: this.stitcher.capture(lane.id, lane.video) };
    if (!(frame.t > (lane.frames.at(-1)?.t ?? -Infinity))) { for (const old of lane.frames.splice(0)) this.stitcher.release(lane.id, old.slot); }
    lane.frames.push(frame);
    lane.at = now;
    const camera = this.cameras.find(item => item.id === lane.id), aspect = lane.video.videoWidth / lane.video.videoHeight;
    if (camera && Math.abs(camera.aspect - aspect) > 0.01) { camera.aspect = aspect; this.layout(); }
    if (!this.status[lane.id]?.live) this.report(lane.id, { live: true, message: '' });
    if (lane.motion) this.feel(lane, frame);
    this.schedule();
  }
  schedule() { this.pending ||= this.frame(() => { this.pending = 0; this.render(); }); }
  redraw() { this.shown = ''; if (this.links) this.schedule(); }

  render() {
    const now = this.now(), lanes = this.active.map(({ camera }) => ({ camera, lane: this.lanes.get(camera.id) }));
    for (const { lane } of lanes) {
      if (!lane?.frames.length || now - lane.at < SILENT_MS) continue;
      for (const old of lane.frames.splice(0)) this.stitcher.release(lane.id, old.slot);
      this.report(lane.id, { live: false, message: 'Кадры не поступают' });
    }
    const { moment, picked } = pickFrames(lanes.map(({ camera, lane }) => ({ frames: lane?.frames ?? [], delay: camera.delay, live: !!lane && now - lane.at < WAIT_MS })));
    if (this.stitcher.broken) return;
    if (!picked.some(Boolean)) { if (this.layers) this.paint(); return; } // все камеры пропали: застывший кадр не оставляем
    lanes.forEach(({ lane }, i) => { // более старые кадры уже не понадобятся
      const index = lane?.frames.indexOf(picked[i]) ?? 0;
      for (const old of lane?.frames.splice(0, Math.max(0, index)) ?? []) this.stitcher.release(lane.id, old.slot);
    });
    this.bodies = this.bodies.filter(body => now - body.at < PERSON_MS);
    const plan = planSeams(lanes.map(item => item.camera), this.bodies.flatMap(body => body.points), this.sides);
    let settling = false;
    lanes.forEach(({ lane }, i) => { // шов переезжает плавно
      if (!lane) return;
      const seam = lane.seam ??= { ...plan[i] };
      for (const key of ['shift', 'soft']) {
        const step = plan[i][key] - seam[key];
        if (Math.abs(step) > 0.005) { seam[key] += step * 0.2; settling = true; } else seam[key] = plan[i][key];
      }
    });
    const key = picked.map(frame => frame?.t).join();
    if (key === this.shown && !settling) return;
    const fresh = key !== this.shown;
    this.shown = key;
    this.layers = lanes.map(({ camera, lane }, i) => ({ camera, view: this.views.get(camera.id), slot: picked[i]?.slot ?? null, gain: lane?.gain ?? [1, 1, 1], ...(lane?.seam ?? plan[i]) }));
    if (now - this.balancedAt > BALANCE_MS || lanes.some(({ lane }) => lane?.frames.length && !lane.even)) this.even(lanes, now);
    this.paint();
    if (!fresh) return;
    this.readyState = 4;
    this.currentTime = (moment ?? now) / 1000;
    this.waiting?.resolve(); this.waiting = null;
    const callbacks = [...this.callbacks.values()];
    this.callbacks.clear();
    for (const callback of callbacks) callback(now, { mediaTime: this.currentTime });
  }
  paint() { this.stitcher.draw(this.layers, this.bounds, { guide: this.guide }); }

  /** Яркость и оттенок соседних камер подгоняются друг к другу по общим местам: сразу, если камера новая, иначе плавно. */
  even(lanes, now) {
    this.balancedAt = now;
    const live = lanes.map(({ lane }, i) => ({ lane, layer: this.layers[i] })).filter(({ layer }) => layer.slot);
    const joined = live.some(({ lane }) => !lane.even);
    for (const { lane } of live) lane.even = true;
    if (live.length < 2) return;
    const gains = balance(live.map(({ layer }) => this.stitcher.sample(layer, this.bounds)));
    live.forEach(({ lane, layer }, i) => { layer.gain = lane.gain = lane.gain.map((value, c) => (joined ? gains[i][c] : value + (gains[i][c] - value) * 0.3)); });
  }

  // ---- контракт <video> для цикла распознавания ----
  requestVideoFrameCallback(callback) { this.callbacks.set(++this.lastCallback, callback); return this.lastCallback; }
  cancelVideoFrameCallback(id) { this.callbacks.delete(id); }

  // ---- вид спортсмена ----
  viewSize({ aspect }) {
    const height = Math.min(this.canvas.height, Math.floor(this.canvas.width / aspect));
    return { width: Math.round(height * aspect), height };
  }
  /** Рисует вид на том же холсте, забирает его и сразу возвращает панораму: на экран попадает только она. */
  capture(view, take) {
    const { width, height } = this.viewSize(view);
    this.stitcher.draw(this.layers, view, { width, height });
    const result = take(this.canvas, 0, this.canvas.height - height, width, height);
    this.paint();
    return result;
  }
  async detect(detector, t) {
    const view = this.athlete.next(t);
    const frame = await detector.detectImage(await this.capture(view, this.snapshot), t, view.aspect);
    if (this.athlete.view === view) { this.trackSeam(frame, view); this.athlete.follow(frame, t); } // иначе вид успели переставить
    if (this.shownView !== view) { this.shownView = view; this.onMove(); }
    return frame;
  }
  trackSeam(frame, view) {
    const visible = frame.lm?.filter(point => point.v >= 0.5) ?? [];
    if (visible.length < 4) return;
    this.bodies.push({ at: this.now(), points: visible.map(point => fromView(view, point.x, point.y)) });
  }
  /** Точка вида спортсмена → точка картинки панорамы. */
  toPicture(point) { return this.shownView ? { ...point, ...toPanorama(this.bounds, fromView(this.shownView, point.x, point.y)) } : point; }
  /** Две точки на картинке (перекладина) → те же точки в виде спортсмена. Вид встаёт напротив и не двигается, пока отметка действует. */
  holdLine(...points) {
    const directions = points.map(({ x, y }) => fromPanorama(this.bounds, x, y));
    const view = this.shownView = this.athlete.hold(Math.atan2(directions.reduce((sum, d) => sum + d[0], 0), directions.reduce((sum, d) => sum + d[2], 0)));
    return directions.map(direction => toView(view, direction)).filter(Boolean);
  }
  /** Снимок вида спортсмена для детального разбора. */
  picture() {
    if (!this.layers || !this.shownView) return null;
    const { width, height } = this.viewSize(this.shownView), canvas = this.doc.createElement('canvas');
    canvas.width = canvas.videoWidth = width; canvas.height = canvas.videoHeight = height; canvas.readyState = 4;
    this.capture(this.shownView, (...area) => canvas.getContext('2d').drawImage(...area, 0, 0, width, height));
    return canvas;
  }

  // ---- настройка ----
  /** Свежие кадры камер для OpenCV: [{ id, image }]. */
  async grab(ids) {
    const list = await Promise.all(ids.map(async id => {
      const video = this.lanes.get(id)?.video;
      return video?.videoWidth ? { id, image: await createImageBitmap(video) } : null;
    }));
    return list.filter(Boolean);
  }
  feel(lane, frame) {
    const camera = this.cameras.find(item => item.id === lane.id);
    const cells = this.stitcher.sample({ camera, slot: frame.slot }, this.bounds), before = lane.motion.cells;
    lane.motion.cells = cells;
    if (!before) return;
    const change = new Float32Array(GRID.width * GRID.height).fill(-1);
    for (let i = 0; i < change.length; i++) {
      const at = i * 4;
      if (cells[at + 3]) change[i] = Math.abs(cells[at] - before[at]) + Math.abs(cells[at + 1] - before[at + 1]) + Math.abs(cells[at + 2] - before[at + 2]);
    }
    lane.motion.series.push({ t: frame.t, change });
  }
  /**
   * Измеряет, насколько одни камеры показывают движение позже других. Человек должен пройти через общие зоны.
   * Возвращает [{ id, delay }] или null, если движения не хватило.
   */
  async measureDelays(ms, wait = time => new Promise(resolve => setTimeout(resolve, time))) {
    for (const lane of this.lanes.values()) lane.motion = { cells: null, series: [] };
    await wait(ms);
    const lanes = [...this.lanes.values()].filter(lane => lane.motion?.series.length > 10), motions = lanes.map(lane => lane.motion.series);
    for (const lane of this.lanes.values()) lane.motion = null;
    const late = new Map(lanes.length ? [[0, 0]] : []), links = [];
    for (let a = 0; a < lanes.length; a++) for (let b = a + 1; b < lanes.length; b++) {
      const shared = Array.from({ length: GRID.width * GRID.height }, (_, i) => i).filter(i => motions[a][0].change[i] >= 0 && motions[b][0].change[i] >= 0);
      if (shared.length < 4) continue;
      const series = list => list.map(({ t, change }) => ({ t, value: shared.reduce((sum, i) => sum + Math.max(0, change[i]), 0) }));
      const found = estimateLag(series(motions[a]), series(motions[b]));
      if (found?.score > 0.6) links.push({ a, b, ...found });
    }
    links.sort((x, y) => y.score - x.score);
    for (let grown = true; grown;) {
      const link = links.find(({ a, b }) => late.has(a) !== late.has(b));
      grown = !!link;
      if (link) late.has(link.a) ? late.set(link.b, late.get(link.a) + link.lag) : late.set(link.a, late.get(link.b) - link.lag);
    }
    if (late.size < 2) return null;
    const slowest = Math.max(...late.values());
    return [...late].map(([index, value]) => ({ id: lanes[index].id, delay: Math.round(slowest - value) }));
  }

  dispose() { this.close(); this.stitcher.dispose(); }
}

/** Какая камера показывает это место картинки лучше всех. */
export function cameraAt(panorama, x, y) {
  const direction = fromPanorama(panorama.bounds, x, y);
  let best = { index: -1, weight: 0 };
  for (const { camera, index } of panorama.active) {
    const weight = coverage(panorama.views.get(camera.id), direction);
    if (weight > best.weight) best = { index, weight };
  }
  return best.index;
}

// ---- подключение к тренеру ----
/** Экран тренера: ведёт себя как <video>, а показывает обычную камеру или панораму. */
export class Screen {
  constructor(element, onChange = () => {}) {
    this.element = element; this.panorama = null; this.onChange = onChange;
    if (!element.requestVideoFrameCallback) this.requestVideoFrameCallback = undefined; // цикл сам выберет запасной способ
  }
  get source() { return this.panorama ?? this.element; }
  get readyState() { return this.source.readyState; }
  get videoWidth() { return this.source.videoWidth; }
  get videoHeight() { return this.source.videoHeight; }
  get currentTime() { return this.source.currentTime; }
  requestVideoFrameCallback(callback) { return this.source.requestVideoFrameCallback(callback); }
  cancelVideoFrameCallback(id) { this.source.cancelVideoFrameCallback?.(id); }
  get srcObject() { return this.element.srcObject; }
  set srcObject(stream) {
    const panorama = stream?.panorama ?? null, changed = panorama !== this.panorama;
    this.panorama = panorama;
    this.element.srcObject = panorama ? null : stream;
    if (changed) this.onChange();
  }
  set muted(value) { this.element.muted = value; }
  set playsInline(value) { this.element.playsInline = value; }
  setAttribute(...args) { this.element.setAttribute(...args); }
  async play() { if (!this.panorama) await this.element.play(); }
  pause() { this.element.pause(); }
  /** Точка распознавания → точка картинки на экране, и обратно для линии. */
  toPicture(point) { return this.panorama ? this.panorama.toPicture(point) : point; }
  holdLine(...points) { return this.panorama ? this.panorama.holdLine(...points) : points; }
  /** Картинка, в координатах которой работает распознавание. */
  picture() { return this.panorama ? this.panorama.picture() : this.element; }
}

/**
 * Распознаватель для любого источника. Обычная камера — в потоке страницы, как раньше. Панорама — в фоновом потоке
 * на видеокарте: пока модель считает, видео не останавливается.
 */
export class SourceDetector {
  constructor(screen, { page = () => new PoseDetector(), panorama = () => new WorkerPoseDetector({ attempts: model => [...modelOrder(model === 'auto' ? 'full' : model).map(id => [id, 'GPU']), ['lite', 'CPU']] }) } = {}) {
    Object.assign(this, { screen, make: { page, panorama } });
    this.made = {};
  }
  get current() { const kind = this.screen.panorama ? 'panorama' : 'page'; return this.made[kind] ??= this.make[kind](); }
  get ready() { return this.current.ready; }
  get model() { return this.current.model; }
  async init(options) { await this.current.init(options); return this; }
  detect(screen, t) { return screen.panorama ? screen.panorama.detect(this.current, t) : this.current.detect(screen.element, t); }
  dispose() { for (const detector of Object.values(this.made)) detector.dispose(); this.made = {}; }
}

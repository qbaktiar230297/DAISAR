import { loadVision, MODELS } from '../fitness/detector.js';

export function surface(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

export async function imageCanvas(file, limit = 1600) {
  if (!file?.type.startsWith('image/')) throw new Error('Выберите изображение JPG, PNG или WebP.');
  if (file.size > 24 * 1024 * 1024) throw new Error('Выберите изображение до 24 МБ.');
  let bitmap;
  try { bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
  catch { throw new Error('Браузер не смог прочитать изображение. Попробуйте JPG или PNG.'); }
  try {
    const scale = Math.min(1, limit / Math.max(bitmap.width, bitmap.height));
    const canvas = surface(Math.max(1, Math.round(bitmap.width * scale)), Math.max(1, Math.round(bitmap.height * scale)));
    canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return canvas;
  } finally { bitmap.close(); }
}

export function copyCanvas(input, output, width = input.width, height = input.height) {
  output.width = width; output.height = height;
  output.getContext('2d').drawImage(input, 0, 0, width, height);
}

export function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export function canvasBlob(canvas, type = 'image/png') {
  return new Promise((resolve, reject) => canvas.toBlob(result => {
    if (result) resolve(result);
    else reject(new Error('Браузер не смог подготовить изображение.'));
  }, type));
}

export function onLeave(root, cleanup) {
  const observer = new MutationObserver(() => {
    if (!root.isConnected) release();
  });
  function release() {
    observer.disconnect();
    window.removeEventListener('pagehide', release);
    cleanup();
  }
  observer.observe(document.body, { childList: true, subtree: true });
  window.addEventListener('pagehide', release, { once: true });
}

export function pickRectangle(canvas, callback) {
  let start = null;
  const point = e => {
    const b = canvas.getBoundingClientRect();
    return [Math.min(1, Math.max(0, (e.clientX - b.left) / b.width)), Math.min(1, Math.max(0, (e.clientY - b.top) / b.height))];
  };
  canvas.addEventListener('pointerdown', e => {
    if (!e.isPrimary || e.button !== 0) return;
    start = point(e); canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointerup', e => {
    if (!start) return;
    const end = point(e), width = Math.abs(start[0] - end[0]), height = Math.abs(start[1] - end[1]);
    if (width >= .012 && height >= .012) callback([Math.min(start[0], end[0]), Math.min(start[1], end[1]), width, height]);
    start = null;
  });
  canvas.addEventListener('pointercancel', () => { start = null; });
}

export function appendCoverage(intervals, from, to, kind) {
  const last = intervals.at(-1);
  const start = Math.max(0, from, last?.to ?? 0);
  if (!Number.isFinite(start) || !Number.isFinite(to) || to <= start) return;
  if (last?.kind === kind && last.to === start) last.to = to;
  else intervals.push({ from: start, to, kind });
}

export async function prepareVideo(video, file, { signal } = {}) {
  if (!file || (file.type && !file.type.startsWith('video/'))) throw new Error('Выберите видео MP4 или WebM.');
  signal?.throwIfAborted();
  const url = URL.createObjectURL(file);
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => done(new Error('Видео загружается слишком долго.')), 15000);
      const loaded = () => {
        if (video.src === url) done();
        else done(new DOMException('Открыто другое видео.', 'AbortError'));
      };
      const failed = () => done(new Error('Этот формат видео не читается в браузере.'));
      const abort = () => done(signal.reason);
      function done(error) {
        clearTimeout(timer);
        video.removeEventListener('loadeddata', loaded);
        video.removeEventListener('error', failed);
        signal?.removeEventListener('abort', abort);
        if (error) reject(error); else resolve();
      }
      video.addEventListener('loadeddata', loaded);
      video.addEventListener('error', failed);
      signal?.addEventListener('abort', abort, { once: true });
      video.src = url;
      video.load();
    });
    return url;
  } catch (error) {
    if (video.src === url) { video.removeAttribute('src'); video.load(); }
    URL.revokeObjectURL(url);
    throw error;
  }
}

export const MAX_ROOM_PEOPLE = 30;

export async function loadRoomDetector() {
  const { m, fileset } = await loadVision();
  try {
    const detector = await m.ObjectDetector.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: '/vendor/mediapipe/models/efficientdet_lite2.tflite', delegate: 'CPU' },
      runningMode: 'IMAGE', categoryAllowlist: ['person'], scoreThreshold: .42, maxResults: MAX_ROOM_PEOPLE,
    });
    return {
      name: 'EfficientDet-Lite2', limit: MAX_ROOM_PEOPLE, close: () => detector.close(),
      detect: canvas => detector.detect(canvas).detections.map(({ boundingBox: box }) => {
        const x = Math.max(0, box.originX / canvas.width);
        const y = Math.max(0, box.originY / canvas.height);
        const right = Math.min(1, (box.originX + box.width) / canvas.width);
        const bottom = Math.min(1, (box.originY + box.height) / canvas.height);
        return { anchor: [(x + right) / 2, bottom], bounds: [x, y, right - x, bottom - y] };
      }),
    };
  } catch {
    const detector = await imageModel('people');
    return {
      name: 'Pose Landmarker', limit: 8, close: () => detector.close(),
      detect: canvas => detector.detect(canvas).landmarks.map(lm => {
        const ankles = [lm[27], lm[28]].filter(p => p.visibility >= .45);
        const points = ankles.length ? ankles : [lm[23], lm[24]];
        const anchor = points.reduce(([x, y], p) => [x + p.x / points.length, y + p.y / points.length], [0, 0]);
        return { anchor };
      }),
    };
  }
}

export async function imageModel(kind) {
  const { m, fileset } = await loadVision();
  if (kind === 'people') return m.PoseLandmarker.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: MODELS.full, delegate: 'CPU' },
    runningMode: 'IMAGE', numPoses: 8, minPoseDetectionConfidence: .55, minPosePresenceConfidence: .55,
  });
  return m.FaceLandmarker.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: '/vendor/mediapipe/models/face_landmarker.task', delegate: 'CPU' },
    runningMode: 'IMAGE', numFaces: 8, minFaceDetectionConfidence: .45, minFacePresenceConfidence: .45,
  });
}

let qrScript;
export async function readQr(canvas) {
  qrScript ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = '/vendor/jsqr/jsQR.js';
    script.onload = resolve;
    script.onerror = () => { qrScript = null; script.remove(); reject(new Error('Модуль QR не загрузился.')); };
    document.head.appendChild(script);
  });
  await qrScript;
  const { data, width, height } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
  return window.jsQR(data, width, height)?.data || '';
}

import { loadVision } from './detector.js';
import { openOnnx } from '../vision/onnx.js';

const FP32 = 'sface-fp32-v2', INT8 = 'sface-int8-v1';
const MODELS = { [FP32]: 'sface-fp32.onnx', [INT8]: 'sface-int8.onnx' };
export const FACE_MODEL_NAMES = { [FP32]: 'SFace FP32', [INT8]: 'SFace INT8' };
const SIZE = 112;
const TARGET = [[38.2946, 51.6963], [73.5318, 51.5014], [56.0252, 71.7366], [41.5493, 92.3655], [70.7299, 92.2041]];

export const MATCH_THRESHOLD = 0.45;
export const TEMPLATE_SAMPLES = 3;

export function unitVector(values) {
  const norm = Math.hypot(...values);
  if (values.length !== 128 || !Number.isFinite(norm) || norm < 1e-8) throw new Error('Не удалось получить шаблон лица');
  return Array.from(values, x => x / norm);
}
export function similarity(a, b) { return a.reduce((score, x, i) => score + x * b[i], 0); }

// Преобразование подобия по пяти опорным точкам. Коэффициенты в порядке CanvasRenderingContext2D.setTransform.
export function alignTransform(points, target = TARGET) {
  const center = list => list.reduce(([x, y], p) => [x + p[0] / list.length, y + p[1] / list.length], [0, 0]);
  const [sx, sy] = center(points), [dx, dy] = center(target);
  let den = 0, dot = 0, cross = 0;
  for (let i = 0; i < points.length; i++) {
    const x = points[i][0] - sx, y = points[i][1] - sy;
    const u = target[i][0] - dx, v = target[i][1] - dy;
    den += x * x + y * y; dot += x * u + y * v; cross += x * v - y * u;
  }
  if (!Number.isFinite(den) || den < 1e-6) throw new Error('Расположите лицо прямо перед камерой');
  const a = dot / den, b = cross / den;
  return [a, b, -b, a, dx - a * sx + b * sy, dy - b * sx - a * sy];
}

function facePoints(landmarks, width, height) {
  const p = i => [landmarks[i].x * width, landmarks[i].y * height];
  const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const left = mid(p(33), p(133)), right = mid(p(362), p(263)), nose = p(1);
  const eyeWidth = right[0] - left[0];
  if (eyeWidth < Math.max(45, Math.min(width, height) * 0.085)) throw new Error('Подойдите ближе к камере');
  const eyeMid = mid(left, right);
  if (Math.abs(right[1] - left[1]) > eyeWidth * 0.30 || Math.abs(nose[0] - eyeMid[0]) > eyeWidth * 0.38) {
    throw new Error('Посмотрите прямо в камеру и держите голову ровно');
  }
  if ([10, 152, 234, 454].some(i => {
    const { x, y } = landmarks[i];
    return x < 0.04 || x > 0.96 || y < 0.04 || y > 0.96;
  })) throw new Error('Лицо должно целиком помещаться в кадре');
  return [left, right, nose, p(61), p(291)];
}

export async function openFaceModel(version = null) {
  if (version && !Object.hasOwn(MODELS, version)) throw new Error('Неизвестная версия шаблона.');
  const vision = await loadVision();
  const open = id => openOnnx('/vendor/face/' + MODELS[id]);
  let selected = version || FP32;
  const { session, ort } = await open(selected).catch(error => {
    if (version) throw error;
    selected = INT8;
    return open(selected);
  });
  let mesh;
  try {
    mesh = await vision.m.FaceLandmarker.createFromOptions(vision.fileset, {
      baseOptions: { modelAssetPath: '/vendor/mediapipe/models/face_landmarker.task', delegate: 'CPU' },
      runningMode: 'IMAGE', numFaces: 2, minFaceDetectionConfidence: 0.6, minFacePresenceConfidence: 0.6,
    });
  } catch (error) { await session.release(); throw error; }
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIZE;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  let inference = null;
  return {
    version: selected,
    async sample(video) {
      if (video.readyState < 2 || !video.videoWidth) throw new Error('Дождитесь изображения с камеры');
      const faces = mesh.detect(video).faceLandmarks;
      if (faces.length !== 1) throw new Error(faces.length ? 'В кадре должно быть одно лицо' : 'Лицо не найдено. Проверьте освещение');
      const points = facePoints(faces[0], video.videoWidth, video.videoHeight);
      ctx.resetTransform(); ctx.clearRect(0, 0, SIZE, SIZE);
      ctx.setTransform(...alignTransform(points));
      ctx.drawImage(video, 0, 0);
      const rgba = ctx.getImageData(0, 0, SIZE, SIZE).data;
      const count = SIZE * SIZE, rgb = new Float32Array(count * 3);
      let mean = 0;
      for (let i = 0; i < count; i++) {
        rgb[i] = rgba[4 * i]; rgb[count + i] = rgba[4 * i + 1]; rgb[2 * count + i] = rgba[4 * i + 2];
        mean += 0.2126 * rgb[i] + 0.7152 * rgb[count + i] + 0.0722 * rgb[2 * count + i];
      }
      ctx.resetTransform(); ctx.clearRect(0, 0, SIZE, SIZE);
      rgba.fill(0);
      if (mean / count < 42 || mean / count > 224) { rgb.fill(0); throw new Error('Нужен ровный свет спереди'); }
      const input = new ort.Tensor('float32', rgb, [1, 3, SIZE, SIZE]);
      try {
        inference = session.run({ [session.inputNames[0]]: input });
        const output = (await inference)[session.outputNames[0]];
        try { return unitVector(output.data); } finally { output.dispose(); }
      } finally { input.dispose(); rgb.fill(0); inference = null; }
    },
    async close() {
      mesh.close();
      await inference?.catch(() => {});
      await session.release();
    },
  };
}

async function storage(mode, operation, signal) {
  signal?.throwIfAborted();
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open('arlan-local-face', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('templates');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      signal?.throwIfAborted();
      const tx = db.transaction('templates', mode);
      const cancel = () => { try { tx.abort(); } catch { /* The transaction has already finished. */ } };
      const request = operation(tx.objectStore('templates'));
      signal?.addEventListener('abort', cancel, { once: true });
      tx.oncomplete = () => {
        signal?.removeEventListener('abort', cancel);
        resolve(request.result);
      };
      tx.onabort = () => {
        signal?.removeEventListener('abort', cancel);
        reject(signal?.reason || tx.error || new Error('Локальное хранилище недоступно'));
      };
    });
  } finally { db.close(); }
}

export const faceKey = user => `${user.id}:${user.created_at}`;

export function templateStatus(record) {
  if (record == null) return 'absent';
  if (!Object.hasOwn(MODELS, record.version)) return 'incompatible';
  const { samples } = record;
  if (!Array.isArray(samples) || samples.length !== TEMPLATE_SAMPLES || !samples.every(vector =>
    Array.isArray(vector) && vector.length === 128 && vector.every(Number.isFinite)
    && Math.abs(Math.hypot(...vector) - 1) <= .05)) return 'invalid';
  return 'available';
}

export function compareFaceSamples(template, first, sample) {
  const scores = template.samples.map(reference => similarity(reference, sample));
  if (scores.filter(score => score >= MATCH_THRESHOLD).length < 2) return 'no_match';
  return first && similarity(first, sample) >= MATCH_THRESHOLD ? 'match' : 'retry';
}

export async function storedFace(userKey) {
  const record = await storage('readonly', store => store.get(userKey));
  const status = templateStatus(record);
  if (status === 'absent') return null;
  const { version, createdAt } = record;
  return status === 'available' ? { ...record, status } : { version, createdAt, status };
}

export function saveFace(userKey, samples, version, signal) {
  const record = { version, samples, createdAt: new Date().toISOString() };
  if (templateStatus(record) !== 'available') throw new Error('Шаблон не прошёл проверку.');
  return storage('readwrite', store => store.put(record, userKey), signal).then(() => ({ ...record, status: 'available' }));
}
export const deleteFace = userKey => storage('readwrite', store => store.delete(userKey));

// PaddleOCR и резервный Tesseract распознают русский, казахский и английский прямо в браузере.
// Изображение отправляется на сервер только при явном сохранении документа.
import { modelClient } from '../vision/model-client.js';

const BASE = '/vendor/tesseract';
const paddle = modelClient('text', 45000);
let scriptP = null;
const tesseract = { languages: ['rus', 'kaz', 'eng'], queue: Promise.resolve() };
const kazakh = { languages: ['kaz'], queue: Promise.resolve() };
const KAZAKH_HINT = /[ӘҒҚҢӨҰҮҺІәғқңөұүһі]|РЕСПУБЛИКАСЫ|МЕКЕНЖАЙ|БЕРІЛГЕН|КАЗАКСТАН/i;
const KAZAKH_MARKS = /[ӘҒҚҢӨҰҮҺІәғқңөұүһі]/g;
const KAZAKH_BASE = { ә: 'а', ғ: 'г', қ: 'к', ң: 'н', ө: 'о', ұ: 'у', ү: 'у', һ: 'х', і: 'и' };

const loadScript = () => (scriptP ||= window.Tesseract ? Promise.resolve() : new Promise((resolve, reject) => {
  const s = document.createElement('script'); s.src = `${BASE}/tesseract.min.js`; s.onload = resolve;
  s.onerror = () => { scriptP = null; reject(new Error('Не удалось загрузить модуль распознавания текста. Обновите страницу (Ctrl+F5).')); };
  document.head.appendChild(s);
}));

async function createTesseract(engine) {
  await loadScript();
  // В Tesseract.js 5 ошибки загрузки языковых файлов идут в errorHandler.
  const create = options => new Promise((resolve, reject) => {
    window.Tesseract.createWorker(engine.languages, 1, {
      workerPath: `${BASE}/worker.min.js`, corePath: `${BASE}/`, gzip: true, workerBlobURL: false,
      ...options, logger: message => engine.log?.(message),
      errorHandler: message => reject(new Error(message)),
    }).then(resolve, reject);
  });
  try {
    return await create({ langPath: `${BASE}/lang-best`, cachePath: 'arlan-tessdata-best-4.1.0' });
  } catch {
    try { return await create({ langPath: `${BASE}/lang` }); }
    catch { throw new Error('Модуль распознавания текста не загрузился. Попробуйте ещё раз.'); }
  }
}

function withTesseract(engine, log, work) {
  const current = engine.queue.then(async () => {
    clearTimeout(engine.idleTimer);
    engine.log = log;
    try {
      engine.worker ??= await createTesseract(engine);
      return await work(engine.worker);
    } finally {
      engine.log = null;
      engine.idleTimer = setTimeout(() => {
        engine.worker?.terminate().catch(() => {});
        engine.worker = null;
      }, 90000);
    }
  });
  engine.queue = current.catch(() => {});
  return current;
}

/** Подготовка снимка: размер, оттенки серого, растяжение контраста. Возвращает canvas. */
export async function prepareForOcr(file, maxSide = 2000) {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const k = Math.min(1.6, maxSide / Math.max(bmp.width, bmp.height)); // мелкие снимки слегка увеличиваем, крупные уменьшаем
  const c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(bmp, 0, 0, c.width, c.height); bmp.close?.();
  const img = g.getImageData(0, 0, c.width, c.height), d = img.data;
  const hist = new Uint32Array(256);
  for (let i = 0; i < d.length; i += 4) { const y = (d[i] * 299 + d[i + 1] * 587 + d[i + 2] * 114) / 1000 | 0; d[i] = d[i + 1] = d[i + 2] = y; hist[y]++; }
  const total = d.length / 4; let lo = 0, hi = 255, acc = 0;
  for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= total * 0.02) { lo = v; break; } }
  acc = 0; for (let v = 255; v >= 0; v--) { acc += hist[v]; if (acc >= total * 0.02) { hi = v; break; } }
  const span = Math.max(hi - lo, 40);
  for (let i = 0; i < d.length; i += 4) { const v = Math.max(0, Math.min(255, ((d[i] - lo) * 255) / span)); d[i] = d[i + 1] = d[i + 2] = v; }
  g.putImageData(img, 0, 0);
  return c;
}

/** Распознаёт файл-изображение. onProgress({ stage, pct }). Возвращает { text, confidence }. */
export async function recognizeFile(file, onProgress) {
  onProgress?.({ stage: 'prepare', pct: 0 });
  const canvas = await prepareForOcr(file);
  return recognizeCanvas(canvas, onProgress);
}

export async function recognizeCanvas(canvas, onProgress, { preciseBoxes = false } = {}) {
  let result;
  if (!preciseBoxes) {
    const compact = /Android|iPhone|iPad|Mobile/.test(navigator.userAgent) || navigator.connection?.saveData || (navigator.deviceMemory > 0 && navigator.deviceMemory <= 3);
    try {
      onProgress?.({ stage: 'load', pct: 0 });
      result = await paddle.run(canvas, { compact });
      if (result.text.trim() && result.confidence >= 72) {
        onProgress?.({ stage: 'recognize', pct: 65 });
        await refineKazakh(canvas, result).catch(() => {});
        onProgress?.({ stage: 'recognize', pct: 100 });
        return result;
      }
    } catch { /* OCR Tesseract доступен, если ONNX или воркер не запустился. */ }
  }
  try {
    const fallback = await recognizeTesseract(canvas, onProgress);
    return !fallback.text.trim() && result?.text.trim() ? result : fallback;
  } catch (error) {
    if (result?.text.trim()) return result;
    throw error;
  }
}

function withoutKazakhMarks(text) {
  return text.toLowerCase().replace(/[әғқңөұүһі]/g, char => KAZAKH_BASE[char]).replace(/\s+/g, ' ').trim();
}

async function refineKazakh(canvas, result) {
  const candidates = result.lines.filter(line => KAZAKH_HINT.test(line.text) && line.text.length > 3);
  if (!candidates.length) return;
  const crop = document.createElement('canvas');
  const corrections = new Map();
  await withTesseract(kazakh, null, async worker => {
    await worker.setParameters({ tessedit_pageseg_mode: '7' });
    for (const line of candidates) {
      const { x0, y0, x1, y1 } = line.bbox, w = x1 - x0, h = y1 - y0;
      crop.width = w + 24; crop.height = h + 24;
      const ctx = crop.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, crop.width, crop.height);
      ctx.drawImage(canvas, x0, y0, w, h, 12, 12, w, h);
      const { data } = await worker.recognize(crop, {}, { text: true });
      const refined = data.text.trim();
      const before = (line.text.match(KAZAKH_MARKS) || []).length;
      const after = (refined.match(KAZAKH_MARKS) || []).length;
      // Сохраняем исходную строку, если отдельная модель меняет слова или цифры.
      if (after > before && data.confidence >= 70 && withoutKazakhMarks(refined) === withoutKazakhMarks(line.text)) {
        corrections.set(line, refined);
      }
    }
  });
  if (!corrections.size) return;
  for (const [line, text] of corrections) line.text = text;
  result.text = result.lines.map(line => line.text).join('\n');
  result.engine += ' · Tesseract Kazakh';
}

function recognizeTesseract(canvas, onProgress) {
  const logger = m => {
    if (m.status === 'recognizing text') onProgress?.({ stage: 'recognize', pct: Math.round((m.progress || 0) * 100) });
    else if (/loading|initializ/.test(m.status || '')) onProgress?.({ stage: 'load', pct: Math.round((m.progress || 0) * 100) });
  };
  return withTesseract(tesseract, logger, async worker => {
    const { data } = await worker.recognize(canvas, {}, { text: true, blocks: true });
    const lines = (data.blocks || []).flatMap(b => (b.paragraphs || []).flatMap(p => p.lines || []));
    return { text: data.text || '', confidence: Math.round(data.confidence || 0), lines, engine: 'Tesseract' };
  });
}

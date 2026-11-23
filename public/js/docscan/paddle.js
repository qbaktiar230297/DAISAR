import { openOnnx, runImage, tensorPixels } from '../vision/onnx.js';

const BASE = '/vendor/vision-models/';
const MEAN = [123.675, 116.28, 103.53];
const STD = [58.395, 57.12, 57.375];
const sessions = new Map();
let dictionary;

function open(name) {
  if (!sessions.has(name)) sessions.set(name, openOnnx(BASE + name + '.onnx').catch(error => {
    sessions.delete(name);
    throw error;
  }));
  return sessions.get(name);
}

function characters() {
  return dictionary ??= fetch(BASE + 'pp-ocrv5-cyrillic-dict.json').then(response => {
    if (!response.ok) throw new Error('Не загрузился словарь OCR.');
    return response.json();
  }).then(chars => ['', ...chars, ' ']).catch(error => { dictionary = null; throw error; });
}

// Карта вероятностей DB: объединяем соседние пиксели текста, затем расширяем
// рамки для штрихов, соседних с основным контуром строки.
export function textBoxes(map, width, height) {
  const visited = new Uint8Array(map.length), stack = new Int32Array(map.length), boxes = [];
  for (let i = 0; i < map.length; i++) {
    if (visited[i] || map[i] < .30) continue;
    let count = 0, confidence = 0, left = width, right = 0, top = height, bottom = 0, size = 0;
    stack[size++] = i;
    visited[i] = 1;
    while (size) {
      const p = stack[--size], x = p % width, y = Math.floor(p / width);
      count++;
      confidence += map[p];
      left = Math.min(left, x); right = Math.max(right, x);
      top = Math.min(top, y); bottom = Math.max(bottom, y);
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const x2 = x + dx, y2 = y + dy, q = y2 * width + x2;
        if (x2 < 0 || y2 < 0 || x2 >= width || y2 >= height || visited[q] || map[q] < .30) continue;
        visited[q] = 1;
        stack[size++] = q;
      }
    }
    const w = right - left + 1, h = bottom - top + 1;
    if (count < 8 || w < 4 || h < 4 || confidence / count < .53 || h > 3 * w) continue;
    const pad = .65 * w * h / (w + h);
    const verticalPad = pad + .25 * h; // Запас для диакритики и нижних элементов букв.
    boxes.push({
      x0: Math.max(0, left - pad), x1: Math.min(width, right + 1 + pad),
      y0: Math.max(0, top - verticalPad), y1: Math.min(height, bottom + 1 + verticalPad),
    });
  }
  return boxes;
}

function linesFromBoxes(boxes) {
  const rows = [];
  for (const box of boxes.sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0)) {
    const height = box.y1 - box.y0, center = (box.y0 + box.y1) / 2;
    const row = rows.find(({ y, h }) => Math.abs(center - y) < .45 * Math.min(h, height));
    if (row) row.boxes.push(box);
    else rows.push({ y: center, h: height, boxes: [box] });
  }
  return rows.sort((a, b) => a.y - b.y).flatMap(({ boxes: row }) => {
    const result = [];
    for (const box of row.sort((a, b) => a.x0 - b.x0)) {
      const last = result.at(-1);
      if (last && box.x0 - last.x1 < .8 * Math.min(last.y1 - last.y0, box.y1 - box.y0)) {
        last.x1 = Math.max(last.x1, box.x1);
        last.y0 = Math.min(last.y0, box.y0); last.y1 = Math.max(last.y1, box.y1);
      } else result.push({ ...box });
    }
    return result;
  });
}

export function decodeText(values, steps, classes, chars) {
  if (chars.length !== classes) throw new Error('Модель OCR и словарь несовместимы.');
  let text = '', previous = -1, score = 0, length = 0;
  for (let t = 0; t < steps; t++) {
    let best = 0, probability = values[t * classes];
    for (let k = 1; k < classes; k++) {
      const p = values[t * classes + k];
      if (p > probability) { probability = p; best = k; }
    }
    if (best && best !== previous) { text += chars[best]; score += probability; length++; }
    previous = best;
  }
  return { text: text.trim(), confidence: length ? score / length : 0 };
}

async function detect(model, image, maxSide) {
  const scale = Math.min(1.6, maxSide / Math.max(image.width, image.height));
  const width = Math.max(32, Math.round(image.width * scale / 32) * 32);
  const height = Math.max(32, Math.round(image.height * scale / 32) * 32);
  const canvas = new OffscreenCanvas(width, height);
  canvas.getContext('2d').drawImage(image, 0, 0, width, height);
  const pixels = tensorPixels(canvas, MEAN, STD, { bgr: true });
  return runImage(model, pixels, [1, 3, height, width], (outputs, [name]) => {
    const { data, dims: [, , h, w] } = outputs[name];
    return linesFromBoxes(textBoxes(data, w, h)).map(({ x0, x1, y0, y1 }) => ({
      x0: Math.floor(x0 * image.width / w), x1: Math.ceil(x1 * image.width / w),
      y0: Math.floor(y0 * image.height / h), y1: Math.ceil(y1 * image.height / h),
    }));
  });
}

async function recognize(model, chars, image, bbox) {
  const cropW = bbox.x1 - bbox.x0, cropH = bbox.y1 - bbox.y0;
  const contentWidth = Math.max(8, Math.min(1600, Math.ceil(48 * cropW / cropH)));
  const width = Math.max(320, Math.ceil(contentWidth / 8) * 8);
  const canvas = new OffscreenCanvas(contentWidth, 48), g = canvas.getContext('2d');
  g.drawImage(image, bbox.x0, bbox.y0, cropW, cropH, 0, 0, contentWidth, 48);
  const input = tensorPixels(canvas, [127.5, 127.5, 127.5], [127.5, 127.5, 127.5], { bgr: true });
  const data = new Float32Array(3 * 48 * width);
  for (let row = 0; row < 3 * 48; row++) data.set(input.subarray(row * contentWidth, (row + 1) * contentWidth), row * width);
  return runImage(model, data, [1, 3, 48, width], (outputs, [name]) => {
    const { data: pred, dims: [, steps, classes] } = outputs[name];
    return decodeText(pred, steps, classes, chars);
  });
}

export async function analyze(image, { compact = false } = {}) {
  const [chars, reader] = await Promise.all([characters(), open('pp-ocrv5-cyrillic-rec')]);
  const size = compact ? 'small' : 'medium';
  const [variant, detector] = await open('pp-ocrv6-' + size + '-det').then(model => [size, model]).catch(async error => {
    if (compact) throw error;
    return ['small', await open('pp-ocrv6-small-det')];
  });
  const boxes = await detect(detector, image, variant === 'medium' ? 1152 : 864);
  if (boxes.length > 180) throw new Error('Слишком много строк для раздельного распознавания.');
  const lines = [];
  for (const bbox of boxes) {
    const result = await recognize(reader, chars, image, bbox);
    if (result.text) lines.push({ ...result, bbox });
  }
  return {
    text: lines.map(line => line.text).join('\n'),
    confidence: lines.length ? Math.round(100 * lines.reduce((sum, line) => sum + line.confidence, 0) / lines.length) : 0,
    lines,
    engine: 'PP-OCRv6 ' + variant + ' + PP-OCRv5 Cyrillic',
  };
}

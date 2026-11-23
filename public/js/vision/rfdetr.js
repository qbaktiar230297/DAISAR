import { openOnnx, runImage, tensorPixels } from './onnx.js';

const MODEL = '/vendor/vision-models/rf-detr-large-2026.onnx';
const SIDE = 704;
const PERSON = 1; // Выход экспортированной головы COCO содержит фон в позиции 0.
const MEAN = [123.675, 116.28, 103.53];
const STD = [58.395, 57.12, 57.375];
let ready;

function intersection([x, y, w, h], [a, b, u, v]) {
  const area = Math.max(0, Math.min(x + w, a + u) - Math.max(x, a)) *
    Math.max(0, Math.min(y + h, b + v) - Math.max(y, b));
  return area / (w * h + u * v - area);
}

export function decodePeople(boxes, scores, classes, threshold = .45) {
  const candidates = [];
  for (let i = 0; i < boxes.length / 4; i++) {
    const score = 1 / (1 + Math.exp(-scores[i * classes + PERSON]));
    if (!(score >= threshold)) continue;
    const [cx, cy, w, h] = boxes.subarray(i * 4, i * 4 + 4);
    const x0 = Math.max(0, cx - w / 2), x1 = Math.min(1, cx + w / 2);
    const y0 = Math.max(0, cy - h / 2), y1 = Math.min(1, cy + h / 2);
    if (!(x1 > x0 && y1 > y0)) continue;
    candidates.push({ score, bounds: [x0, y0, x1 - x0, y1 - y0], anchor: [(x0 + x1) / 2, y1] });
  }
  const people = [];
  for (const candidate of candidates.sort((a, b) => b.score - a.score)) {
    if (!people.some(person => intersection(person.bounds, candidate.bounds) > .82)) people.push(candidate);
  }
  return people;
}

export async function analyze(image, { threshold = .45 } = {}) {
  const model = await (ready ??= openOnnx(MODEL).catch(error => { ready = null; throw error; }));
  const canvas = new OffscreenCanvas(SIDE, SIDE);
  canvas.getContext('2d').drawImage(image, 0, 0, SIDE, SIDE);
  const data = tensorPixels(canvas, MEAN, STD);
  return runImage(model, data, [1, 3, SIDE, SIDE], ({ pred_boxes, pred_logits }) =>
    decodePeople(pred_boxes.data, pred_logits.data, pred_logits.dims[2], threshold));
}

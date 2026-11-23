import { openOnnx, runImage, tensorPixels } from './onnx.js';

const MODEL = '/vendor/vision-models/rtmw-x.onnx';
const WIDTH = 288, HEIGHT = 384;
const MEAN = [123.675, 116.28, 103.53], STD = [58.395, 57.12, 57.375];
let ready;

function peak(data, offset, length) {
  let index = 0, value = data[offset];
  for (let i = 1; i < length; i++) {
    if (data[offset + i] > value) { value = data[offset + i]; index = i; }
  }
  return [index / 2, value]; // SimCC кодирует два отсчёта на пиксель входа.
}

export async function analyze(image, { region = [0, 0, 1, 1] } = {}) {
  const model = await (ready ??= openOnnx(MODEL).catch(error => { ready = null; throw error; }));
  const [x, y, w, h] = region;
  const centerX = (x + w / 2) * image.width, centerY = (y + h / 2) * image.height;
  const cropWidth = 1.25 * Math.max(w * image.width, h * image.height * WIDTH / HEIGHT);
  const cropHeight = cropWidth * HEIGHT / WIDTH;
  const left = centerX - cropWidth / 2, top = centerY - cropHeight / 2;
  const canvas = new OffscreenCanvas(WIDTH, HEIGHT), ctx = canvas.getContext('2d');
  ctx.fillStyle = 'black';
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  ctx.drawImage(image, -left * WIDTH / cropWidth, -top * HEIGHT / cropHeight, image.width * WIDTH / cropWidth, image.height * HEIGHT / cropHeight);
  const data = tensorPixels(canvas, MEAN, STD);
  return runImage(model, data, [1, 3, HEIGHT, WIDTH], ({ simcc_x, simcc_y }) => {
    const [, count, columns] = simcc_x.dims, rows = simcc_y.dims[2];
    return Array.from({ length: count }, (_, i) => {
      const [px, sx] = peak(simcc_x.data, i * columns, columns);
      const [py, sy] = peak(simcc_y.data, i * rows, rows);
      return { x: (left + px * cropWidth / WIDTH) / image.width, y: (top + py * cropHeight / HEIGHT) / image.height, score: Math.min(sx, sy) };
    });
  });
}

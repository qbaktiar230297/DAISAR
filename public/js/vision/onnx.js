const RUNTIME = '/vendor/face/';
let runtime;

export function loadOrt() {
  return runtime ??= import(RUNTIME + 'ort.wasm.min.mjs').then(ort => {
    ort.env.logLevel = 'error';
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.wasmPaths = RUNTIME;
    return ort;
  }).catch(error => { runtime = null; throw error; });
}

export async function openOnnx(path) {
  const ort = await loadOrt();
  const session = await ort.InferenceSession.create(path, { executionProviders: ['wasm'], logSeverityLevel: 3 });
  return { session, ort };
}

export function tensorPixels(canvas, mean, std, { bgr = false } = {}) {
  const { width, height } = canvas;
  const { data } = canvas.getContext('2d').getImageData(0, 0, width, height);
  const size = width * height;
  const pixels = new Float32Array(size * 3);
  for (let i = 0; i < size; i++) {
    const p = 4 * i;
    pixels[i] = (data[p + (bgr ? 2 : 0)] - mean[0]) / std[0];
    pixels[size + i] = (data[p + 1] - mean[1]) / std[1];
    pixels[size * 2 + i] = (data[p + (bgr ? 0 : 2)] - mean[2]) / std[2];
  }
  return pixels;
}

export async function runImage(model, data, dims, decode) {
  const { ort, session } = model;
  const input = new ort.Tensor('float32', data, dims);
  let outputs;
  try {
    outputs = await session.run({ [session.inputNames[0]]: input });
    return decode(outputs, session.outputNames);
  } finally {
    input.dispose();
    if (outputs) for (const tensor of Object.values(outputs)) tensor.dispose();
  }
}

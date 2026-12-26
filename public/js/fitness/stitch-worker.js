// Настройка панорамы в фоновом потоке: поиск общих деталей соседних кадров и калибровка объектива по доске.
// OpenCV нужен только здесь, загружается по кнопке и показ видео не задерживает.
const EDGE = 1280;                       // деталей на таком кадре хватает, а поиск занимает доли секунды
const RATIO = 0.8;                       // совпадение берём, если оно заметно лучше второго похожего
const BOARD = { columns: 6, rows: 4, marker: 0.75 }; // та же доска, что в camera-bridge/calibrate.py
const MIN_CORNERS = 6;

let opencv = null;
const load = () => (opencv ??= new Promise((resolve, reject) => {
  self.Module = {
    locateFile: file => `/vendor/opencv/${file}`,
    // у модуля свой метод then: с ним Promise ждал бы сам себя бесконечно
    onRuntimeInitialized: () => { delete self.cv.then; resolve(self.cv); },
    onAbort: () => reject(new Error('OpenCV не запустился')),
  };
  importScripts('/vendor/opencv/opencv.js');
}));

/** Освобождает память OpenCV: сборщик мусора браузера её не видит. */
function scope(run) {
  const kept = [];
  try { return run(item => { kept.push(item); return item; }); } finally { for (const item of kept.reverse()) item.delete(); }
}

function grayOf(cv, image) {
  const scale = Math.min(1, EDGE / Math.max(image.width, image.height));
  const canvas = new OffscreenCanvas(Math.round(image.width * scale), Math.round(image.height * scale));
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();
  const colour = cv.matFromImageData(context.getImageData(0, 0, canvas.width, canvas.height)), gray = new cv.Mat();
  cv.cvtColor(colour, gray, cv.COLOR_RGBA2GRAY);
  colour.delete();
  return gray;
}

function features(cv, gray) {
  return scope(keep => {
    const akaze = keep(new cv.AKAZE()), points = keep(new cv.KeyPointVector()), none = keep(new cv.Mat()), descriptors = new cv.Mat();
    akaze.setThreshold(0.0005);
    akaze.detectAndCompute(gray, none, points, descriptors);
    const places = Array.from({ length: points.size() }, (_, i) => { const { pt } = points.get(i); return [(pt.x + 0.5) / gray.cols, (pt.y + 0.5) / gray.rows]; });
    return { places, descriptors };
  });
}

/** Пары точек, которые выглядят одинаково в двух кадрах. Часть из них ошибочна: их отсеет alignCameras. */
function matches(cv, a, b) {
  if (a.places.length < 2 || b.places.length < 2) return [];
  return scope(keep => {
    const matcher = keep(new cv.BFMatcher(cv.NORM_HAMMING, false)), found = keep(new cv.DMatchVectorVector());
    matcher.knnMatch(a.descriptors, b.descriptors, found, 2);
    const best = new Map(); // одна точка второго кадра — одна пара
    for (let i = 0; i < found.size(); i++) {
      const row = keep(found.get(i));
      if (row.size() < 2) continue;
      const [first, second] = [row.get(0), row.get(1)];
      if (first.distance >= RATIO * second.distance || best.get(first.trainIdx)?.distance <= first.distance) continue;
      best.set(first.trainIdx, first);
    }
    return [...best.values()].map(({ queryIdx, trainIdx }) => [...a.places[queryIdx], ...b.places[trainIdx]]);
  });
}

/** images и cameras идут в одном порядке. */
async function align({ images, cameras }) {
  const [cv, { alignCameras }] = await Promise.all([load(), import('/js/fitness/stitch.js')]);
  const found = images.map(image => { const gray = grayOf(cv, image); try { return features(cv, gray); } finally { gray.delete(); } });
  const links = [];
  for (let a = 0; a < found.length; a++) for (let b = a + 1; b < found.length; b++) links.push({ a, b, points: matches(cv, found[a], found[b]) });
  for (const item of found) item.descriptors.delete();
  return alignCameras(cameras, links);
}

const shots = []; // { size, ids, corners } — снимки доски одной камеры
function boardOf(cv, keep) {
  const dictionary = keep(cv.getPredefinedDictionary(cv.DICT_4X4_50)), ids = keep(new cv.Mat());
  return keep(new cv.aruco_CharucoBoard(new cv.Size(BOARD.columns, BOARD.rows), 1, BOARD.marker, dictionary, ids));
}

/** Ищет доску в кадре. Похожий на прежние снимок не нужен: доска должна побывать в разных местах кадра. */
async function board({ image, restart }) {
  const cv = await load();
  if (restart) shots.length = 0;
  const gray = grayOf(cv, image);
  try {
    return scope(keep => {
      const corners = keep(new cv.Mat()), ids = keep(new cv.Mat()), markers = keep(new cv.MatVector()), markerIds = keep(new cv.Mat());
      const detector = keep(new cv.aruco_CharucoDetector(boardOf(cv, keep), keep(new cv.aruco_CharucoParameters()), keep(new cv.aruco_DetectorParameters()), keep(new cv.aruco_RefineParameters(10, 3, true))));
      detector.detectBoard(gray, corners, ids, markers, markerIds);
      if (ids.rows < MIN_CORNERS) return { seen: false, count: shots.length };
      const flat = Array.from(corners.data32F), xs = flat.filter((_, i) => i % 2 === 0).map(x => x / gray.cols), ys = flat.filter((_, i) => i % 2).map(y => y / gray.rows);
      const mean = list => list.reduce((sum, value) => sum + value, 0) / list.length, span = list => Math.max(...list) - Math.min(...list);
      const place = [mean(xs), mean(ys), span(xs), span(ys)];
      const fresh = shots.every(shot => Math.hypot(...shot.place.map((value, i) => value - place[i])) > 0.08);
      if (fresh) shots.push({ place, ids: Array.from(ids.data32S), corners: flat, size: [gray.cols, gray.rows] });
      return { seen: true, fresh, count: shots.length };
    });
  } finally { gray.delete(); }
}

/** Объектив по снимкам доски: угол обзора, искажение и центр. */
async function lens() {
  const [cv, { fieldOfView }] = await Promise.all([load(), import('/js/fitness/stitch.js')]);
  return scope(keep => {
    const [width, height] = shots[0].size, world = keep(new cv.MatVector()), image = keep(new cv.MatVector());
    for (const { ids, corners } of shots) {
      const grid = ids.flatMap(id => [id % (BOARD.columns - 1) + 1, Math.floor(id / (BOARD.columns - 1)) + 1, 0]);
      world.push_back(keep(cv.matFromArray(ids.length, 1, cv.CV_32FC3, grid)));
      image.push_back(keep(cv.matFromArray(ids.length, 1, cv.CV_32FC2, corners)));
    }
    const K = keep(cv.matFromArray(3, 3, cv.CV_64F, [width, 0, width / 2, 0, width, height / 2, 0, 0, 1])), dist = keep(new cv.Mat());
    const spare = Array.from({ length: 3 }, () => keep(new cv.Mat())), turns = keep(new cv.MatVector()), moves = keep(new cv.MatVector());
    const flags = cv.CALIB_USE_INTRINSIC_GUESS | cv.CALIB_FIX_ASPECT_RATIO | cv.CALIB_ZERO_TANGENT_DIST | cv.CALIB_FIX_K3;
    const error = cv.calibrateCameraExtended(world, image, new cv.Size(width, height), K, dist, turns, moves, ...spare, flags);
    const [fx, , cx, , , cy] = K.data64F, [k1, k2] = dist.data64F;
    return { fov: fieldOfView(fx / width, k1, k2), k1, k2, cx: cx / width, cy: cy / height, error: error * 1000 / width };
  });
}

const tasks = { align, board, lens };
self.onmessage = async ({ data }) => {
  const { id, type, ...input } = data;
  try { self.postMessage({ id, result: await tasks[type](input) }); }
  catch (error) {
    const text = typeof error === 'number' ? self.cv?.exceptionFromPtr?.(error)?.msg : error?.message;
    self.postMessage({ id, error: String(text || error) });
  }
};

// Распознавание позы в фоновом потоке для дополнительных камер и панорамы, чтобы не тормозить видео и интерфейс.
// Классический (не module) worker: сборке MediaPipe нужен importScripts, а сам модуль подключается через import().
let landmarker = null, last = 0;

self.onmessage = async ({ data }) => {
  const { id, type } = data;
  try {
    if (type === 'init') {
      const vision = await import(`${data.base}/vision_bundle.mjs`);
      const fileset = await vision.FilesetResolver.forVisionTasks(`${data.base}/wasm`);
      landmarker = await vision.PoseLandmarker.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: data.model, delegate: data.delegate }, runningMode: 'VIDEO', numPoses: 2,
        minPoseDetectionConfidence: 0.5, minPosePresenceConfidence: 0.5, minTrackingConfidence: 0.5,
      });
      // Первый кадр видеокарта готовит секунды. Делаем это на пустой картинке, пока на экране «Загрузка модели»:
      // иначе тренер решил бы, что камера замолчала.
      const blank = await createImageBitmap(new ImageData(256, 144));
      landmarker.detectForVideo(blank, last = 1);
      blank.close();
      self.postMessage({ id });
      return;
    }
    last = Math.max(Math.round(data.t), last + 1); // MediaPipe требует строго возрастающие метки времени
    try {
      const { landmarks, worldLandmarks } = landmarker.detectForVideo(data.image, last);
      self.postMessage({ id, result: { landmarks, worldLandmarks } });
    } finally { data.image.close(); }
  } catch (error) { self.postMessage({ id, error: String(error?.message || error) }); }
};

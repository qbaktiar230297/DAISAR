import { CameraManager } from '../fitness/camera.js';
import { loadVision } from '../fitness/detector.js';
import { icon } from '../ui.js';
import { onLeave } from './media.js';

const MODEL = '/vendor/mediapipe/models/face_landmarker.task';
const FRAME_INTERVAL = 85;
const QUALITY_INTERVAL = 400;

export function mountFaceScanner(root, { alive }) {
  root.innerHTML = `<section class="card vision-panel">
    <p class="muted">Расположите лицо перед камерой. Сетка обрабатывается в браузере, кадры не сохраняются.</p>
    <div class="vision-video vision-face-preview" data-live="false">
      <video muted playsinline aria-label="Изображение с фронтальной камеры"></video>
      <canvas aria-hidden="true"></canvas>
      <div class="vision-face-idle">${icon('scan-face', 40)}<span>Камера выключена</span></div>
    </div>
    <div class="vision-metrics" hidden>
      <div><strong id="face-angle">—</strong><span>Поворот головы</span></div>
      <div><strong id="face-light">—</strong><span>Освещение лица</span></div>
    </div>
    <button type="button" class="btn primary">Включить камеру</button>
    <p class="vision-status" role="status"></p>
  </section>`;

  const preview = root.querySelector('.vision-face-preview');
  const video = preview.querySelector('video');
  const canvas = preview.querySelector('canvas');
  const context = canvas.getContext('2d');
  const metrics = root.querySelector('.vision-metrics');
  const angle = metrics.querySelector('#face-angle');
  const light = metrics.querySelector('#face-light');
  const sample = document.createElement('canvas');
  sample.width = sample.height = 24;
  const sampleContext = sample.getContext('2d', { willReadFrequently: true });
  const button = root.querySelector('button');
  const status = root.querySelector('[role=status]');
  const camera = new CameraManager();
  let session = null;
  let pending = false;

  function report(message, error = false) {
    if (status.textContent !== message) status.textContent = message;
    status.classList.toggle('vision-error', error);
  }

  function stop(message = '', error = false) {
    const current = session;
    session = null;
    camera.stop();
    if (current) {
      cancelAnimationFrame(current.frame);
      current.model?.close();
    }
    preview.dataset.live = 'false';
    canvas.width = canvas.height = 0;
    sampleContext?.clearRect(0, 0, 24, 24);
    metrics.hidden = true;
    angle.textContent = light.textContent = '—';
    button.textContent = 'Включить камеру';
    button.disabled = pending;
    report(message, error);
  }

  async function start() {
    const current = { frame: 0, model: null };
    session = current;
    pending = true;
    button.textContent = 'Отменить';
    report('Запускаю камеру…');
    try {
      if (!context) throw new Error('Браузер не поддерживает рисование сетки.');
      await camera.start(video, { width: 960, height: 720 });
      if (session !== current || !alive()) return;
      preview.dataset.live = 'true';
      report('Загружаю модель лица…');
      const { m, fileset } = await loadVision();
      if (session !== current || !alive()) return;
      const model = await m.FaceLandmarker.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: MODEL, delegate: 'CPU' },
        runningMode: 'VIDEO',
        numFaces: 2,
        outputFacialTransformationMatrixes: true,
      });
      if (session !== current || !alive()) { model.close(); return; }
      current.model = model;
      metrics.hidden = false;
      button.textContent = 'Остановить камеру';
      report('Расположите лицо в кадре.');
      const edges = m.FaceLandmarker.FACE_LANDMARKS_TESSELATION;
      let lastFrame = -Infinity;
      let lastVideoTime = -1;
      let lastQuality = -Infinity;

      function frame(now) {
        if (session !== current) return;
        if (!alive()) { stop(); return; }
        if (video.videoWidth && video.currentTime !== lastVideoTime && now - lastFrame >= FRAME_INTERVAL) {
          lastVideoTime = video.currentTime;
          lastFrame = now;
          try {
            const result = model.detectForVideo(video, now);
            const faces = result.faceLandmarks;
            const points = faces.length === 1 ? faces[0] : null;
            drawMesh(context, video, points, edges);
            const matrix = result.facialTransformationMatrixes?.[0]?.data;
            const degrees = matrix?.length === 16 ? Math.atan2(Math.abs(matrix[2]), Math.hypot(matrix[0], matrix[1])) * 180 / Math.PI : NaN;
            angle.textContent = Number.isFinite(degrees) ? `≈ ${Math.round(degrees)}°` : '—';
            if (!points?.length) {
              light.textContent = '—';
              report(assessFaceFrame(video, faces, degrees).framing);
              lastQuality = -Infinity;
            } else if (now - lastQuality >= QUALITY_INTERVAL) {
              lastQuality = now;
              const { lightLabel, framing } = assessFaceFrame(video, faces, degrees, sampleContext);
              light.textContent = lightLabel;
              report(framing);
            }
          } catch {
            stop('Обработка кадра остановилась. Включите камеру снова.', true);
            return;
          }
        }
        current.frame = requestAnimationFrame(frame);
      }

      current.frame = requestAnimationFrame(frame);
    } catch (error) {
      if (session === current) {
        stop(error.name === 'CameraError' || !context ? error.message : 'Модель лица не загрузилась. Попробуйте ещё раз.', true);
      }
    } finally {
      pending = false;
      button.disabled = false;
    }
  }

  button.addEventListener('click', () => {
    if (session) stop();
    else if (!pending && alive()) void start();
  });
  camera.onEnded = () => stop('Камера отключилась.', true);
  const onVisibility = () => { if (document.hidden && session) stop(); };
  document.addEventListener('visibilitychange', onVisibility);
  onLeave(root, () => {
    document.removeEventListener('visibilitychange', onVisibility);
    stop();
  });
}

export function assessFaceFrame(video, faces, degrees, context) {
  if (faces.length !== 1) {
    return { lightLabel: '—', framing: faces.length ? 'В кадре должно быть только одно лицо.' : 'Лицо не найдено.' };
  }
  const [points] = faces;
  const needed = [10, 152, 234, 454, 1, 33, 263, 61, 291];
  if (needed.some(index => {
    const point = points[index];
    return !Number.isFinite(point?.x) || !Number.isFinite(point?.y)
      || (point.visibility > 0 && point.visibility < .3)
      || (point.presence > 0 && point.presence < .3);
  })) return { lightLabel: '—', framing: 'Откройте лицо целиком, чтобы были видны глаза и рот.' };
  const [left, right] = [points[234].x, points[454].x].sort((a, b) => a - b);
  const top = points[10].y, bottom = points[152].y;
  const width = right - left, height = bottom - top;
  let lightLabel = '—';
  if (context && width > 0 && height > 0) {
    const w = video.videoWidth, h = video.videoHeight;
    context.drawImage(video, (left + width * .22) * w, (top + height * .23) * h, width * .56 * w, height * .52 * h, 0, 0, 24, 24);
    const pixels = context.getImageData(0, 0, 24, 24).data;
    let brightness = 0;
    for (let i = 0; i < pixels.length; i += 4) brightness += pixels[i] * .2126 + pixels[i + 1] * .7152 + pixels[i + 2] * .0722;
    brightness /= 24 * 24;
    pixels.fill(0);
    context.clearRect(0, 0, 24, 24);
    lightLabel = brightness < 45 ? 'Темно' : brightness > 230 ? 'Ярко' : 'Достаточно';
  }

  let framing = 'Лицо хорошо видно. Можно начинать тренировку.';
  if (left < .05 || right > .95 || top < .05 || bottom > .95) framing = 'Поместите лицо целиком в кадр.';
  else if (width < .15 || height < .20) framing = 'Подойдите ближе к камере.';
  else if (Math.abs((left + right) / 2 - .5) > .23) framing = 'Переместите лицо ближе к центру кадра.';
  else if (!Number.isFinite(degrees)) framing = 'Удерживайте голову ровно и покажите лицо целиком.';
  else if (degrees > 27) framing = 'Повернитесь ближе к камере анфас.';
  else if (lightLabel === 'Темно') framing = 'Добавьте свет перед лицом.';
  else if (lightLabel === 'Ярко') framing = 'Уменьшите прямой свет перед лицом.';
  return { lightLabel, framing };
}

function drawMesh(context, video, points, edges) {
  const { canvas } = context;
  const { videoWidth: width, videoHeight: height } = video;
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  context.clearRect(0, 0, width, height);
  if (!points?.length) return;
  context.strokeStyle = '#74f4d0';
  context.lineWidth = Math.max(0.75, width / 1000);
  context.beginPath();
  for (const { start, end } of edges) {
    const a = points[start], b = points[end];
    if (!a || !b) continue;
    context.moveTo(a.x * width, a.y * height);
    context.lineTo(b.x * width, b.y * height);
  }
  context.stroke();
}

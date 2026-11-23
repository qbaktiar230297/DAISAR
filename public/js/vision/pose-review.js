import { icon } from '../ui.js';
import { copyCanvas, imageCanvas, onLeave, pickRectangle, surface } from './media.js';
import { modelClient } from './model-client.js';

const CORE = [[5,6],[5,7],[7,9],[6,8],[8,10],[5,11],[6,12],[11,12],[11,13],[12,14],[13,15],[14,16],[15,17],[16,20]];
const MIN_SCORE = .30;

export function mountPoseReview(host, video, alive) {
  host.innerHTML = `<details class="pose-review">
    <summary>Детальный разбор кадра · RTMW-x</summary>
    <p class="muted small">Выберите кадр со спортсменом. Модель показывает точки тела, стоп и кистей. Первая загрузка — 369 МБ.</p>
    <div class="vision-actions">
      <button type="button" class="btn" id="pose-from-video">${icon('camera', 16)} Взять кадр из видео</button>
      <label>Или отдельный снимок <input type="file" id="pose-photo" accept="image/*"></label>
    </div>
    <canvas id="pose-image" class="vision-canvas select-area hidden" aria-label="Кадр для разбора. Можно выделить область со спортсменом."></canvas>
    <div class="vision-actions">
      <button type="button" class="btn primary" id="pose-analyze" disabled>Найти точки позы</button>
      <button type="button" class="btn" id="pose-reset" disabled>Весь кадр</button>
      <button type="button" class="btn hidden" id="pose-cancel">Отменить разбор</button>
    </div>
    <p class="vision-status" role="status" id="pose-review-status"></p>
  </details>`;
  const $ = id => host.querySelector(id);
  const preview = $('#pose-image'), run = $('#pose-analyze'), reset = $('#pose-reset'), status = $('#pose-review-status');
  const client = modelClient('pose', 45000);
  const cancel = $('#pose-cancel');
  let source, region = [0, 0, 1, 1], points, revision = 0, busy = false;

  function paint() {
    if (!source) return;
    copyCanvas(source, preview);
    const g = preview.getContext('2d'), { width, height } = preview;
    const [x, y, w, h] = region;
    g.lineWidth = Math.max(2, width / 340);
    g.strokeStyle = '#72ebff';
    g.setLineDash([8, 6]);
    g.strokeRect(x * width + 1, y * height + 1, w * width - 2, h * height - 2);
    g.setLineDash([]);
    if (!points) return;
    const at = p => [p.x * width, p.y * height];
    const visible = p => p?.score >= MIN_SCORE && p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1;
    g.strokeStyle = '#73ffd1';
    g.beginPath();
    for (const [a, b] of CORE) {
      if (!visible(points[a]) || !visible(points[b])) continue;
      g.moveTo(...at(points[a])); g.lineTo(...at(points[b]));
    }
    g.stroke();
    points.forEach((point, i) => {
      if (!visible(point)) return;
      g.fillStyle = i < 17 ? '#73ffd1' : i < 23 ? '#ffdf7b' : i < 91 ? '#a3ceff' : '#ffa9e9';
      g.beginPath(); g.arc(...at(point), i < 23 ? 4 : 2, 0, Math.PI * 2); g.fill();
    });
  }

  function setRegion(next) {
    cancelReview();
    region = next; points = null;
    paint();
    status.textContent = 'Выделите одного спортсмена или обработайте весь кадр.';
  }

  function setSource(canvas) {
    if (source && source !== canvas) source.width = source.height = 0;
    source = canvas; reset.disabled = false;
    preview.classList.remove('hidden');
    setRegion([0, 0, 1, 1]);
  }

  $('#pose-from-video').onclick = () => {
    if (video.readyState < 2 || !video.videoWidth) {
      status.textContent = 'Сначала откройте видео для разбора или загрузите отдельный снимок.';
      return;
    }
    const scale = Math.min(1, 1400 / Math.max(video.videoWidth, video.videoHeight));
    const frame = surface(Math.round(video.videoWidth * scale), Math.round(video.videoHeight * scale));
    frame.getContext('2d').drawImage(video, 0, 0, frame.width, frame.height);
    setSource(frame);
  };
  const photo = $('#pose-photo');
  photo.onchange = async () => {
    const file = photo.files[0];
    if (!file) return;
    cancelReview();
    const marker = revision;
    try {
      const canvas = await imageCanvas(file, 1400);
      if (alive() && marker === revision && photo.files[0] === file) setSource(canvas);
      else canvas.width = canvas.height = 0;
    } catch (error) { if (alive() && marker === revision) status.textContent = error.message; }
  };
  pickRectangle(preview, setRegion);
  reset.onclick = () => setRegion([0, 0, 1, 1]);

  run.onclick = async () => {
    if (!source || busy || document.hidden) return;
    const marker = ++revision;
    busy = run.disabled = true;
    cancel.classList.remove('hidden');
    status.textContent = 'Загружаю RTMW-x и анализирую кадр…';
    try {
      const result = await client.run(source, { region });
      if (!alive() || document.hidden || marker !== revision) return;
      const body = result.slice(0, 17).filter(p => p.score >= MIN_SCORE).length;
      if (body < 6) {
        points = null; paint();
        status.textContent = 'Поза распознана частично. Выделите спортсмена крупнее или выберите другой кадр.';
        return;
      }
      points = result; paint();
      status.textContent = `RTMW-x · уверенно найдено точек: ${result.filter(p => p.score >= MIN_SCORE).length} из ${result.length}.`;
    } catch {
      if (alive() && marker === revision) status.textContent = 'RTMW-x не запустилась. Попробуйте повторить на ПК. Обычный разбор видео доступен выше.';
    } finally {
      if (marker === revision && alive()) {
        busy = false;
        run.disabled = !source;
        cancel.classList.add('hidden');
      }
    }
  };

  function cancelReview() {
    revision++;
    busy = false;
    run.disabled = !source;
    cancel.classList.add('hidden');
    client.close();
  }

  function clear() {
    cancelReview();
    if (source) source.width = source.height = 0;
    source = points = null;
    preview.width = preview.height = 0;
    preview.classList.add('hidden');
    run.disabled = reset.disabled = true;
    photo.value = '';
    status.textContent = '';
  }

  cancel.onclick = () => { cancelReview(); status.textContent = 'Подробный разбор отменён.'; };
  host.querySelector('details').addEventListener('toggle', ({ currentTarget }) => {
    if (!currentTarget.open) clear();
  });
  const suspend = () => {
    if (!document.hidden || !busy) return;
    cancelReview();
    status.textContent = 'Разбор остановлен при скрытии вкладки. Запустите его снова.';
  };
  document.addEventListener('visibilitychange', suspend);
  onLeave(host, () => {
    document.removeEventListener('visibilitychange', suspend);
    clear();
  });
  return { clear };
}

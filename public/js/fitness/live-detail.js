import { modelClient } from '../vision/model-client.js';
import { drawWholeBody, visibleWholeBodyPoint, WHOLE_BODY_COUNT } from '../vision/whole-body.js';
import { LM } from './pose.js';

const CAPTURE_EDGE = 960;
const FRESH_MS = 420;
const JOB_TIMEOUT_MS = 90_000;
const ANCHORS = [[LM.L_SHOULDER, 5], [LM.R_SHOULDER, 6], [LM.L_HIP, 11], [LM.R_HIP, 12]];
const BASE_MIN_VISIBILITY = .5;

const visibleBasePoint = point => point?.v >= BASE_MIN_VISIBILITY
  && point.x >= 0 && point.x <= 1 && point.y >= 0 && point.y <= 1;

/** Use the athlete detected by the live tracker. No whole-frame guess or candidate switch. */
export function detailRegion(frame) {
  if (frame?.candidates !== 1 || !frame.lm) return null;
  if (ANCHORS.filter(([a]) => visibleBasePoint(frame.lm[a])).length < 2) return null;
  const visible = frame.lm.filter(visibleBasePoint);
  if (visible.length < 6) return null;
  const xs = visible.map(point => point.x), ys = visible.map(point => point.y);
  const x = Math.min(...xs), y = Math.min(...ys), w = Math.max(...xs) - x, h = Math.max(...ys) - y;
  if (w < .04 || h < .04) return null;
  return [x, y, w, h]; // The RTMW worker adds the model's 25% context padding.
}

/** Reject incompatible outputs and results centred on a different person. */
export function matchingDetail(frame, region, points) {
  if (!Array.isArray(points) || points.length !== WHOLE_BODY_COUNT
    || points.slice(0, 17).filter(visibleWholeBodyPoint).length < 6) return false;
  const aspect = frame.aspect > 0 ? frame.aspect : 1;
  const limit = Math.max(.06, .22 * Math.max(region[2] * aspect, region[3]));
  const compared = ANCHORS.filter(([a, b]) => visibleBasePoint(frame.lm[a]) && visibleWholeBodyPoint(points[b]));
  if (compared.length < 2) return false;
  return compared.every(([a, b]) => Math.hypot((frame.lm[a].x - points[b].x) * aspect, frame.lm[a].y - points[b].y) <= limit);
}

function paintSnapshot(preview, source, region, points, mirrored) {
  const [x, y, w, h] = region;
  const left = Math.max(0, Math.floor((x - w * .14) * source.width));
  const top = Math.max(0, Math.floor((y - h * .14) * source.height));
  const right = Math.min(source.width, Math.ceil((x + w * 1.14) * source.width));
  const bottom = Math.min(source.height, Math.ceil((y + h * 1.14) * source.height));
  const width = preview.width = right - left;
  const height = preview.height = bottom - top;
  const ctx = preview.getContext('2d');
  if (mirrored) { ctx.translate(width, 0); ctx.scale(-1, 1); }
  ctx.drawImage(source, left, top, width, height, 0, 0, width, height);
  drawWholeBody(ctx, points.map(point => ({
    ...point, x: (point.x * source.width - left) / width, y: (point.y * source.height - top) / height,
  })), width, height);
  preview.classList.remove('hidden');
}

/** getImage() — картинка, в координатах которой работает распознавание: видео камеры или вид спортсмена из панорамы. */
export function mountLiveDetail(host, getImage, { alive, getFrame, isMirrored }) {
  const supported = !!(globalThis.Worker && globalThis.OffscreenCanvas && globalThis.createImageBitmap);
  host.innerHTML = `<h2>Детальный кадр · RTMW-x</h2>
    <p class="small muted">До 133 ориентиров тела, кистей, стоп и лица. Первый запуск загружает 369 МБ. Снимок остаётся в браузере до выключения камеры.</p>
    <div class="row wrap mt8">
      <button type="button" class="btn sm" id="detailTake" aria-describedby="detailStatus" disabled>Разобрать кадр</button>
      <button type="button" class="btn sm ghost hidden" id="detailCancel">Отменить</button>
    </div>
    <p class="small muted mt8" id="detailStatus" role="status"></p>
    <canvas class="vision-canvas mt8 hidden" id="detailPreview" aria-label="Отдельный кадр с детальными ориентирами тела"></canvas>`;
  const take = host.querySelector('#detailTake');
  const cancel = host.querySelector('#detailCancel');
  const status = host.querySelector('#detailStatus');
  const preview = host.querySelector('#detailPreview');
  const client = modelClient('pose');
  let available = false, source, jobTimer, statusKind = '', revision = 0, busy = false;

  function message(kind, text) {
    statusKind = kind;
    if (status.textContent !== text) status.textContent = text;
  }
  function releaseFrame() {
    if (source) { source.width = source.height = 0; source = null; }
    preview.width = preview.height = 0;
    preview.classList.add('hidden');
  }
  function updateButtons() {
    const restoreFocus = !busy && document.activeElement === cancel;
    const disabled = !supported || !available || busy;
    if (take.disabled !== disabled) take.disabled = disabled;
    cancel.classList.toggle('hidden', !busy);
    if (restoreFocus && !disabled) take.focus({ preventScroll: true });
  }
  function clear() {
    revision++;
    busy = false;
    clearTimeout(jobTimer);
    client.close();
    releaseFrame();
    updateButtons();
  }
  function update(cameraActive) {
    const stopped = !cameraActive && available;
    available = cameraActive;
    if (stopped) clear();
    updateButtons();
    if (!supported) message('unsupported', 'Детальный разбор недоступен в этом браузере. Обычный счётчик работает независимо.');
    else if (!available) message('camera', 'Включите камеру, чтобы взять кадр.');
    else if (!statusKind || statusKind === 'camera') message('ready', 'Останьтесь в кадре один. Не двигайтесь, пока нажимаете «Разобрать кадр».');
  }
  cancel.onclick = () => {
    clear();
    message('cancelled', 'Разбор отменён. Счётчик тренировки продолжает работать.');
  };
  take.onclick = async () => {
    if (!alive() || !available || busy) return;
    const frame = getFrame();
    const region = frame && performance.now() - frame.t <= FRESH_MS ? detailRegion(frame) : null;
    const image = region && getImage();
    if (!image || image.readyState < 2 || !image.videoWidth || !image.videoHeight) {
      message('no-pose', 'Встаньте в кадр один. Отойдите, чтобы были видны плечи, таз и конечности, затем повторите.');
      return;
    }
    releaseFrame();
    take.textContent = 'Повторить кадр';
    const marker = ++revision;
    const scale = Math.min(1, CAPTURE_EDGE / Math.max(image.videoWidth, image.videoHeight));
    source = document.createElement('canvas');
    source.width = Math.round(image.videoWidth * scale);
    source.height = Math.round(image.videoHeight * scale);
    const moveFocus = document.activeElement === take;
    busy = true;
    updateButtons();
    if (moveFocus) cancel.focus({ preventScroll: true });
    message('loading', 'Загружаю RTMW-x и разбираю кадр. Счётчик камеры работает отдельно.');
    jobTimer = setTimeout(() => {
      if (!alive() || marker !== revision) return;
      clear();
      message('timeout', 'Разбор занимает слишком много времени. Повторите на более мощном устройстве.');
    }, JOB_TIMEOUT_MS);
    try {
      source.getContext('2d').drawImage(image, 0, 0, source.width, source.height);
      const capturedAt = new Date();
      const mirrored = isMirrored();
      const points = await client.run(source, { region });
      if (!alive() || marker !== revision) return;
      if (!matchingDetail(frame, region, points)) {
        message('partial', 'Недостаточно надёжных точек на этом кадре. Проверьте освещение и повторите.');
        return;
      }
      paintSnapshot(preview, source, region, points, mirrored);
      const at = capturedAt.toLocaleTimeString('ru-RU');
      const count = points.filter(visibleWholeBodyPoint).length;
      message('complete', `Кадр в ${at} · RTMW-x · ${count} из ${WHOLE_BODY_COUNT} точек. Это снимок, он не влияет на счёт.`);
    } catch {
      if (alive() && marker === revision) {
        client.close();
        message('failed', 'RTMW-x не запустилась. Проверьте соединение и повторите. Счётчик камеры работает отдельно.');
      }
    } finally {
      if (marker === revision) {
        clearTimeout(jobTimer);
        if (source) { source.width = source.height = 0; source = null; }
        busy = false;
        updateButtons();
      }
    }
  };

  update(false);
  return { update, clear };
}

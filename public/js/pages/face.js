import { confirmAccount, state } from '../state.js';
import { actions, confirmDialog, esc, icon, pageHeader } from '../ui.js';
import { CameraManager } from '../fitness/camera.js';
import { EXERCISES } from '../fitness/config.js';
import { compareFaceSamples, deleteFace, faceKey, FACE_MODEL_NAMES, MATCH_THRESHOLD, openFaceModel, saveFace, similarity, storedFace, TEMPLATE_SAMPLES } from '../fitness/face.js';

const steps = ['Смотрите прямо', 'Поднимите подбородок на несколько градусов', 'Слегка поверните голову, сохраняя оба глаза в кадре'];

export async function render({ root, alive, query }) {
  const key = faceKey(state.me);
  const current = () => alive() && state.me && faceKey(state.me) === key;
  const cameraQuery = new URLSearchParams();
  if (Object.hasOwn(EXERCISES, query.exercise)) {
    cameraQuery.set('exercise', query.exercise);
    const variants = EXERCISES[query.exercise].variants;
    if (variants && Object.hasOwn(variants, query.variant)) cameraQuery.set('variant', query.variant);
  }
  const cameraBack = '#/fitness/camera' + (cameraQuery.size ? '?' + cameraQuery : '');
  const training = Object.hasOwn(EXERCISES, query.from) ? EXERCISES[query.from] : null;
  const variant = training?.variants && Object.hasOwn(training.variants, query.variant) ? query.variant : null;
  const trainingBack = training ? `#/fitness/${training.id}${variant ? '?variant=' + encodeURIComponent(variant) : ''}` : '#/fitness';
  const back = query.from === 'camera' ? cameraBack : trainingBack;
  const secure = globalThis.isSecureContext !== false;
  root.innerHTML = `<div class="page fit-face-page training-workspace">${pageHeader({ title: 'Сверка лица', sub: 'Добровольная сверка перед тренировкой', back })}
    <div class="fit-face-layout training-split">
      <div class="training-frame training-face-stage"><div class="training-camera-title"><span class="training-camera-state" role="status" data-camera-status data-state="${secure ? 'idle' : 'warn'}">${secure ? 'Камера выключена' : 'Нужен HTTPS'}</span><span class="training-camera-privacy">${icon('lock', 16)} Кадры остаются на устройстве</span></div><div class="fit-face-camera" data-live="false">
        <video muted playsinline autoplay aria-label="Изображение с фронтальной камеры"></video>
        <div class="fit-face-guide" aria-hidden="true"></div>
        <div class="fit-face-idle">${icon('scan-face', 24)}<span>${secure ? 'Захват кадра для сверки' : 'Для доступа к камере откройте страницу по HTTPS или на localhost'}</span></div>
      </div></div>
      <section class="card fit-face-panel training-frame">
        <h2>Шаблон лица</h2>
        <p class="muted small">Для сверки браузер сохраняет числовой шаблон. Фото и видео остаются в памяти только во время обработки.</p>
        <p class="muted small">Сверка может принять подставленное фото. Она не используется для входа или подтверждения зачёта.</p>
        <div id="face-status" class="fit-face-status" role="status" aria-live="polite"></div>
        <div id="face-controls" class="fit-face-actions"></div>
      </section>
    </div></div>`;
  const video = root.querySelector('video');
  const camera = new CameraManager();
  const view = root.querySelector('.fit-face-camera');
  const status = root.querySelector('#face-status');
  const cameraStatus = root.querySelector('[data-camera-status]');
  const setCameraState = (text, kind) => {
    cameraStatus.textContent = text;
    cameraStatus.dataset.state = kind;
    view.dataset.live = String(kind === 'live');
  };
  const controls = root.querySelector('#face-controls');
  let saved = null, samples = [], model = null, mode = '', busy = false, generation = 0, unavailable = false;

  let writing;
  function stop() {
    generation++;
    writing?.abort();
    writing = null;
    camera.stop();
    setCameraState(secure ? 'Камера выключена' : 'Нужен HTTPS', secure ? 'idle' : 'warn');
    model?.close().catch(() => {});
    model = null; mode = ''; samples = []; busy = false;
  }

  function show(message, kind = '') {
    status.textContent = message;
    status.dataset.kind = kind;
    if (!mode) {
      const verification = saved?.status === 'available' ? '<button class="btn primary" data-act="verify">Сверить лицо</button>' : '';
      const enrollment = saved
        ? '<button class="btn" data-act="enroll">Заменить шаблон</button><button class="btn ghost" data-act="remove">Удалить шаблон</button>'
        : '<button class="btn primary" data-act="enroll">Создать шаблон</button>';
      controls.innerHTML = `${unavailable ? '' : verification + enrollment}
        <a class="btn ghost" href="${back}">${query.from === 'camera' ? 'К настройке камеры' : 'К тренировке'}</a>`;
      return;
    }
    const complete = mode === 'enroll' && samples.length === TEMPLATE_SAMPLES;
    controls.innerHTML = `${complete ? '<button class="btn primary" data-act="save">Сохранить в этом браузере</button>'
      : '<button class="btn primary" data-act="sample">Снять кадр</button>'}
      <button class="btn ghost" data-act="stop">Закрыть камеру</button>`;
  }

  async function checkAccount() {
    if (!current()) return false;
    try { if (await confirmAccount(key) && current()) return true; } catch { /* A check is required before using a template. */ }
    if (current()) {
      stop();
      unavailable = true;
      show('Не удалось подтвердить аккаунт. Откройте страницу сверки снова или продолжите тренировку.', 'error');
    }
    return false;
  }

  const idle = () => {
    if (!saved) return 'Шаблон ещё не создан.';
    if (saved.status === 'available') return `Шаблон сохранён · ${FACE_MODEL_NAMES[saved.version]}.`;
    return 'Совместимый шаблон недоступен. Можно сохранить новый или вернуться к тренировке.';
  };
  const prompt = () => mode === 'enroll'
    ? `Кадр ${samples.length + 1} из ${TEMPLATE_SAMPLES}. ${steps[samples.length]}.`
    : samples.length ? 'Сделайте второй кадр, слегка изменив положение головы.' : 'Расположите лицо в овале и смотрите в камеру.';

  async function start(next) {
    if (busy || mode || unavailable || !current() || (next === 'verify' && saved?.status !== 'available')) return;
    if (next === 'enroll' && !(await confirmDialog(
      saved ? 'Заменить текущий числовой шаблон? Старый шаблон сохранится, если вы отмените захват или новый шаблон не удастся записать.'
        : 'Сохранить числовой шаблон лица для вашего аккаунта в этом браузере? Шаблон можно удалить на этой странице.',
      { title: 'Сохранение шаблона лица', okLabel: 'Согласен' },
    ))) return;
    if (busy || mode || !current() || document.hidden) return;
    const run = ++generation;
    busy = true;
    status.textContent = 'Загружаю модели…';
    status.dataset.kind = '';
    controls.innerHTML = '<button class="btn ghost" data-act="stop">Отмена</button>';
    try {
      if (!await checkAccount() || run !== generation) return;
      const ready = await openFaceModel(next === 'verify' ? saved.version : null);
      if (run !== generation || !current()) { await ready.close(); return; }
      model = ready;
      if (!await checkAccount() || run !== generation) return;
      setCameraState('Подключение камеры', 'idle');
      await camera.start(video, { width: 960, height: 720 });
      if (run !== generation || !current()) return;
      mode = next;
      setCameraState('Камера включена', 'live');
      show(prompt());
    } catch (error) {
      if (run === generation && alive()) {
        stop();
        show(error.name === 'CameraError' ? error.message : 'Модель лица не загрузилась. Повторите при стабильном соединении.', 'error');
      }
    } finally { if (run === generation) busy = false; }
  }

  async function capture() {
    if (busy || !mode || !model || !current()) return;
    busy = true;
    const run = generation;
    const button = controls.querySelector('[data-act=sample]');
    button.disabled = true;
    try {
      if (!await checkAccount() || run !== generation) return;
      const sample = await model.sample(video);
      if (run !== generation || !current()) return;
      if (mode === 'enroll') {
        if (samples.some(existing => similarity(existing, sample) < MATCH_THRESHOLD)) {
          show('Кадр слишком отличается от предыдущего. Выровняйте лицо и повторите.', 'error');
          return;
        }
        samples.push(sample);
        if (samples.length === TEMPLATE_SAMPLES) { camera.stop(); setCameraState('Камера выключена', 'idle'); }
        show(samples.length === TEMPLATE_SAMPLES ? 'Три кадра готовы. Сохраните шаблон.' : prompt());
      } else {
        const comparison = compareFaceSamples(saved, samples[0], sample);
        if (comparison === 'no_match') {
          samples = [];
          show('Совпадение не найдено. Проверьте свет и положение лица или продолжите без сверки.', 'error');
        } else if (comparison === 'match') {
          stop();
          show('Лицо совпало с сохранённым шаблоном.', 'success');
        } else {
          samples = [sample];
          show(prompt());
        }
      }
    } catch (error) {
      if (run === generation && current()) show('Недостаточное качество. ' + error.message, 'error');
    } finally { if (run === generation) busy = false; }
  }

  const visibility = () => {
    if (document.hidden && (busy || mode)) { stop(); show(idle()); }
  };
  const leave = new MutationObserver(() => {
    if (root.isConnected && current()) return;
    stop();
    document.removeEventListener('visibilitychange', visibility);
    window.removeEventListener('pagehide', stop);
    leave.disconnect();
  });
  leave.observe(document.body, { childList: true, subtree: true });
  document.addEventListener('visibilitychange', visibility);
  window.addEventListener('pagehide', stop);
  camera.onEnded = () => { stop(); show('Камера отключилась. Включите её снова.', 'error'); };
  actions(root, {
    enroll: () => start('enroll'),
    verify: () => start('verify'),
    sample: capture,
    stop: () => { stop(); show(idle()); },
    save: async () => {
      if (busy || !current() || mode !== 'enroll' || samples.length !== TEMPLATE_SAMPLES) return;
      busy = true;
      const run = generation;
      try {
        if (!await checkAccount() || run !== generation) return;
        writing = new AbortController();
        const updated = await saveFace(key, samples, model.version, writing.signal);
        if (!current() || run !== generation) return;
        saved = updated;
        stop();
        if (current()) show(`Шаблон сохранён в этом браузере · ${FACE_MODEL_NAMES[saved.version]}.`, 'success');
      } catch {
        if (current() && run === generation) show('Браузер не сохранил шаблон. Проверьте доступ к локальному хранилищу.', 'error');
      } finally { if (run === generation) { busy = false; writing = null; } }
    },
    remove: async () => {
      if (busy || !current() || !saved || !(await confirmDialog('Удалить шаблон лица из этого браузера?', { okLabel: 'Удалить', danger: true }))) return;
      if (!await checkAccount()) return;
      try {
        await deleteFace(key);
        saved = null;
        if (current()) { stop(); show('Шаблон удалён.', 'success'); }
      } catch { if (current()) show('Браузер не смог удалить шаблон. Повторите действие.', 'error'); }
    },
  });
  try { if (await checkAccount()) { saved = await storedFace(key); if (current()) show(idle()); } }
  catch {
    unavailable = true;
    if (current()) show('Браузер ограничил доступ к локальному хранилищу. Тренировки доступны без сверки.', 'error');
  }
}

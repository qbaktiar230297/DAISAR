// Тренировочный экран: камера, скелет, подходы с отдыхом и итоги. Выбор упражнения и история — в training.js.
// Распознавание выполняется в браузере (MediaPipe); видео никуда не передаётся, сохраняются только итоги тренировки.
import { get, post } from '../api.js';
import { state } from '../state.js';
import { hasPose } from '../photo-poses.js';
import { icon, esc, pageHeader, actions, modal, toast, confirmDialog, plural, art, scan, EX_ART } from '../ui.js';
import { EXERCISES as CORE_EXERCISES, EXTRA_EXERCISES, MODES, GOAL_PRESETS } from '../fitness/config.js';
import { VARIANT_RU, isSec, amount, duration } from '../fitness/labels.js';
import { WorkoutSeries, SET_PRESETS, REST_PRESETS, within, explainMisses, mergeMisses } from '../fitness/series.js';
import { TrainerController } from '../fitness/controller.js';
import { CameraManager, IP_PREFIX, isIpSource, isStreamName, openBridgeStream, probeBridgeStream } from '../fitness/camera.js';
import { createMultiView } from '../fitness/multiview.js';
import { parseCalibration } from '../fitness/fusion3d.js';
import { WorkerPoseDetector } from '../fitness/detector.js';
import { Panorama, PANORAMA_ID, panoramaSupported, restoreCameras, Screen, SourceDetector } from '../fitness/panorama.js';
import { mountPanoramaSetup } from '../fitness/panorama-setup.js';
import { SkeletonRenderer, project, unproject, videoRect } from '../fitness/draw.js';
import { formatTime } from '../fitness/session.js';
import { mountLiveDetail } from '../fitness/live-detail.js';
import { loadHistory, saveWorkout } from '../fitness/storage.js';
import { beep, numberWord } from '../fitness/voice.js';

const MODEL_LABELS = { auto: 'Авто', lite: 'Быстрая', full: 'Точная', heavy: 'Heavy' };
const GRADE_SHORT = { Удовлетворительно: 'Удовл.' };
const PHASE_RU = {
  SEARCHING: 'Займите исходное положение',
  TOP: 'Верх', DESCENDING: 'Опускание', BOTTOM: 'Низ', ASCENDING: 'Подъём',
  STANDING: 'Стойка', SQUAT_BOTTOM: 'Низ приседа',
  DEAD_HANG: 'Вис', PULLING_UP: 'Подтягивание', LOWERING: 'Опускание',
  HOLDING: 'Удержание', BROKEN: 'Положение нарушено',
  JUMPING: 'Прыжки', LUNGE: 'Выпад', TOP_SUPPORT: 'Упор вверху', LYING: 'Исходное положение', RISING: 'Подъём',
};
const STATUS_RU = { 'no-person': 'Человек не обнаружен', 'low-visibility': 'Не удаётся уверенно определить положение тела', positioning: 'Займите исходное положение', ready: 'Готово — начинайте', active: 'Выполняется', paused: 'Пауза', calibrating: 'Выполните пробное движение' };

// ---- настройки в браузере ----
const PREFS_KEY = 'arlan_fit_prefs';
const loadPrefs = () => { try { return JSON.parse(localStorage.getItem(PREFS_KEY) || '{}'); } catch { return {}; } };
const savePrefs = (p) => { try { localStorage.setItem(PREFS_KEY, JSON.stringify(p)); } catch { /* */ } };

const PRIVACY = 'В журнале сохраняются результаты тренировки: упражнение, счёт и длительность.';

// =====================================================================================
// Тренировочный экран
// =====================================================================================
export async function train({ root, params, query, alive }) {
  if (Object.hasOwn(EXTRA_EXERCISES, params.ex)) { location.replace(`#/fitness/practice/${params.ex}`); return; }
  const def = CORE_EXERCISES[params.ex];
  if (!def) { location.hash = '#/fitness'; return; }
  const prefs = loadPrefs();
  const model = Object.hasOwn(MODEL_LABELS, prefs.model) ? prefs.model : 'auto';
  const variant = def.variants ? (Object.hasOwn(def.variants, query.variant) ? query.variant : prefs[`variant_${def.id}`] || 'crunch') : null;
  const cameraSetup = choice => `#/fitness/camera?exercise=${def.id}${choice ? `&variant=${encodeURIComponent(choice)}` : ''}`;
  let mode = Object.hasOwn(MODES, prefs.mode) && !def.oneMode ? prefs.mode : 'standard';
  const PRESETS = def.goalPresets || GOAL_PRESETS;
  // из плана приходят готовые числа, иначе — то, что человек выбрал в прошлый раз
  let goal = within(query.goal, 1, 1000, within(prefs[`goal_${def.id}`], 1, 1000, def.goal ?? (isSec(def.id) ? 30 : 10)));
  const series = new WorkoutSeries({ sets: within(query.sets, 1, 10, within(prefs[`sets_${def.id}`], 1, 10, 1)), rest: within(query.rest, 10, 600, within(prefs.rest, 10, 600, 60)) });
  const goalText = n => `${n}${isSec(def.id) ? ' с' : n < 100 ? ' повт.' : ''}`; // трёхзначной цели на табло и так хватает места впритык
  const portrait = innerHeight > innerWidth;
  const secure = globalThis.isSecureContext !== false;

  root.innerHTML = `<div class="page wide fit-page training-workspace training-live">${pageHeader({ title: def.title, sub: 'Тренировка по камере', back: '#/fitness', picture: EX_ART[variant] ?? EX_ART[def.id], right: `<a class="btn sm" href="#/fitness/history">${icon('chart-column', 18)} История</a>` })}
    <div class="fit-wrap fit-layout training-split" id="wrap">
      <div class="fit-main training-frame">
          <div class="training-camera-title">
            <span class="training-camera-state" role="status" id="cameraStatus">Камера выключена</span>
            <span class="training-camera-privacy">${icon('lock', 16)} Кадры остаются на устройстве</span>
          </div>
          <div class="fit-hud" id="hud">
            <dl class="training-comparison training-live-results" aria-label="Текущий подход">
              <div><dt id="hWhat">Факт</dt><dd id="hCount" aria-live="polite">0</dd></div>
              <div><dt>Цель</dt><dd id="hGoal">${goalText(goal)}</dd></div>
              <div><dt>Время</dt><dd id="hTimer">00:00</dd></div>
            </dl>
            <div class="as-goal-line" aria-hidden="true"><i></i></div>
            <ol class="as-sets" id="hSets" aria-label="Подходы" hidden></ol>
            <ul class="as-marks" id="hMarks" aria-label="Нормативы" hidden></ul>
            <div class="training-camera-feedback"><span id="hPhase">Подготовка</span><span id="hTrack" hidden></span><span class="hud-msg" id="hMsg" role="status" hidden></span></div>
          </div>
          <div class="training-camera-media"><div class="fit-stage" id="stage" style="--ar:${portrait ? 0.75 : 1.5}">
          <video id="vid" playsinline muted autoplay></video>
          <canvas class="fit-panorama" id="pano" role="img" aria-label="Панорама со всех камер" hidden></canvas>
          <canvas class="fit-skeleton" aria-hidden="true"></canvas>
          <div class="fit-barline" id="barline" aria-hidden="true" hidden></div>
          <span class="fit-barpoint" id="barFirst" aria-hidden="true" hidden></span>
          <span class="fit-barpoint fit-barpoint-cursor" id="barCursor" aria-hidden="true" hidden></span>
          <div class="fit-idle as-idle as-photo" id="idle">
            ${scan(EX_ART[variant] ?? EX_ART[def.id])}
            <div class="training-idle-copy">
              <div class="fit-idle-t">Положение камеры</div><div class="small muted" id="idleHint">${esc(def.camera)}</div>
              <div class="as-idle-actions"><button class="btn primary" id="idleCamera" data-act="cam">${icon('camera', 16)} Включить камеру</button><button class="btn as-technique" type="button" data-act="technique" aria-pressed="false">${icon('play', 16)} <span>Показать технику</span></button></div>
            </div>
          </div>
          <div class="fit-idle as-idle as-photo" id="done" hidden>${art('trophy')}<div class="training-idle-copy"><div class="fit-idle-t">Тренировка завершена</div></div></div>
          <div class="fit-loading hidden" id="loading"><span class="spin"></span><span id="loadTxt">Загрузка модели…</span></div>
          </div>
            <div class="fit-multi" id="multi" aria-label="Остальные камеры" hidden></div>
            <div class="fit-pano-bar" id="panoBar" hidden><span class="small" id="panoState" role="status"></span>
              <button type="button" class="btn ghost sm" id="panoSetupOpen" aria-expanded="false" aria-controls="panoSetup">Настроить камеры</button></div>
            <section class="fit-3d fit-pano" id="panoSetup" aria-labelledby="panoSetupTitle" hidden></section>
          </div>
          <div class="fit-ctrl" id="ctrl"></div>
          <section class="fit-3d" id="space" aria-labelledby="spaceTitle" hidden>
            <div class="fit-3d-head"><h2 id="spaceTitle">3D-модель</h2><span class="small muted" id="spaceState" role="status"></span></div>
            <div class="fit-3d-view" id="spaceView" role="img" aria-label="Вращаемая 3D-модель спортсмена"></div>
            <div class="fit-3d-tools">
              <button type="button" class="btn ghost sm" data-look="front">Спереди</button>
              <button type="button" class="btn ghost sm" data-look="side">Сбоку</button>
              <button type="button" class="btn ghost sm" data-look="top">Сверху</button>
              <button type="button" class="btn ghost sm" id="spaceSpin" aria-pressed="false">${icon('refresh-cw', 15)} Вращать</button>
              <button type="button" class="btn ghost sm" id="calibLoad">Загрузить калибровку</button>
              <button type="button" class="btn ghost sm" id="calibDrop" hidden>Убрать калибровку</button>
              <input type="file" id="calibFile" accept=".json,application/json" hidden>
            </div>
          </section>
          <div class="fit-cameras">
            <label for="cameraDevice" class="small">Источник видео</label>
            <select id="cameraDevice" class="input" aria-label="Источник видео"><option value="">Камера устройства</option></select>
            <button type="button" class="btn ghost sm" id="refreshDevices">Обновить список</button>
            <div id="savedCameras" aria-label="Добавленные камеры"></div>
            <details class="as-cam-add"><summary>${icon('plus', 18)} Добавить камеру</summary><div class="as-cam-form">
            <input id="cameraName" class="input wide-field" maxlength="40" aria-label="Название камеры" placeholder="Название, например зал 1">
            <input id="ipStream" class="input" maxlength="64" aria-label="Имя потока IP-камеры" placeholder="Имя потока (только для IP-камеры)">
            <button type="button" class="btn" id="saveCamera">Сохранить камеру</button>
            <p class="small muted">Для IP-камеры откройте на этом компьютере файл start-cameras.cmd, впишите название и имя потока из его настроек. Пароль камеры сюда вводить не нужно, названия хранятся в этом браузере.</p></div></details>
          </div>
          <p class="tiny muted mt8">Кадры обрабатываются на устройстве.</p>
          <div class="alert err hidden mt12" id="err" role="alert"></div>
      </div>
      <aside class="fit-side training-frame training-inspector" aria-labelledby="training-settings-title">
        <h2 class="training-settings-title" id="training-settings-title">Настройки тренировки</h2>
        <div class="card" id="setup">
          <h2>Настройки подхода</h2>
          ${def.variants ? `<div class="lbl">Вариант</div><div class="seg mb12" id="variantSeg">${Object.entries(def.variants).map(([k, l]) => `<button class="${k === variant ? 'on' : ''}" data-act="variant" data-v="${k}">${l}</button>`).join('')}</div>` : ''}
          <div ${def.oneMode ? 'hidden' : ''}><div class="lbl">Режим подсчёта</div><div class="seg mb12" id="modeSeg">${Object.entries(MODES).map(([k, l]) => `<button class="${k === mode ? 'on' : ''}" data-act="mode" data-v="${k}">${l}</button>`).join('')}</div>
          <div class="tiny muted mb12" id="modeHint"></div></div>
          <div class="lbl">Цель, ${isSec(def.id) ? 'секунд удержания' : 'повторений'}</div><div class="fit-goals" id="goals">${PRESETS.map(g => `<button class="${g === goal ? 'on' : ''}" data-act="goal" data-v="${g}">${g}</button>`).join('')}<input id="goalIn" type="number" inputmode="numeric" min="1" max="1000" placeholder="своя" aria-label="Своя цель"></div>
          <div class="as-norm-goals" id="normGoals" hidden></div>
          <div class="lbl">Подходы</div><div class="fit-goals" id="setsSeg">${SET_PRESETS.map(n => `<button type="button" data-act="sets" data-v="${n}">${n}</button>`).join('')}</div>
          <div id="restGroup"><div class="lbl">Отдых между подходами, секунд</div><div class="fit-goals" id="restSeg">${REST_PRESETS.map(n => `<button type="button" data-act="rest" data-v="${n}">${n}</button>`).join('')}</div></div>
          <p class="tiny muted mt8" id="setsHint"></p>
        </div>
        <div class="card" id="ready"><h2>Проверка камеры</h2><div id="readyList" class="muted small">Включите камеру, чтобы проверить, что тело видно целиком.</div>
          <div class="muted tiny mt8">В кадре должны помещаться ${esc(def.needText)}. Отойдите от камеры, если часть тела уходит за край.</div>
          <a class="btn sm mt12" id="cameraSetup" href="${cameraSetup(variant)}">${icon('scan-face', 16)} Проверить ракурс лица</a>
          <div class="lbl mt12">Модель подсчёта</div><div class="fit-models" id="modelSeg">${Object.entries(MODEL_LABELS).map(([id, label]) => `<button class="btn sm ${id === model ? 'on' : ''}" aria-pressed="${id === model}" data-act="model" data-v="${id}">${label}</button>`).join('')}</div>
          <div class="tiny muted mt8">Счёт проверен на модели «Точная», её и выбирает «Авто». При задержках попробуйте «Быстрая».</div>
          <div class="tiny muted mt8" id="perf"></div>
        </div>
        <div class="card" id="liveDetail"></div>
        <details class="card training-advanced" id="tools"><summary>Дополнительные настройки ${icon('chevron-down', 16)}</summary><div class="training-advanced-content">
          <div class="fit-tools">
            ${isSec(def.id) || def.oneMode ? '' : `<button class="btn ghost sm" data-act="calib" id="bCalib" disabled>${icon('target', 15)} Пробное движение</button>`}</div>
          <div class="tiny muted mt8" id="toolHint">${isSec(def.id) ? 'Секунды копятся, пока корпус ровный. Если положение нарушено дольше допуска, попытка завершается и результат фиксируется.' : def.id === 'pullups' ? 'Укажите две точки на перекладине по обе стороны от места подтягивания. С клавиатуры используйте стрелки и Enter. После разметки держите камеру неподвижно.' : def.oneMode ? 'Для этого упражнения настройка не нужна.' : 'Пробное движение один раз калибрует вашу амплитуду и не попадает в счёт.'}</div>
        </div></details>
        <a class="card fit-face-link" href="#/fitness/face?from=${def.id}">${icon('scan-face', 20)}<span><b>Сверка лица</b><small>По желанию перед тренировкой</small></span>${icon('chevron-right', 16)}</a>
        <p class="training-inspector-note small muted">${PRIVACY}</p>
      </aside>
    </div></div>`;

  const $ = (id) => root.querySelector('#' + id);
  const wrap = $('wrap'), stage = $('stage'), video = $('vid'), ctrl = $('ctrl'), bar = $('barline');
  const renderer = new SkeletonRenderer(stage.querySelector('.fit-skeleton'));
  let frameFit = getComputedStyle(video).objectFit;
  let ui = { stage: null, phase: null, track: null, msg: null, readySig: null, goalShown: false, saved: false };
  let wake = null, fsFallback = false, disposed = false, lastSummary = null, wasCameraActive = false;
  let barCursor = null, barFirst = null, barFrameSize = null;

  const ro = new ResizeObserver(() => fit());
  ro.observe(stage);
  video.addEventListener('loadedmetadata', setAspect); video.addEventListener('resize', setAspect);
  const source = new Screen(video, showSource); // обычная камера или панорама: дальше разницы нет
  let panorama = null, panoramaStatus = [];
  window.addEventListener('orientationchange', orientationChanged);
  const camera = new CameraManager({ openBridge: (name, options) => (IP_PREFIX + name === PANORAMA_ID ? openPanorama().start(options) : openBridgeStream(name, options)) });
  const ctl = new TrainerController({ video: source, camera, renderer: { clear: () => drawMain.clear(), render: scene => drawMain.render(onPicture(scene)) }, model, getFit: () => frameFit, detectorFactory: () => new SourceDetector(source), viewDetectorFactory: () => new WorkerPoseDetector(), onState: (s, live) => (live ? paintSoon(s) : paintNow(s)) });
  // Кадры нескольких камер приходят вразнобой. Все скелеты и показатели обновляются вместе, одним проходом.
  const scenes = new Map();
  let paintTimer = null, nextState = null;
  function paintNow(s) {
    clearTimeout(paintTimer); paintTimer = null; nextState = null;
    for (const [draw, scene] of scenes) draw(scene);
    scenes.clear();
    paint(s);
  }
  function paintSoon(s) {
    nextState = s;
    paintTimer ??= setTimeout(() => paintNow(nextState), 60);
  }
  const batched = (skeleton, draw) => ({ clear: () => { scenes.delete(draw); skeleton.clear(); }, render: scene => scenes.set(draw, scene) });
  const multi = createMultiView({
    container: $('multi'),
    onSelect: id => {
      $('cameraDevice').value = id;
      $('cameraDevice').dispatchEvent(new Event('change'));
    },
    onOpen: (id, tile) => {
      const skeleton = new SkeletonRenderer(tile.canvas);
      ctl.addView(id, { video: tile.video, renderer: batched(skeleton, scene => {
        skeleton.resize(tile.canvas.clientWidth, tile.canvas.clientHeight); skeleton.render(scene);
      }) });
    },
    onClose: id => ctl.removeView(id),
  });
  const drawMain = batched(renderer, scene => renderer.render(scene));
  ctl.mayRetry = () => !document.hidden;
  ctl.onMainLost = id => {
    if (disposed) return false;
    $('cameraDevice').value = id;
    toast('Основная камера пропала. Продолжаю с другой камерой.', 'info');
    ctl.switchCamera(id, { lost: true }).then(refreshDevices);
    return true;
  };

  // ---- панорама ----
  const panoramaKey = 'daisar-fitness-panorama';
  const setup = mountPanoramaSetup($('panoSetup'), {
    getPanorama: () => source.panorama,
    onChange: cameras => {
      if (ctl.analyzer?.barCalibrated) clearBar(); // камеры сдвинули: прежняя отметка перекладины уже не на месте
      try { localStorage.setItem(panoramaKey, JSON.stringify(cameras)); } catch { /* настройка останется до закрытия страницы */ }
    },
    onToggle: open => {
      $('panoSetupOpen').setAttribute('aria-expanded', String(open));
      ctl.autoStart = !open; // пока камеры настраивают, тренировка сама не начинается
      stage.classList.toggle('adjusting', open);
      if (!open && source.panorama) $('panoSetupOpen').focus();
    },
  });
  setup.attach($('pano'));
  $('panoSetupOpen').addEventListener('click', () => setup.toggle(!setup.open));
  const panoramaSources = () => (panoramaSupported() ? savedCameras.filter(item => isIpSource(item.deviceId)).map(({ deviceId, name }) => ({ id: deviceId, name })) : []);
  function openPanorama() {
    panorama ??= new Panorama({
      canvas: $('pano'), onSize: setAspect, onMove: () => ctl.analyzer?.smoother.reset(), isLocked: () => !!ctl.analyzer?.barCalibrated,
      onStatus: list => { panoramaStatus = list; paintPanorama(); },
    });
    const sources = panoramaSources();
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(panoramaKey) || 'null'); } catch { /* повреждённая настройка: начнём с обычной */ }
    panorama.configure(sources, restoreCameras(saved, sources.map(item => item.id)));
    return panorama;
  }
  function paintPanorama() {
    const on = !!source.panorama, live = panoramaStatus.filter(item => item.live).length;
    $('panoBar').hidden = !on;
    setText('panoState', [`Камер в панораме: ${live} из ${panoramaStatus.length}`, ...panoramaStatus.filter(item => !item.live && item.message).map(item => `${item.name}: ${item.message}`)].join('. '));
  }
  /** Источник сменился: показать видео или панораму. */
  function showSource() {
    const on = !!source.panorama;
    if (!on) setup.toggle(false);
    $('pano').hidden = !on;
    wrap.classList.toggle('panorama', on);
    stage.style.setProperty('--ar', portrait ? 0.75 : 1.5); // пропорции прошлого источника новому не подходят
    paintPanorama();
    setAspect();
  }
  const onPicture = scene => (source.panorama && scene.frame?.lm ? { ...scene, frame: { ...scene.frame, lm: scene.frame.lm.map(point => source.toPicture(point)) } } : scene);

  // ---- показ техники: манекен повторяет упражнение на месте снимка, пока камера выключена ----
  const demoName = variant && variant !== 'crunch' ? variant : def.id === 'abs' ? 'crunch' : def.id;
  let technique = null, techniqueRun = 0;
  const techniqueButton = on => { const button = root.querySelector('[data-act=technique]'); if (!button) return; button.setAttribute('aria-pressed', String(on)); button.querySelector('span').textContent = on ? 'Скрыть технику' : 'Показать технику'; };
  function closeTechnique() { techniqueRun++; if (!technique) return; technique.demo?.dispose(); technique.host.remove(); technique = null; techniqueButton(false); }
  async function openTechnique() {
    const run = ++techniqueRun, host = document.createElement('div');
    host.className = 'as-demo'; host.innerHTML = '<div class="as-demo-view" role="img" aria-label="Манекен показывает правильное движение"></div><p class="as-demo-angle" aria-hidden="true"></p>';
    technique = { host, demo: null }; techniqueButton(true); $('idle').querySelector('.as-scan').after(host);
    try {
      const { mountDemo } = await import('../fitness/demo3d.js'); if (run !== techniqueRun) return;
      const demo = await mountDemo(host.firstElementChild, demoName, { onAngle: (label, value) => { host.lastElementChild.innerHTML = `${label} <b>${value}°</b>`; } });
      if (run !== techniqueRun) demo.dispose(); else { technique.demo = demo; host.classList.add('is-ready'); }
    } catch { if (run === techniqueRun) { closeTechnique(); toast('Браузер не поддерживает 3D. Подсчёт работает как обычно.', 'info'); } }
  }

  // ---- 3D-модель ----
  const calibrationKey = 'daisar-fitness-calibration';
  let calibration = null, model3d = null, model3dError = false, shownPose;
  function applyCalibration(data) {
    calibration = data ? parseCalibration(data) : null;
    ctl.setCalibration(calibration);
    model3d?.setCameras(calibration);
    $('calibDrop').hidden = !calibration;
  }
  $('calibLoad').addEventListener('click', () => $('calibFile').click());
  $('calibFile').addEventListener('change', async event => {
    const [file] = event.target.files;
    event.target.value = '';
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      applyCalibration(data);
      localStorage.setItem(calibrationKey, JSON.stringify(data));
      toast(`Калибровка загружена, камер: ${calibration.size}. Не двигайте камеры.`, 'ok');
    } catch (error) { toast(error instanceof SyntaxError ? 'Это не файл калибровки.' : error.message, 'info'); }
  });
  $('calibDrop').addEventListener('click', () => { localStorage.removeItem(calibrationKey); applyCalibration(null); });
  for (const button of $('space').querySelectorAll('[data-look]')) button.addEventListener('click', () => model3d?.look(button.dataset.look));
  $('spaceSpin').addEventListener('click', event => {
    const on = event.currentTarget.getAttribute('aria-pressed') !== 'true';
    event.currentTarget.setAttribute('aria-pressed', String(on));
    model3d?.spin(on);
  });
  async function openModel3d() {
    model3d = { show() {}, setCameras() {}, look() {}, spin() {}, dispose() {} }; // пока Three.js загружается
    try {
      const { mountModel3d } = await import('../fitness/model3d.js');
      const ready = await mountModel3d($('spaceView'));
      if (disposed) { ready.dispose(); return; }
      model3d = ready; shownPose = undefined;
      model3d.setCameras(calibration);
    } catch { model3dError = true; }
  }
  function paintSpace(s) {
    const open = cameraOn && !s.waiting && s.stage !== 'done';
    if ($('space').hidden === open) $('space').hidden = !open;
    if (!open) return;
    if (!model3d) openModel3d();
    const pose = s.pose3d;
    if (pose !== shownPose) { shownPose = pose; model3d.show(pose); }
    setText('spaceState', model3dError ? 'Браузер не поддерживает 3D. Подсчёт работает как обычно.'
      : pose?.error != null ? `Точная: камер ${pose.cameras.length}, расхождение ${Math.max(1, Math.round(pose.error * 100))} см`
        : source.panorama ? 'Приблизительная. Для точной выберите одну из камер в списке «Источник видео»'
        : calibration ? 'Для точной модели человека должны видеть две камеры' : pose ? 'Приблизительная, по одной камере. Для точной загрузите калибровку' : 'Встаньте в кадр');
  }
  let cameraOn = false, shownNotice = '';
  function syncViews() {
    multi.sync(cameraOn && ctl.camera.deviceId !== PANORAMA_ID ? savedCameras.filter(item => isIpSource(item.deviceId) && item.deviceId !== ctl.camera.deviceId) : []);
  }
  const cameraStorageKey = 'daisar-fitness-cameras';
  let savedCameras = [];
  try {
    const stored = JSON.parse(localStorage.getItem(cameraStorageKey) || '[]');
    if (Array.isArray(stored)) savedCameras = stored.filter(item => typeof item.name === 'string' && typeof item.deviceId === 'string');
  } catch { /* Ignore invalid local preferences. */ }
  /** Опрашивает все IP-камеры сразу и пишет под каждой, что с ней: картинка и качество или причина молчания. */
  async function checkCameras(button) {
    const list = $('savedCameras'), ips = savedCameras.filter(item => isIpSource(item.deviceId)), note = list.querySelector('.as-cam-note'); button.disabled = true; note.textContent = 'Проверяем, это займёт до десяти секунд';
    const results = await Promise.all(ips.map(async item => {
      const card = list.querySelector(`[data-cam="${CSS.escape(item.deviceId)}"]`), line = card?.querySelector('small'); if (line) { card.dataset.state = 'wait'; line.textContent = 'Проверяем…'; }
      const result = await probeBridgeStream(item.deviceId.slice(IP_PREFIX.length));
      if (line?.isConnected) { card.dataset.state = result.ok ? (result.fps < 12 ? 'slow' : 'ok') : 'bad'; line.textContent = result.ok ? `${result.width}×${result.height}, ${result.fps} к/с, картинка через ${(result.ms / 1000).toFixed(1).replace('.', ',')} с` : result.message; }
      return result;
    }));
    if (!button.isConnected) return; button.disabled = false; const silent = results.filter(result => !result.ok), slow = results.filter(result => result.ok && result.fps < 12).length, bridge = silent.some(result => /^Мост/.test(result.message));
    note.textContent = bridge ? 'Сначала запустите мост камер на этом компьютере, потом повторите проверку.'
      : !silent.length ? (slow ? 'Все камеры отвечают, но часть передаёт мало кадров: счёт быстрых движений может ошибаться.' : 'Все камеры работают.')
        : silent.length === results.length && results.length > 1 ? 'Молчат все камеры. Чаще всего дело в коммутаторе: проверьте его питание и кабель к компьютеру.' : `Молчат ${silent.length} из ${results.length}. Проверьте у них питание и кабель, остальные можно использовать.`;
  }
  function renderSavedCameras() {
    syncViews();
    const list = $('savedCameras');
    list.replaceChildren();
    savedCameras.forEach((item, index) => {
      const select = document.createElement('button');
      select.type = 'button'; select.className = 'as-cam-open'; select.dataset.cam = item.deviceId; select.innerHTML = `${icon('camera', 20)}<span><strong>${esc(item.name)}</strong><small>${isIpSource(item.deviceId) ? 'IP-камера' : 'Камера устройства'}</small></span>`;
      select.addEventListener('click', async () => {
        if (!Array.from($('cameraDevice').options).some(option => option.value === item.deviceId)) {
          toast('Источник не найден. Проверьте подключение камеры и обновите список.', 'info');
          return;
        }
        $('cameraDevice').value = item.deviceId;
        $('cameraDevice').dispatchEvent(new Event('change'));
      });
      const remove = document.createElement('button');
      remove.type = 'button'; remove.className = 'btn sm icon ghost'; remove.innerHTML = icon('trash-2', 18);
      remove.setAttribute('aria-label', 'Удалить ' + item.name);
      remove.addEventListener('click', () => {
        savedCameras.splice(index, 1);
        localStorage.setItem(cameraStorageKey, JSON.stringify(savedCameras));
        camerasChanged();
      });
      const row = document.createElement('div'); row.className = 'as-cam'; row.append(select, remove); list.append(row);
    });
    if (savedCameras.some(item => isIpSource(item.deviceId))) {
      const row = document.createElement('div'), check = document.createElement('button'), note = document.createElement('span'); row.className = 'as-cam-check'; note.className = 'as-cam-note'; note.setAttribute('role', 'status');
      check.type = 'button'; check.className = 'btn sm'; check.innerHTML = `${icon('activity', 16)} Проверить IP-камеры`; check.addEventListener('click', () => checkCameras(check)); row.append(check, note); list.append(row);
    }
  }
  /** Список камер изменился: открытая панорама сразу подключает новую камеру или отпускает убранную. */
  function camerasChanged() {
    renderSavedCameras();
    const enough = panoramaSources().length > 1, chosen = ctl.camera.deviceId === PANORAMA_ID;
    if (chosen && !enough) { if (ctl.camera.active) ctl.disableCamera(); ctl.camera.deviceId = null; }
    else if (chosen && source.panorama) { setup.toggle(false); openPanorama(); }
    else if (enough && !ctl.camera.active) ctl.camera.deviceId = PANORAMA_ID;
    refreshDevices();
  }
  async function refreshDevices() {
    const select = $('cameraDevice');
    const selected = ctl.camera.deviceId || select.value;
    try {
      const devices = await ctl.camera.devices();
      select.replaceChildren(new Option('Камера устройства', ''));
      devices.forEach((device, index) => select.add(new Option(device.label || `Камера ${index + 1}`, device.deviceId)));
    } catch { select.replaceChildren(new Option('Камера устройства', '')); }
    const count = panoramaSources().length;
    if (count > 1) select.add(new Option(`Панорама: все IP-камеры (${count})`, PANORAMA_ID), 0);
    savedCameras.filter(item => isIpSource(item.deviceId)).forEach(item => select.add(new Option(`${item.name} (IP)`, item.deviceId)));
    select.value = Array.from(select.options).some(option => option.value === selected) ? selected : '';
  }
  $('refreshDevices').addEventListener('click', refreshDevices);
  $('saveCamera').addEventListener('click', () => {
    const name = $('cameraName').value.trim();
    const streamName = $('ipStream').value.trim();
    if (streamName && !isStreamName(streamName)) {
      toast('Имя потока: латинские буквы, цифры, дефис и подчёркивание.', 'info');
      return;
    }
    const deviceId = streamName ? IP_PREFIX + streamName : $('cameraDevice').value;
    if (!name || !deviceId) {
      toast('Укажите название и выберите камеру или впишите имя потока.', 'info');
      return;
    }
    const existing = savedCameras.findIndex(item => item.deviceId === deviceId);
    if (existing >= 0) savedCameras[existing].name = name;
    else savedCameras.push({ name, deviceId });
    localStorage.setItem(cameraStorageKey, JSON.stringify(savedCameras));
    $('cameraName').value = '';
    $('ipStream').value = '';
    camerasChanged();
  });
  $('cameraDevice').addEventListener('change', async event => {
    const selected = event.target.value;
    ctl.camera.deviceId = selected || null;
    if (ctl.camera.active) await ctl.switchCamera(selected);
    await refreshDevices();
  });
  navigator.mediaDevices?.addEventListener?.('devicechange', refreshDevices);
  if (panoramaSources().length > 1) ctl.camera.deviceId = PANORAMA_ID;
  renderSavedCameras();
  refreshDevices();
  const liveDetail = mountLiveDetail($('liveDetail'), () => source.picture(), { alive, getFrame: () => ctl.frameForDetail(), isMirrored: () => ctl.camera.mirrored });
  ctl.coach.setEnabled(prefs.sound !== false);
  ctl.showSkeleton = prefs.skeleton !== false;
  ctl.selectExercise(def.id, { variant, mode, goal });
  try { applyCalibration(JSON.parse(localStorage.getItem(calibrationKey) || 'null')); } catch { /* повреждённая калибровка не мешает тренировке */ }

  // ---- размеры ----
  function displayedVideo() {
    return videoRect(source.videoWidth, source.videoHeight, video.clientWidth, video.clientHeight, frameFit);
  }
  function fit() {
    frameFit = getComputedStyle(video).objectFit;
    renderer.resize(video.clientWidth, video.clientHeight);
    paintBar();
  }
  function setAspect() {
    if (!source.videoWidth || !source.videoHeight) return;
    if (barFrameSize && barFrameSize !== cameraFrameSize()) clearBar();
    stage.style.setProperty('--ar', (source.videoWidth / source.videoHeight).toFixed(4));
    requestAnimationFrame(fit);
  }

  function orientationChanged() {
    clearBar();
    setAspect();
    ctl.invalidatePose('Положение экрана изменилось. Снова займите исходную позу.');
  }

  // ---- рисование интерфейса ----
  function setText(id, t) { const el = $(id); if (el && el.textContent !== t) el.textContent = t; }
  function lvlClass(l) { return l === 'ok' ? 'green' : l === 'error' ? 'red' : l === 'warn' ? 'gold' : 'blue'; }
  function renderCtrl(s) {
    const sec = `<div class="fit-sec"><button class="btn ghost sm" data-act="switch" ${s.cameraActive && !s.enabling && !s.loading ? '' : 'disabled'}>${icon('refresh-cw', 15)} <span>Переключить камеру</span></button>
      <button class="btn ghost sm" data-act="sound">${icon(s.sound ? 'volume-2' : 'volume-x', 15)} <span>Звук ${s.sound ? 'ВКЛ' : 'ВЫКЛ'}</span></button>
      <button class="btn ghost sm" data-act="skeleton">${icon(s.showSkeleton ? 'eye' : 'eye-off', 15)} <span>${s.showSkeleton ? 'Скрыть скелет' : 'Показать скелет'}</span></button>
      <button class="btn ghost sm" data-act="fs">${icon(isFs() ? 'minimize' : 'maximize', 15)} <span>${isFs() ? 'Свернуть' : 'На весь экран'}</span></button></div>`;
    let main = '';
    if (s.stage === 'preview' && s.cameraActive) {
      main = `<div class="fit-auto"><div class="fit-auto-t" id="autoTxt" role="status">Встаньте в кадр: тренировка начнётся сама</div><div class="progress"><i id="autoBar" style="width:0%"></i></div></div><button class="btn ghost" data-act="camoff">${icon('camera-off', 16)} Выключить</button>`;
      if (def.id === 'pullups') main += `<button type="button" class="btn ghost" data-act="bar" id="bBar" aria-pressed="false" disabled>${icon('flag', 15)} <span>Отметить перекладину</span></button>
        <button type="button" class="btn ghost" data-act="barclear" id="bBarClear" hidden>Сбросить отметку</button>`;
    }
    else if (s.stage === 'rest') main = `<button class="btn primary lg" data-act="skiprest">${icon('play', 18)} Начать сейчас</button><button class="btn" data-act="morerest">${icon('plus', 16)} 15 секунд</button><button class="btn ghost" data-act="finish">${icon('flag', 16)} Завершить тренировку</button>`;
    else if (s.stage === 'running' && moreSets()) main = `<button class="btn lg" data-act="pause">${icon('pause', 18)} Пауза</button><button class="btn primary" data-act="endset">${icon('check', 16)} Закончить подход</button><button class="btn ghost" data-act="finish">${icon('flag', 16)} Завершить тренировку</button>`;
    else if (s.stage === 'running') main = `<button class="btn lg" data-act="pause">${icon('pause', 18)} Пауза</button><button class="btn primary" data-act="finish">${icon('flag', 16)} Завершить</button><button class="btn ghost" data-act="reset">${icon('rotate-ccw', 16)} Сбросить</button>`;
    else if (s.stage === 'paused') main = `<button class="btn primary lg" data-act="resume">${icon('play', 18)} Продолжить</button><button class="btn" data-act="finish">${icon('flag', 16)} Завершить</button><button class="btn ghost" data-act="reset">${icon('rotate-ccw', 16)} Сбросить</button>`;
    else if (s.stage === 'done') main = `${lastSummary ? '<button class="btn primary" data-act="summary">Итоги тренировки</button>' : ''}<button class="btn lg" data-act="again">${icon('rotate-ccw', 18)} Новая тренировка</button>`;
    if (s.cameraIssue && s.cameraActive) main += '<button class="btn" data-act="retrycam">Перезапустить камеру</button>';
    if (s.stats?.degraded && s.activeModel && s.activeModel !== 'lite') {
      main += '<button class="btn" data-act="lighter">Выбрать лёгкую модель</button>';
    }
    ctrl.innerHTML = `<div class="fit-main-btns">${main}</div>${sec}`;
  }
  function isFs() { return !!document.fullscreenElement || fsFallback; }

  function paint(s) {
    if (disposed) return;
    if (!root.isConnected) { cleanup(); return; }
    cameraOn = !!(s.cameraActive || s.enabling);
    syncViews();
    multi.showStatus(s.views || []);
    paintSpace(s);
    const stg = s.stage + (s.cameraIssue || '') + (s.loading || '') + (s.enabling ? '+e' : '') + (s.cameraActive ? '+c' : '') + (s.sound ? 's' : '') + (s.showSkeleton ? 'k' : '') + (isFs() ? 'f' : '') + (s.stats?.degraded && s.activeModel !== 'lite' ? 'l' : '');
    if (ui.stage !== stg) { ui.stage = stg; renderCtrl(s); }
    const cam = s.cameraActive;
    liveDetail.update(cam && !s.enabling && !s.loading && !s.cameraIssue && s.stage !== 'done');
    if ((barCursor && (!ctl.barEditing || s.cameraIssue || s.loading)) || (wasCameraActive && !cam)) {
      if (!cam) barFrameSize = null;
      endBarEditing();
    }
    wasCameraActive = cam;
    video.style.transform = ctl.camera.mirrored ? 'scaleX(-1)' : '';
    $('idle').hidden = cam || s.stage === 'done';
    if ($('idle').hidden) closeTechnique();
    let cameraState = 'Камера выключена';
    let stateKind = 'idle';
    if (!secure) { cameraState = 'Нужен HTTPS'; stateKind = 'warn'; }
    else if (s.enabling) cameraState = s.waiting ? 'Жду камеры' : 'Подключение камеры';
    else if (s.cameraIssue) { cameraState = 'Кадры не поступают'; stateKind = 'warn'; }
    else if (cam) { cameraState = 'Камера включена'; stateKind = 'live'; }
    else if (s.error) { cameraState = 'Камера недоступна'; stateKind = 'warn'; }
    setText('cameraStatus', cameraState);
    $('cameraStatus').dataset.state = stateKind;
    const idleButton = $('idleCamera');
    idleButton.dataset.act = s.enabling ? 'camoff' : 'cam';
    const idleLabel = s.enabling ? 'Отменить запрос камеры' : 'Включить камеру';
    if (idleButton.textContent.trim() !== idleLabel) idleButton.innerHTML = icon('camera', 18) + ' ' + idleLabel;
    setText('idleHint', secure ? (s.suspension || def.camera) : 'Откройте страницу по HTTPS или на localhost, чтобы дать доступ к камере.');
    $('done').hidden = s.stage !== 'done';
    stage.classList.toggle('on', cam);
    $('loading').classList.toggle('hidden', !s.loading);
    if (s.loading) setText('loadTxt', s.loading);
    const errBox = $('err');
    const notice = s.error ? `${icon('circle-x', 18)}<span>${esc(s.error.message)} <a href="#/prep/sport">Подготовка без камеры</a></span>`
      : s.waiting ? `${icon('refresh-cw', 18)}<span>${esc(s.waiting)} Подключусь сам, как только камеры ответят.</span>` : '';
    if (shownNotice !== notice) {
      shownNotice = notice; errBox.innerHTML = notice;
      errBox.classList.toggle('hidden', !notice); errBox.classList.toggle('err', !s.waiting); errBox.classList.toggle('info', !!s.waiting);
    }
    const resting = s.stage === 'rest';
    const locked = s.stage === 'running' || s.stage === 'paused' || resting || series.started;
    const setupLocked = locked || !!barCursor || (s.stage === 'done' && !!lastSummary);
    $('setup').classList.toggle('locked', setupLocked);
    $('setup').inert = setupLocked;
    const hintMode = $('modeHint'); const mh = mode === 'strict' ? 'Строгий: больше амплитуда, дольше удержание, меньше прощается. Подходит для зачётных повторений.' : mode === 'free' ? 'Свободный: считает каждый повтор и отмечает неполные. Не идёт в рекорды и нормативы.' : 'Стандартный: допускает естественный разброс движений.';
    if (hintMode.textContent !== mh) hintMode.textContent = mh;

    const sess = s.session; const reps = sess?.reps ?? 0;
    setText('hWhat', resting ? 'Отдых' : 'Факт');
    setText('hCount', resting ? String(series.restLeft) : amount(def.id, reps));
    $('hud').classList.toggle('is-rest', resting);
    paintSets(s, reps); paintMarks(resting ? 0 : reps);
    setText('hGoal', goalText(sess?.goal || goal));
    if (ui.beatReps !== reps) { // линия до цели растёт, засчитанное повторение отзывается на табло
      const hud = $('hud'), share = Math.min(1, reps / (sess?.goal || goal || 1)), up = ui.beatReps != null && reps > ui.beatReps && !isSec(def.id);
      ui.beatReps = reps; hud.style.setProperty('--share', share); hud.classList.toggle('is-goal', share >= 1);
      if (up) { hud.classList.remove('is-beat'); void hud.offsetWidth; hud.classList.add('is-beat'); }
    }
    setText('hTimer', formatTime(sess?.elapsedMs || 0));

    // фаза и статус
    const res = s.result; let phase = 'Подготовка', track = '', lvl = 'blue';
    if (s.stage === 'preview') {
      const rd = s.readiness; phase = s.calibrating ? 'Пробное движение' : 'Подготовка';
      track = s.calibrating ? 'Выполните одно полное движение' : rd ? rd.message : 'Определяю положение…'; lvl = s.calibrating ? 'gold' : rd ? (rd.ready ? 'ok' : 'warn') : 'info';
    } else if (s.stage === 'done') { phase = 'Тренировка завершена'; track = ''; lvl = 'ok'; }
    else if (resting) { phase = `Дальше подход ${series.number} из ${series.sets}`; track = cam ? '' : 'Камера выключена. Включите её до начала подхода.'; lvl = cam ? 'ok' : 'warn'; }
    else if (res) {
      phase = s.stage === 'paused' ? 'Пауза' : (PHASE_RU[res.phase] || res.phase); track = res.hint && res.status !== 'active' && res.status !== 'ready' ? res.hint : (STATUS_RU[res.status] || '');
      lvl = res.quality === 'ok' ? 'ok' : res.quality === 'bad' || res.quality === 'lost' ? 'error' : res.quality === 'warn' ? 'warn' : 'info';
    } else if (s.stage === 'running' || s.stage === 'paused') { phase = s.stage === 'paused' ? 'Пауза' : 'Ожидание кадра'; }
    if (s.suspension && ['running', 'paused'].includes(s.stage)) {
      phase = 'Пауза измерения'; track = s.suspension; lvl = 'warn';
    }
    if (s.cameraIssue && s.stage === 'preview') { track = s.cameraIssue; lvl = 'warn'; }
    const reached = sess?.goalReached && s.stage === 'running' && !moreSets();
    if (reached && !s.suspension) { phase = 'Цель достигнута'; track ||= 'Можно продолжать, счёт идёт дальше.'; lvl = 'ok'; }
    if (s.idleLeft !== null && s.idleLeft <= 6000 && s.stage === 'running') { phase = `Подход закончится через ${Math.ceil(s.idleLeft / 1000)} с`; track = 'Вернитесь в исходное положение, чтобы продолжить.'; lvl = 'warn'; }
    if (ui.phase !== phase) { ui.phase = phase; setText('hPhase', phase); }
    const trKey = track + lvl;
    if (ui.track !== trKey) { ui.track = trKey; const t = $('hTrack'); t.textContent = track; t.dataset.kind = lvl; t.hidden = !track; }
    const msg = s.suspension || !['preview', 'running', 'paused'].includes(s.stage) ? null : res?.message; const mKey = msg ? msg.text + msg.level : '';
    if (ui.msg !== mKey) { ui.msg = mKey; const m = $('hMsg'); m.textContent = msg?.text || ''; m.className = `hud-msg ${msg ? lvlClass(msg.level) : ''}`; m.hidden = !msg; }

    // проверка камеры
    const rd = s.readiness; const sig = s.cameraIssue || (s.stage === 'preview' && rd ? rd.items.map(i => i.id + i.ok).join() + rd.message : s.stage);
    if (ui.readySig !== sig) {
      ui.readySig = sig; const list = $('readyList');
      if (s.cameraIssue) list.textContent = s.cameraIssue + ' Перезапустите камеру или проверьте подключение.';
      else if (s.stage === 'preview' && rd) list.innerHTML = `<div class="${rd.ready ? 'fit-ready' : 'fit-notready'}">${esc(rd.message)}</div>${rd.items.length ? `<ul class="fit-rd" aria-label="Видимость частей тела">${rd.items.map(i => `<li class="rd"><span>${esc(i.label)}</span><span class="${i.ok ? 'ok' : 'bad'}">${i.ok ? 'В кадре' : 'Не видно'}</span></li>`).join('')}</ul>` : ''}`;
      else if (s.stage === 'preview') list.textContent = 'Определяю положение тела…';
      else list.textContent = cam ? 'Камера включена.' : 'Включите камеру, чтобы проверить ракурс.';
    }
    if (s.stage === 'preview') {
      const ap = Math.round((s.autoProgress || 0) * 100);
      const bar = $('autoBar'); if (bar && bar.style.width !== ap + '%') bar.style.width = ap + '%';
      setText('autoTxt', s.cameraIssue || (s.loading ? s.loading : barCursor ? barInstruction() : s.calibrating ? 'Выполните одно полное движение' : rd ? (!rd.ready ? rd.message : ctl.autoStart ? 'Тело найдено. Не двигайтесь, сейчас начнём…' : 'Тело найдено. Закройте настройку камер, чтобы начать.') : 'Определяю положение тела…'));
    }
    const canEditBar = s.stage === 'preview' && cam && !s.enabling && !s.cameraIssue && !s.loading && !s.calibrating;
    const bc = $('bCalib'); if (bc) { bc.disabled = !(s.stage === 'preview' && cam && !s.enabling && !s.cameraIssue) || !!barCursor; bc.innerHTML = s.calibrating ? `${icon('check', 15)} Готово — применить` : `${icon('target', 15)} Пробное движение`; }
    const bb = $('bBar');
    if (bb) {
      bb.disabled = !canEditBar || !source.videoWidth || !source.videoHeight;
      bb.setAttribute('aria-pressed', String(!!barCursor));
      const label = barCursor ? 'Отменить разметку' : ctl.analyzer.barCalibrated ? 'Изменить отметку' : 'Отметить перекладину';
      if (bb.querySelector('span').textContent !== label) bb.querySelector('span').textContent = label;
      $('bBarClear').hidden = !canEditBar || !!barCursor || !ctl.analyzer.barCalibrated;
    }
    for (const b of $('modelSeg').querySelectorAll('button')) b.disabled = !!s.loading || locked || !!barCursor;
    const requested = ctl.model;
    const fallback = requested !== 'auto' && requested !== s.activeModel;
    const perf = s.cameraActive && s.activeModel ? [
      `${fallback ? 'Резервная модель' : 'Активная модель'}: ${MODEL_LABELS[s.activeModel]}`,
      s.stats?.fps ? `${s.stats.fps} кадр/с` : '',
      s.stats?.degraded ? 'Устройство не успевает обрабатывать все кадры' : '',
    ].filter(Boolean).join(' · ') : '';
    setText('perf', perf);

    // цель подхода достигнута: впереди отдых; в последнем подходе счёт идёт дальше, пока человек не остановится
    if (sess?.goalReached && !ui.goalShown && s.stage === 'running') { ui.goalShown = true; if (moreSets()) setTimeout(() => { if (!disposed && ctl.stage === 'running') endSet(); }, 0); }
  }

  // ---- подходы и отдых ----
  function moreSets() { return series.number < series.sets; }
  function paintSets(s, reps) {
    const list = $('hSets'), sig = `${series.sets}|${series.results.map(set => set.reps)}|${s.stage}|${reps}`;
    if (ui.sets === sig) return;
    ui.sets = sig; list.hidden = series.sets < 2;
    list.innerHTML = Array.from({ length: series.sets }, (_, i) => {
      const done = series.results[i], now = !done && i === series.results.length && s.stage !== 'done';
      return `<li class="${done ? 'is-done' : now ? 'is-now' : ''}"><span class="sr">Подход ${i + 1}: </span>${done ? done.reps : now && ['running', 'paused'].includes(s.stage) ? reps : '–'}</li>`;
    }).join('');
  }
  function paintMarks(reps) {
    for (const item of $('hMarks').children) item.classList.toggle('is-on', reps >= Number(item.dataset.v));
  }
  function paintSetup() {
    root.querySelectorAll('#setsSeg button').forEach(b => { const on = Number(b.dataset.v) === series.sets; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); });
    root.querySelectorAll('#restSeg button').forEach(b => { const on = Number(b.dataset.v) === series.rest; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); });
    $('restGroup').hidden = series.sets < 2;
    setText('setsHint', series.sets < 2 ? 'Счёт идёт и после цели. Когда вы закончите и уйдёте из исходного положения, тренировка завершится сама.' : 'Подход заканчивается сам: по цели или когда вы уйдёте из исходного положения. Потом начнётся отдых, о его конце скажет голос.');
  }
  let restTimer = null;
  function stopRest() { clearInterval(restTimer); restTimer = null; series.skip(); }
  function startRest() {
    clearInterval(restTimer);
    restTimer = setInterval(() => {
      const event = series.tick();
      if (event === 'warn') ctl.coach.say('Десять секунд. Приготовьтесь', { priority: 4 });
      if (event === 'go') { nextSet(); return; }
      ctl.emit();
    }, 250);
  }
  function nextSet() {
    stopRest();
    ui.goalShown = false; ui.stage = null;
    ctl.nextSet();
    if (ctl.coach.enabled) beep();
    ctl.coach.say(`Подход ${numberWord(series.number)}. Займите исходное положение`, { priority: 4 });
  }
  /** Подход закончен: по цели, кнопкой или потому, что человек ушёл (at — когда). */
  function endSet(at) {
    if (!moreSets()) { finish(at); return; }
    const set = ctl.endSet(at);
    if (!set) return;
    ui.stage = null;
    series.add({ ...set, origin: 'live' });
    ctl.coach.say(`Подход закончен: ${numberWord(set.reps)}. Отдых ${series.rest} ${plural(series.rest, 'секунда', 'секунды', 'секунд')}`, { priority: 4 });
    startRest();
    ctl.emit();
  }

  function finish(at) {
    const resting = ctl.stage === 'rest', set = resting ? null : ctl.finish(at);
    if (!resting && !set) return;
    if (set && (set.reps || !series.started)) series.add({ ...set, origin: 'live' });
    stopRest();
    if (resting) ctl.stopResting();
    const results = series.results.filter(item => item.reps || series.results.length === 1), key = results.length > 1 ? crypto.randomUUID() : null;
    if (key) results.forEach((item, index) => { item.set_key = key; item.set_no = index + 1; });
    lastSummary = { ...results[0], sets: results, reps: results.reduce((sum, item) => sum + item.reps, 0), best: results.reduce((a, b) => (b.reps > a.reps ? b : a)), before: bestBefore() };
    ui.stage = null;
    ctl.interruptCamera();
    releaseWake(); ui.goalShown = false;
    if (lastSummary.reps) ctl.coach.say(`Тренировка закончена. Засчитано ${numberWord(lastSummary.reps)}`, { priority: 4 });
    showSummary(lastSummary);
  }
  ctl.onSetEnd = at => { if (!disposed) endSet(at); };

  // ---- прошлые результаты и нормативы ----
  let history = [], marks = [];
  loadHistory(state.me.id).then(items => { history = items; }).catch(() => {});
  const bestBefore = () => history.filter(w => w.exercise === def.id && (w.variant ?? null) === (curVariant ?? null)).reduce((best, w) => Math.max(best, w.reps), 0);
  if (def.normId) get('/api/fitcard').then(({ card }) => {
    if (disposed) return;
    marks = card.items.find(item => item.id === def.normId)?.marks ?? [];
    if (!marks.length) return;
    $('hMarks').innerHTML = marks.map(mark => `<li data-v="${mark.value}"><b>${mark.value}</b> ${esc(GRADE_SHORT[mark.grade] ?? mark.grade)}</li>`).join('');
    $('hMarks').hidden = false;
    $('normGoals').innerHTML = `<span>По нормативу:</span>${marks.map(mark => `<button type="button" data-act="goal" data-v="${mark.value}">${mark.value} <small>${esc(mark.grade.toLowerCase())}</small></button>`).join('')}`;
    $('normGoals').hidden = false;
    setGoal(goal, false);
  }).catch(() => { /* нормативы — подсказка, без них тренировка работает */ });

  function gradeLine(reps) {
    if (!marks.length || !reps || mode === 'free') return '';
    const got = marks.filter(mark => reps >= mark.value).at(-1), next = marks.find(mark => reps < mark.value);
    return `<p class="as-grade-line">${got ? `По нормативу это «${esc(got.grade.toLowerCase())}».` : 'До зачёта по нормативу пока не хватает.'}${next ? ` До оценки «${esc(next.grade.toLowerCase())}» осталось ${next.value - reps}${isSec(def.id) ? ' с' : ''}.` : ''}</p>`;
  }

  function showSummary(sum) {
    const many = sum.sets.length > 1, canNorm = def.normId && sum.best.reps > 0, top = Math.max(1, ...sum.sets.map(set => set.reps));
    const misses = explainMisses(def.id, mergeMisses(sum.sets)), missed = sum.sets.reduce((n, set) => n + set.attempts, 0), seconds = sum.sets.reduce((n, set) => n + set.duration_sec, 0);
    const tempos = sum.sets.map(set => set.tempo_ms).filter(Boolean), tempo = tempos.length ? (tempos.reduce((a, b) => a + b, 0) / tempos.length / 1000).toFixed(1).replace('.', ',') : null;
    const stats = sum.sets.map(set => set.vision_stats).filter(Boolean), add = key => stats.reduce((n, item) => n + item[key], 0);
    const extra = !stats.length ? null : def.id === 'rope' ? [['Лучшая серия', Math.max(...stats.map(item => item.longest))], ['Темп в минуту', Math.round(add('pace') / stats.length) || '—']] : [['Левая нога', add('left')], ['Правая нога', add('right')]];
    const free = sum.mode === 'free', record = !free && sum.best.reps > sum.before && sum.before > 0, first = !free && !sum.before && sum.best.reps > 0;
    modal({
      title: 'Тренировка завершена',
      html: `<div class="as-summary"><span class="as-glyph as-summary-mark ${record ? 'is-record' : ''}" aria-hidden="true">${icon(record ? 'trophy' : 'check', 34)}</span><div class="fit-big">${amount(def.id, sum.reps)}</div><div class="muted">${esc(def.title)}${sum.variant ? ` (${esc(VARIANT_RU[sum.variant].toLowerCase())})` : ''}${many ? `, ${sum.sets.length} ${plural(sum.sets.length, 'подход', 'подхода', 'подходов')}` : ''}</div>
          ${record ? `<p class="as-record">Новый личный рекорд: ${amount(def.id, sum.best.reps)}. Прежний — ${amount(def.id, sum.before)}.</p>` : first ? '<p class="as-record">Первый результат в этом упражнении.' + (def.oneMode || def.id === 'dips' ? '' : ' План недели подстроится под него.') + '</p>' : ''}${gradeLine(sum.best.reps)}</div>
        ${many ? `<ol class="as-set-bars" aria-label="Повторы по подходам">${sum.sets.map((set, i) => `<li style="--h:${(set.reps / top).toFixed(3)}"><b>${set.reps}</b><i aria-hidden="true"></i><span>${i + 1}<span class="sr"> подход</span></span></li>`).join('')}</ol>` : ''}
        <div class="fit-sum mt12"><div><span class="muted">Время работы</span><b>${duration(seconds)}</b></div>${extra ? extra.map(([label, value]) => `<div><span class="muted">${label}</span><b>${value}</b></div>`).join('') : tempo ? `<div><span class="muted">На один повтор</span><b>${tempo} с</b></div>` : `<div><span class="muted">Режим</span><b>${esc(MODES[sum.mode])}</b></div>`}
        <div><span class="muted">Цель подхода</span><b>${sum.goal ? amount(def.id, sum.goal) : '—'}</b></div><div><span class="muted">Не засчитано</span><b>${isSec(def.id) ? '—' : missed}</b></div></div>
        ${misses.length ? `<div class="as-misses"><h3>${isSec(def.id) ? 'Почему попытка закончилась' : free ? 'Засчитаны, но неполные' : 'Почему не засчитано'}</h3><ul>${misses.map(miss => `<li>${isSec(def.id) ? '' : `<b>${miss.count}</b>`}<span><strong>${esc(miss.title)}</strong><small>${esc(miss.advice)}</small></span></li>`).join('')}</ul></div>` : ''}
        ${canNorm ? `<div class="lbl mt12">Что сделать с результатом</div><div class="fit-choice" id="rec">
          <label><input type="radio" name="rec" value="history" checked><span><b>Только в историю тренировок</b><small>Физическая карта не изменится</small></span></label>
          <label><input type="radio" name="rec" value="card"><span><b>Записать в Физическую карту</b><small>${many ? 'Лучший подход: ' : ''}${amount(def.id, sum.best.reps)} по нормативу «${esc(def.title)}», шкала «Спорт» в профиле обновится. Отметка: «по камере»</small></span></label>
          <label class="${sum.mode === 'strict' ? '' : 'off'}"><input type="radio" name="rec" value="credit" ${sum.mode === 'strict' ? '' : 'disabled'}><span><b>Отправить на зачёт инструктору</b><small>${sum.mode === 'strict' ? 'Руководитель или кадровая служба подтвердит результат — тогда он станет «подтверждённым»' : 'Зачёт возможен только после тренировки в строгом режиме'}</small></span></label></div>` : ''}
        <p class="tiny muted mt12">Сохраняются только итоги. Видео и изображения не записываются.</p>`,
      buttons: [{ label: 'Не сохранять', cls: 'ghost', onClick: () => { lastSummary = null; ui.stage = null; ctl.emit(); } }, { label: 'Сохранить', cls: 'primary', onClick: async ({ body }) => {
        try {
          const choice = body.querySelector('input[name=rec]:checked')?.value || 'history';
          const { workout, local } = await store(sum);
          let extra = '';
          if (canNorm && choice !== 'history') {
            if (local) { toast('Тренировка сохранена на устройстве. Вернитесь к итогам, когда появится связь, чтобы отправить результат в карту.', 'info'); return; }
            const rec = await post('/api/fitcard/record', { workout_id: workout.id, credit: choice === 'credit' });
            extra = rec.status === 'pending' ? ' и отправлена на зачёт' : ` и записана в карту (шкала «Спорт»: ${rec.before}% → ${rec.after}%)`;
          }
          toast(local ? 'Нет связи: тренировка сохранена на устройстве и отправится позже' : `Тренировка сохранена${extra}`, 'ok');
          lastSummary = null; ui.stage = null; ctl.emit();
          if (extra) setTimeout(() => { location.hash = '#/fitcard'; }, 600);
        } catch (e) { toast(e.message || 'Не удалось сохранить', 'err'); return false; }
      } }],
    });
  }
  /** Каждый подход — отдельная запись с общим ключом. Повторный вызов ничего не задвоит: у каждого подхода свой номер отправки. */
  async function store(sum) {
    let best = null, local = false;
    for (const set of sum.sets) {
      const { saved, workout } = await saveWorkout(state.me.id, set);
      if (saved !== 'server') local = true;
      if (set === sum.best) best = workout;
      history.unshift({ ...set, id: workout.id });
    }
    return { workout: best, local };
  }

  // ---- действия ----
  function savePref(patch) { Object.assign(prefs, patch); savePrefs(prefs); }
  async function acquireWake() { try { wake = await navigator.wakeLock?.request('screen'); } catch { wake = null; } }
  function releaseWake() { try { wake?.release?.(); } catch { /* */ } wake = null; }
  let curVariant = variant;
  function reselect() {
    ctl.selectExercise(def.id, { variant: curVariant, mode, goal, barY: ctl.analyzer?.barY, barLine: ctl.analyzer?.barLine });
    ui.goalShown = false;
  }

  actions(root, {
    cam: async () => { ui.stage = null; await ctl.enableCamera(); onVis(); if (ctl.camera.active) acquireWake(); await refreshDevices(); },
    technique: () => (technique ? closeTechnique() : openTechnique()),
    camoff: () => { releaseWake(); ctl.disableCamera(); },
    retrycam: () => { ctl.disableCamera(); return ctl.enableCamera(); },
    pause: () => ctl.pause(),
    resume: () => ctl.resume(),
    finish: async () => {
      if (ctl.stage === 'running' && !series.started && !ctl.session.reps && !(await confirmDialog('Засчитанных повторов пока нет.', { title: 'Завершить тренировку?', okLabel: 'Завершить' }))) return;
      finish();
    },
    endset: () => { if (ctl.session.reps) endSet(); else toast('В этом подходе ещё нет засчитанных повторов.', 'info'); },
    skiprest: () => nextSet(),
    morerest: () => { series.extend(15); ctl.emit(); },
    sets: b => { series.sets = Number(b.dataset.v); savePref({ [`sets_${def.id}`]: series.sets }); paintSetup(); ctl.emit(); },
    rest: b => { series.rest = Number(b.dataset.v); savePref({ rest: series.rest }); paintSetup(); },
    reset: async () => { if (ctl.session.reps > 0 && !(await confirmDialog('Счётчик и таймер обнулятся, результат не сохранится.', { title: 'Сбросить тренировку?', okLabel: 'Сбросить', danger: true }))) return; ctl.reset(); ui.goalShown = false; },
    summary: () => { if (lastSummary) showSummary(lastSummary); },
    again: async () => {
      if (lastSummary && !(await confirmDialog('Начать новую тренировку без сохранения предыдущей?', { okLabel: 'Начать' }))) return;
      lastSummary = null; series.reset(); stopRest(); reselect(); ctl.reset();
    },
    switch: async () => { await ctl.switchCamera(); await refreshDevices(); },
    sound: () => { ctl.setSound(!ctl.coach.enabled); savePref({ sound: ctl.coach.enabled }); },
    skeleton: () => { ctl.setSkeleton(!ctl.showSkeleton); savePref({ skeleton: ctl.showSkeleton }); },
    fs: () => toggleFs(),
    variant: (b) => { curVariant = b.dataset.v; $('cameraSetup').href = cameraSetup(curVariant); savePref({ [`variant_${def.id}`]: curVariant }); root.querySelectorAll('#variantSeg button').forEach(x => x.classList.toggle('on', x === b)); reselect(); ctl.emit(); },
    mode: (b) => { mode = b.dataset.v; savePref({ mode }); root.querySelectorAll('#modeSeg button').forEach(x => x.classList.toggle('on', x === b)); reselect(); ctl.emit(); },
    goal: (b) => setGoal(Number(b.dataset.v)),
    lighter: async () => {
      if (await ctl.setModel('lite')) {
        savePref({ model: 'lite' });
        root.querySelectorAll('#modelSeg button').forEach(button => {
          const selected = button.dataset.v === 'lite';
          button.classList.toggle('on', selected);
          button.setAttribute('aria-pressed', String(selected));
        });
      }
    },
    model: async (b) => {
      const m = b.dataset.v;
      if (!(await ctl.setModel(m)) || disposed) return;
      savePref({ model: m });
      root.querySelectorAll('#modelSeg button').forEach(x => {
        x.classList.toggle('on', x === b);
        x.setAttribute('aria-pressed', String(x === b));
      });
    },
    calib: () => {
      if (!ctl.analyzer.calibrating) { ctl.startCalibration(); toast('Выполните одно полное повторение — оно не попадёт в счёт', 'info'); return; }
      const r = ctl.finishCalibration(); toast(r.applied ? 'Диапазон движения откалиброван' : (r.reason || 'Калибровка не применена'), r.applied ? 'ok' : 'info');
    },
    bar: () => {
      if (barCursor) return endBarEditing({ restoreFocus: true, emit: true });
      if (!source.videoWidth || !source.videoHeight || !ctl.setBarEditing(true)) return;
      barCursor = { x: 0.5 + (ctl.camera.mirrored ? 1 : -1) * barHalf(), y: 0.25 };
      barFrameSize = cameraFrameSize();
      stage.classList.add('picking');
      stage.setAttribute('tabindex', '0');
      stage.setAttribute('role', 'region');
      stage.setAttribute('aria-label', 'Разметка перекладины');
      stage.setAttribute('aria-describedby', 'autoTxt toolHint');
      paintBar();
      ctl.emit();
      stage.focus();
    },
    barclear: () => { clearBar(); ctl.emit(); $('bBar').focus(); },
  });

  function setGoal(g, keep = true) {
    if (!Number.isFinite(g) || g < 1) return;
    goal = Math.min(Math.round(g), 1000); if (keep) savePref({ [`goal_${def.id}`]: goal }); ctl.setGoal(goal);
    root.querySelectorAll('#goals button, #normGoals button').forEach(x => x.classList.toggle('on', Number(x.dataset.v) === goal));
    const gi = $('goalIn'); if (gi && Number(gi.value) !== goal && !PRESETS.includes(goal)) gi.value = goal; else if (gi && PRESETS.includes(goal)) gi.value = '';
    ui.goalShown = false;
  }
  $('goalIn').addEventListener('change', (e) => setGoal(Number(e.target.value)));
  if (!PRESETS.includes(goal)) $('goalIn').value = goal;

  // отметка перекладины (подтягивания)
  function cameraFrameSize() { return `${source.videoWidth}x${source.videoHeight}`; }
  const barHalf = () => (source.panorama ? 0.06 : 0.25); // половина расстояния между отметками, которые предлагает страница
  function barInstruction() {
    return barFirst ? 'Укажите вторую точку на другом конце перекладины' : 'Укажите первую точку на перекладине';
  }
  function clearBar() {
    ctl.clearBarReference();
    barFrameSize = null;
    endBarEditing();
  }
  function endBarEditing({ restoreFocus = false, emit = false } = {}) {
    ctl.setBarEditing(false);
    barCursor = barFirst = null;
    stage.classList.remove('picking');
    for (const attr of ['tabindex', 'role', 'aria-label', 'aria-describedby']) stage.removeAttribute(attr);
    paintBar();
    if (emit) ctl.emit();
    if (restoreFocus) $('bBar')?.focus();
  }
  function paintBar() {
    const first = $('barFirst'), cursor = $('barCursor');
    first.hidden = !barFirst;
    cursor.hidden = !barCursor;
    bar.hidden = true;
    if (!source.videoWidth || !source.videoHeight) return;
    const rect = displayedVideo();
    const at = point => project(point, rect, ctl.camera.mirrored);
    for (const [pin, point] of [[first, barFirst], [cursor, barCursor]]) {
      if (!point) continue;
      const { x, y } = at(point);
      pin.style.left = `${x}px`; pin.style.top = `${y}px`;
    }
    const line = ctl.analyzer?.barLine;
    const y = ctl.analyzer?.barY;
    if ((!line && !Number.isFinite(y)) || barCursor) return;
    const [a, b] = [line?.start || { x: 0, y }, line?.end || { x: 1, y }].map(point => at(source.toPicture(point)));
    const dx = b.x - a.x, dy = b.y - a.y;
    bar.style.left = `${a.x}px`; bar.style.top = `${a.y}px`;
    bar.style.width = `${Math.hypot(dx, dy)}px`;
    bar.style.transform = `rotate(${Math.atan2(dy, dx)}rad)`;
    bar.hidden = false;
  }
  function markBar(point) {
    if (!barFirst) {
      barFirst = point;
      const right = point.x < 0.5;
      barCursor = { x: source.panorama ? point.x + (right ? 2 : -2) * barHalf() : right ? 0.75 : 0.25, y: point.y };
      paintBar();
      ctl.emit();
      return;
    }
    const line = source.holdLine(barFirst, point);
    if (line.length < 2 || !ctl.analyzer.setBarLine(...line)) {
      toast('Выберите вторую точку дальше от первой, по другую сторону места подтягивания.', 'info');
      return;
    }
    endBarEditing({ restoreFocus: true, emit: true });
    toast('Перекладина отмечена. Не двигайте камеру.', 'ok');
  }
  stage.addEventListener('click', (e) => {
    if (!barCursor || !source.videoWidth || !source.videoHeight || e.target.closest('button')) return;
    const bounds = video.getBoundingClientRect();
    const point = unproject(e.clientX - bounds.left, e.clientY - bounds.top, displayedVideo(), ctl.camera.mirrored);
    if (!point) {
      toast('Отметьте перекладину внутри изображения камеры.', 'info');
      return;
    }
    markBar(point);
  });
  stage.addEventListener('keydown', (e) => {
    if (!barCursor || e.target !== stage) return;
    if (e.key === 'Escape' || e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (e.key === 'Escape') endBarEditing({ restoreFocus: true, emit: true });
      else markBar(barCursor);
      return;
    }
    const offsets = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    const direction = offsets[e.key];
    if (!direction) return;
    e.preventDefault();
    const size = e.shiftKey ? 0.05 : 0.01;
    const x = barCursor.x + direction[0] * size * (ctl.camera.mirrored ? -1 : 1);
    const y = barCursor.y + direction[1] * size;
    barCursor = { x: Math.min(1, Math.max(0, x)), y: Math.min(1, Math.max(0, y)) };
    paintBar();
  });

  // полный экран (с запасным вариантом для iOS)
  function toggleFs() {
    if (isFs()) { if (document.fullscreenElement) document.exitFullscreen?.(); fsFallback = false; wrap.classList.remove('fs'); document.body.classList.remove('fit-fs'); ui.stage = null; ctl.emit(); requestAnimationFrame(fit); return; }
    const done = () => { ui.stage = null; ctl.emit(); requestAnimationFrame(fit); };
    const fallback = () => { fsFallback = true; wrap.classList.add('fs'); document.body.classList.add('fit-fs'); done(); };
    if (wrap.requestFullscreen) wrap.requestFullscreen().then(done).catch(fallback); else fallback();
  }
  const onFsChange = () => { ui.stage = null; ctl.emit(); requestAnimationFrame(fit); };
  document.addEventListener('fullscreenchange', onFsChange);

  // вкладка скрыта → пауза; выход со страницы → освободить камеру
  const onVis = () => {
    if (!document.hidden) { if (ctl.camera.active && !wake) acquireWake(); return; }
    releaseWake();
    if (ctl.waiting) return; // камера ещё не включена: дождёмся возвращения на вкладку
    ctl.interruptCamera('Вкладка была скрыта. Включите камеру и заново займите исходную позу.');
  };
  document.addEventListener('visibilitychange', onVis);
  const onHide = () => cleanup();
  window.addEventListener('pagehide', onHide);
  window.addEventListener('arlan:session-end', onHide);
  window.addEventListener('hashchange', onHide, { once: true });
  function cleanup() {
    if (disposed) return; disposed = true;
    ro.disconnect(); releaseWake(); stopRest();
    // ушли со страницы, не ответив на вопрос об итогах: тренировка остаётся в истории, а не пропадает
    if (lastSummary?.reps && state.me) store(lastSummary).then(() => toast('Тренировка сохранена в историю', 'ok')).catch(() => {});
    navigator.mediaDevices?.removeEventListener?.('devicechange', refreshDevices);
    document.removeEventListener('visibilitychange', onVis); document.removeEventListener('fullscreenchange', onFsChange);
    window.removeEventListener('arlan:session-end', onHide);
    window.removeEventListener('pagehide', onHide); window.removeEventListener('hashchange', onHide); window.removeEventListener('orientationchange', orientationChanged);
    document.body.classList.remove('fit-fs');
    if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
    liveDetail.clear();
    clearTimeout(paintTimer); scenes.clear();
    multi.stop();
    model3d?.dispose(); closeTechnique();
    setup.dispose();
    ctl.dispose();
    panorama?.dispose();
  }

  paintSetup();
  ctl.emit();
  fit();
  // где нет снимка человека, технику сразу показывает манекен
  if (!hasPose(EX_ART[variant] ?? EX_ART[def.id]) && !matchMedia('(prefers-reduced-motion: reduce)').matches) openTechnique();
}

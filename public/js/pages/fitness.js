// AI Тренировки: выбор упражнения, тренировочный экран с камерой и скелетом, история и статистика.
// Распознавание выполняется в браузере (MediaPipe); видео никуда не передаётся, сохраняются только итоги тренировки.
import { post } from '../api.js';
import { toolSection } from '../work-tools.js';
import { state } from '../state.js';
import { icon, esc, pageHeader, actions, modal, toast, progress, empty, confirmDialog } from '../ui.js';
import { confetti } from '../fx.js';
import { EXERCISES as CORE_EXERCISES, EXTRA_EXERCISES, MODES, GOAL_PRESETS } from '../fitness/config.js';
import { TrainerController } from '../fitness/controller.js';
import { PoseDetector } from '../fitness/detector.js';
import { SkeletonRenderer, project, unproject, videoRect } from '../fitness/draw.js';
import { formatTime } from '../fitness/session.js';
import { computeStats, stamp } from '../fitness/stats.js';
import { loadHistory, saveWorkout, removeWorkout, pendingCount } from '../fitness/storage.js';

const ORDER = ['pushups', 'plank', 'pullups', 'squats', 'dips', 'abs'];
const EXERCISES = { ...CORE_EXERCISES, ...EXTRA_EXERCISES };
const isSec = (id) => EXERCISES[id]?.unit === 'sec'; // планка считается в секундах удержания
const amount = (id, n) => (isSec(id) ? `${n} с` : String(n));
const VARIANT_RU = { crunch: 'Скручивания', situp: 'Подъёмы корпуса' };
const EX_ICON = Object.fromEntries(Object.entries(EXERCISES).map(([id, item]) => [id, item.icon]));
const MODEL_LABELS = { auto: 'Авто', lite: 'Быстрая', full: 'Точная', heavy: 'Heavy' };
const PHASE_RU = {
  SEARCHING: 'Займите исходное положение',
  TOP: 'Верх', DESCENDING: 'Опускание', BOTTOM: 'Низ', ASCENDING: 'Подъём',
  STANDING: 'Стойка', SQUAT_BOTTOM: 'Низ приседа',
  DEAD_HANG: 'Вис', PULLING_UP: 'Подтягивание', LOWERING: 'Опускание',
  HOLDING: 'Удержание', BROKEN: 'Положение нарушено',
  TOP_SUPPORT: 'Упор вверху', LYING: 'Исходное положение', RISING: 'Подъём',
};
const STATUS_RU = { 'no-person': 'Человек не обнаружен', 'low-visibility': 'Не удаётся уверенно определить положение тела', positioning: 'Займите исходное положение', ready: 'Готово — начинайте', active: 'Выполняется', paused: 'Пауза', calibrating: 'Выполните пробное движение' };

// ---- настройки в браузере ----
const PREFS_KEY = 'arlan_fit_prefs';
const loadPrefs = () => { try { return JSON.parse(localStorage.getItem(PREFS_KEY) || '{}'); } catch { return {}; } };
const savePrefs = (p) => { try { localStorage.setItem(PREFS_KEY, JSON.stringify(p)); } catch { /* */ } };

const NORM_MAX = { pushups: 200, pullups: 60 }; // верхние границы норматива на сервере
const PRIVACY = 'Видео обрабатывается на вашем устройстве и никуда не отправляется. Сохраняются только итоги тренировки: упражнение, повторения и время.';

const fmtDay = (iso) => { const d = new Date(iso); return Number.isNaN(+d) ? '' : d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' }) + ', ' + d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }); };
const exName = (w) => `${EXERCISES[w.exercise].title}${w.variant ? ` · ${VARIANT_RU[w.variant]}` : ''}`;
const dur = (sec) => (sec >= 3600 ? `${Math.floor(sec / 3600)} ч ${Math.round((sec % 3600) / 60)} мин` : sec >= 60 ? `${Math.floor(sec / 60)} мин ${sec % 60} с` : `${sec} с`);

async function history() { try { return await loadHistory(state.me.id); } catch { return null; } }

// =====================================================================================
// Главная: пять упражнений
// =====================================================================================
export async function hub({ root, alive }) {
  const items = await history();
  if (!alive()) return;
  const st = computeStats(items || []);
  const card = (id) => {
    const d = EXERCISES[id], e = st.byExercise[id];
    const start = id === 'abs'
      ? `<div class="fit-variants"><a class="btn primary sm" href="#/fitness/abs?variant=crunch">${icon('play', 15)} Скручивания</a><a class="btn primary sm" href="#/fitness/abs?variant=situp">${icon('play', 15)} Подъёмы корпуса</a></div>`
      : `<a class="btn primary block" href="#/fitness/${id}">${icon('play', 16)} Начать</a>`;
    return `<div class="card fit-card"><div class="row"><span class="eic fit-ic">${icon(EX_ICON[id], 28)}</span>
      <div class="grow"><div class="fit-name">${esc(d.title)} <span class="muted tiny">${esc(d.en)}</span></div><div class="muted small">${esc(d.short)}</div></div></div>
      <div class="fit-cam small muted">${icon('camera', 14)} ${esc(d.camera)}</div>
      <div class="row between small mt8"><span class="muted">${isSec(id) ? 'Всего секунд' : 'Всего повторений'}: <b style="color:var(--text)">${e.reps}</b></span><span class="muted">Лучший: <b style="color:var(--text)">${e.best ? amount(id, e.best) : '—'}</b></span></div>
      <div class="mt12">${start}</div></div>`;
  };
  root.innerHTML = `<div class="page fit-hub">${pageHeader({ title: 'AI Тренировки', sub: 'Камера считает повторения и показывает технику', back: '#/prep/sport' })}
    <section class="card fit-overview mb12">
      <div><div class="fit-local">${icon('shield-check', 16)} Обработка на устройстве</div><h2>Прогресс за 7 дней</h2>
        <div class="fit-kpis"><div><strong>${items ? st.week.workouts : '—'}</strong><span>Тренировки</span></div><div><strong>${items ? st.week.reps : '—'}</strong><span>Повторения</span></div>
          <div><strong>${st.last ? amount(st.last.exercise, st.last.reps) : '—'}</strong><span>${st.last ? esc(exName(st.last)) : 'Последний результат'}</span></div></div></div>
      <div class="fit-overview-actions"><a class="btn" href="#/fitness/history">${icon('chart-column', 18)} История тренировок</a><a class="btn" href="#/fitness/camera">${icon('scan-face', 18)} Сканер лица</a></div>
    </section>
    <h2 class="workflow-heading">Упражнения с камерой</h2>
    <div class="fit-grid">${ORDER.map(card).join('')}</div>
    ${toolSection('Дополнительные тренировки', ['rope', 'lunges', 'balance', 'circuit'])}
    ${toolSection('Работа с видео', ['video', 'demo'])}
    <p class="muted small mt16">${icon('info', 14)} Подсчёт — оценка по камере, а не официальная сдача норматива. Результат отжиманий и подтягиваний можно записать в нормативы вручную после тренировки.</p></div>`;
}

// =====================================================================================
// История и статистика
// =====================================================================================
export async function historyPage({ root, alive }) {
  const items = await history();
  if (!alive()) return;
  if (items === null) { root.innerHTML = `<div class="page">${pageHeader({ title: 'История тренировок', back: '#/fitness' })}<div class="card">${empty('triangle-alert', 'Не удалось загрузить историю. Проверьте соединение и обновите страницу.')}</div></div>`; return; }
  const st = computeStats(items);
  const maxDay = Math.max(1, ...st.perDay.map(d => d.reps));
  const pend = await pendingCount(state.me.id);
  if (!alive()) return;
  root.innerHTML = `<div class="page">${pageHeader({ title: 'История тренировок', sub: 'AI Тренировки', back: '#/fitness', right: `<a class="btn primary sm" href="#/fitness">${icon('plus', 16)} Тренировка</a>` })}
    ${pend ? `<div class="alert info mb12">${icon('info', 18)}<span>На устройстве: ${pend}. Ожидающие записи повторно отправятся при подключении и открытии истории.</span></div>` : ''}
    <div class="stat-row mb12"><div class="stat card"><div class="muted small">Тренировок</div><div class="v">${st.total.workouts}</div></div>
      <div class="stat card"><div class="muted small">Повторений</div><div class="v">${st.total.reps}</div></div>
      <div class="stat card"><div class="muted small">За 7 дней</div><div class="v">${st.week.reps}</div><div class="tiny muted">активных дней: ${st.week.activeDays}</div></div>
      <div class="stat card"><div class="muted small">За 30 дней</div><div class="v">${st.month.reps}</div><div class="tiny muted">активных дней: ${st.month.activeDays}</div></div></div>
    <div class="card mb12"><div class="sect-title"><span>Активность за 7 дней</span></div><div class="fit-bars">${st.perDay.map(d => `<div class="fb"><i style="height:${Math.round(d.reps / maxDay * 100)}%" title="${d.reps}"></i><span>${d.day.slice(8)}</span><b>${d.reps || ''}</b></div>`).join('')}</div></div>
    <div class="sect-title"><span>По упражнениям</span></div>
    <div class="fit-grid mb12">${[...ORDER, ...Object.keys(EXTRA_EXERCISES).filter(id => st.byExercise[id].workouts)].map(id => { const e = st.byExercise[id]; return `<div class="card"><div class="row"><span class="eic fit-ic">${icon(EX_ICON[id], 24)}</span><div class="grow"><b>${esc(EXERCISES[id].title)}</b><div class="muted small">Тренировок: ${e.workouts} · ${isSec(id) ? 'секунд' : 'повторений'}: ${e.reps}</div></div></div>
      <div class="row between small mt8"><span class="muted">Лучший результат</span><b>${e.best ? amount(id, e.best) : '—'}</b></div>${e.last ? `<div class="row between small"><span class="muted">Последняя</span><span>${fmtDay(e.last.started_at || e.last.created_at)} · ${amount(id, e.last.reps)}</span></div>` : ''}</div>`; }).join('')}</div>
    <div class="sect-title"><span>Все тренировки</span></div>
    ${st.list.length ? `<div class="col">${st.list.map(w => `<div class="card row fit-row"><span class="eic fit-ic">${icon(EX_ICON[w.exercise], 22)}</span><div class="grow" style="min-width:0"><b class="ellipsis" style="display:block">${esc(exName(w))}</b>
        <div class="muted small">${fmtDay(w.started_at || w.created_at)} · ${dur(w.duration_sec || 0)} · ${esc(MODES[w.mode] || '')}${w.origin === 'video' ? ' · по записи' : ''}${w.goal ? ` · цель ${w.goal}` : ''}${w.pose_model ? ` · ${esc(MODEL_LABELS[w.pose_model] || '')}` : ''}${w.needs_attention ? ' · требуется внимание' : w.pending ? ' · не отправлено' : ''}</div>
        ${w.vision_stats ? `<div class="muted tiny">${w.exercise === 'rope' ? `Лучшая серия: ${esc(w.vision_stats.longest)} · темп: ${esc(w.vision_stats.pace || '—')}` : `Левая: ${amount(w.exercise, esc(w.vision_stats.left))} · правая: ${amount(w.exercise, esc(w.vision_stats.right))}`}</div>` : ''}</div>
        <div class="right"><b class="fit-big sm">${amount(w.exercise, w.reps)}</b><div class="tiny muted">${w.attempts && !isSec(w.exercise) ? `не засчитано: ${w.attempts}` : isSec(w.exercise) ? 'удержание' : 'повторений'}</div></div>
        ${w.id ? `<button class="iconbtn" data-act="rm" data-id="${w.id}" aria-label="Удалить">${icon('trash-2', 18)}</button>` : ''}</div>`).join('')}</div>`
      : `<div class="card">${empty('activity', 'Тренировок пока нет. Выберите упражнение и начните.', '<a class="btn primary mt12" href="#/fitness">К упражнениям</a>')}</div>`}</div>`;
  actions(root, {
    rm: async (b) => { if (!(await confirmDialog('Запись исчезнет из истории и статистики.', { title: 'Удалить тренировку?', danger: true, okLabel: 'Удалить' }))) return; await removeWorkout(b.dataset.id); historyPage({ root, alive }); },
  });
}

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
  let mode = prefs.mode === 'strict' ? 'strict' : 'standard';
  const PRESETS = def.goalPresets || GOAL_PRESETS;
  let goal = Number(prefs[`goal_${def.id}`]) || (isSec(def.id) ? 30 : 10);
  const portrait = innerHeight > innerWidth;

  root.innerHTML = `<div class="page wide fit-page">${pageHeader({ title: def.title, sub: `${def.en} · AI-тренер`, back: '#/fitness', right: `<a class="iconbtn" href="#/fitness/history" aria-label="История">${icon('chart-column', 20)}</a>` })}
    <div class="fit-layout">
      <div class="fit-main">
        <div class="fit-wrap" id="wrap"><div class="fit-stage" id="stage" style="--ar:${portrait ? 0.75 : 1.5}">
          <video id="vid" playsinline muted autoplay></video>
          <canvas class="fit-skeleton" aria-hidden="true"></canvas>
          <div class="fit-barline" id="barline" hidden><span>перекладина</span></div>
          <div class="fit-idle" id="idle">${icon('camera-off', 44)}<div class="fit-idle-t">Камера выключена</div><div class="muted small" id="idleHint">${esc(def.camera)}</div>
            <button class="btn primary lg" id="idleCamera" data-act="cam">${icon('camera', 18)} Включить камеру</button><div class="muted tiny mt8" style="max-width:340px">${PRIVACY}</div></div>
          <div class="fit-idle" id="done" hidden>${icon('check', 44)}<div class="fit-idle-t">Тренировка завершена</div><div class="muted small">Камера выключена</div></div>
          <div class="fit-loading hidden" id="loading"><span class="spin"></span><span id="loadTxt">Загрузка модели…</span></div>
          <div class="fit-hud" id="hud" hidden>
            <div class="hud-top"><span class="chip" id="hPhase">—</span><span class="chip" id="hTrack">—</span><span class="hud-timer" id="hTimer">00:00</span></div>
            <div class="hud-count" aria-live="polite"><b id="hCount">0</b><span id="hGoal"></span></div>
            <div class="hud-msg" id="hMsg" role="status"></div>
          </div>
        </div>
        <div class="fit-ctrl" id="ctrl"></div></div>
        <div class="alert err hidden mt12" id="err" role="alert"></div>
      </div>
      <aside class="fit-side">
        <div class="card" id="setup">
          ${def.variants ? `<div class="lbl">Вариант</div><div class="seg mb12" id="variantSeg">${Object.entries(def.variants).map(([k, l]) => `<button class="${k === variant ? 'on' : ''}" data-act="variant" data-v="${k}">${l}</button>`).join('')}</div>` : ''}
          <div class="lbl">Режим подсчёта</div><div class="seg mb12" id="modeSeg">${Object.entries(MODES).map(([k, l]) => `<button class="${k === mode ? 'on' : ''}" data-act="mode" data-v="${k}">${l}</button>`).join('')}</div>
          <div class="tiny muted mb12" id="modeHint"></div>
          <div class="lbl">Цель, ${isSec(def.id) ? 'секунд удержания' : 'повторений'}</div><div class="fit-goals" id="goals">${PRESETS.map(g => `<button class="${g === goal ? 'on' : ''}" data-act="goal" data-v="${g}">${g}</button>`).join('')}<input id="goalIn" type="number" inputmode="numeric" min="1" max="1000" placeholder="своя" aria-label="Своя цель"></div>
        </div>
        <div class="card" id="ready"><div class="lbl">Проверка камеры</div><p class="muted small">Камера работает после вашего выбора. Кадры обрабатываются на устройстве, в историю отправляется только итог.</p><div id="readyList" class="muted small">Включите камеру, чтобы проверить, что тело видно целиком.</div>
          <div class="muted tiny mt8">Нужны в кадре: ${esc(def.needText)}.</div>
          <a class="btn sm mt12" id="cameraSetup" href="${cameraSetup(variant)}">${icon('scan-face', 16)} Проверить ракурс лица</a></div>
        <div class="card" id="tools"><div class="lbl">Дополнительно</div>
          <div class="fit-tools">
            ${isSec(def.id) ? '' : `<button class="btn ghost sm" data-act="calib" id="bCalib" disabled>${icon('target', 15)} Пробное движение</button>`}
            ${def.id === 'pullups' ? `<button class="btn ghost sm" data-act="bar" id="bBar" disabled>${icon('flag', 15)} Отметить перекладину</button>` : ''}</div>
          <div class="tiny muted mt8" id="toolHint">${isSec(def.id) ? 'Секунды копятся, пока корпус ровный. Если положение нарушено дольше допуска, попытка завершается и результат фиксируется.' : def.id === 'pullups' ? 'Модель не видит перекладину. Без отметки подбородок сравнивается с линией кистей. Если отметить перекладину, камеру нельзя двигать.' : 'Пробное движение один раз калибрует вашу амплитуду и не попадает в счёт.'}</div>
          <div class="lbl mt12">Модель позы</div><div class="fit-models" id="modelSeg">${Object.entries(MODEL_LABELS).map(([id, label]) => `<button class="btn sm ${id === model ? 'on' : ''}" aria-pressed="${id === model}" data-act="model" data-v="${id}">${label}</button>`).join('')}</div>
          <div class="tiny muted mt8">Heavy точнее определяет позу и требует больше ресурсов.</div>
          <div class="tiny muted mt8" id="perf"></div></div>
        <a class="card fit-face-link" href="#/fitness/face?from=${def.id}">${icon('scan-face', 20)}<span><b>Сверка лица</b><small>По желанию перед тренировкой</small></span>${icon('chevron-right', 16)}</a>
        <div class="card tiny muted">${icon('info', 14)} Подсчёт — оценка по одной камере и может ошибаться при плохом свете, ракурсе или перекрытии суставов. Это не официальная проверка техники.</div>
      </aside>
    </div></div>`;

  const $ = (id) => root.querySelector('#' + id);
  const wrap = $('wrap'), stage = $('stage'), video = $('vid'), ctrl = $('ctrl'), bar = $('barline');
  const renderer = new SkeletonRenderer(stage.querySelector('.fit-skeleton'));
  let frameFit = getComputedStyle(video).objectFit;
  let ui = { stage: null, reps: -1, phase: null, track: null, msg: null, readySig: null, goalShown: false, saved: false };
  let wake = null, barMode = false, fsFallback = false, disposed = false, lastSummary = null, wasCameraActive = false;

  const ro = new ResizeObserver(() => fit());
  ro.observe(stage);
  video.addEventListener('loadedmetadata', setAspect); video.addEventListener('resize', setAspect);
  window.addEventListener('orientationchange', orientationChanged);
  const ctl = new TrainerController({ video, renderer, model, getFit: () => frameFit, detectorFactory: () => new PoseDetector(), onState: (s) => paint(s) });
  ctl.coach.setEnabled(prefs.sound !== false);
  ctl.showSkeleton = prefs.skeleton !== false;
  ctl.selectExercise(def.id, { variant, mode, goal });

  // ---- размеры ----
  function displayedVideo() {
    return videoRect(video.videoWidth, video.videoHeight, video.clientWidth, video.clientHeight, frameFit);
  }
  function fit() {
    frameFit = getComputedStyle(video).objectFit;
    renderer.resize(video.clientWidth, video.clientHeight);
    paintBar();
  }
  function setAspect() { if (video.videoWidth && video.videoHeight) { stage.style.setProperty('--ar', (video.videoWidth / video.videoHeight).toFixed(4)); requestAnimationFrame(fit); } }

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
    if (s.stage === 'preview' && s.cameraActive) main = `<div class="fit-auto"><div class="fit-auto-t" id="autoTxt">Встаньте в кадр: тренировка начнётся сама</div><div class="progress"><i id="autoBar" style="width:0%"></i></div></div><button class="btn ghost" data-act="camoff">${icon('camera-off', 16)} Выключить</button>`;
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
    const stg = s.stage + (s.cameraIssue || '') + (s.loading || '') + (s.enabling ? '+e' : '') + (s.cameraActive ? '+c' : '') + (s.sound ? 's' : '') + (s.showSkeleton ? 'k' : '') + (isFs() ? 'f' : '') + (s.stats?.degraded && s.activeModel !== 'lite' ? 'l' : '');
    if (ui.stage !== stg) { ui.stage = stg; renderCtrl(s); }
    const cam = s.cameraActive;
    if (wasCameraActive && !cam) clearBar();
    wasCameraActive = cam;
    video.style.transform = s.facing === 'user' ? 'scaleX(-1)' : '';
    $('idle').hidden = cam || s.stage === 'done';
    const idleButton = $('idleCamera');
    idleButton.dataset.act = s.enabling ? 'camoff' : 'cam';
    const idleLabel = s.enabling ? 'Отменить запрос камеры' : 'Включить камеру';
    if (idleButton.textContent.trim() !== idleLabel) idleButton.innerHTML = icon('camera', 18) + ' ' + idleLabel;
    setText('idleHint', s.suspension || def.camera);
    $('done').hidden = s.stage !== 'done';
    $('hud').hidden = !cam || s.stage === 'done'; stage.classList.toggle('on', cam);
    $('loading').classList.toggle('hidden', !s.loading);
    if (s.loading) setText('loadTxt', s.loading);
    const errBox = $('err');
    if (s.error) { errBox.innerHTML = `${icon('circle-x', 18)}<span>${esc(s.error.message)} <a href="#/prep/sport">Подготовка без камеры</a></span>`; errBox.classList.remove('hidden'); } else errBox.classList.add('hidden');
    const locked = s.stage === 'running' || s.stage === 'paused';
    $('setup').classList.toggle('locked', locked || (s.stage === 'done' && !!lastSummary));
    const hintMode = $('modeHint'); const mh = mode === 'strict' ? 'Строгий: больше амплитуда, дольше удержание, меньше прощается. Подходит для зачётных повторений.' : 'Стандартный: допускает естественный разброс движений.';
    if (hintMode.textContent !== mh) hintMode.textContent = mh;

    const sess = s.session; const reps = sess?.reps ?? 0;
    if (ui.reps !== reps) { const c = $('hCount'); c.textContent = String(reps); if (ui.reps >= 0 && reps > ui.reps) { c.classList.remove('pop'); void c.offsetWidth; c.classList.add('pop'); } ui.reps = reps; }
    setText('hGoal', isSec(def.id) ? (sess?.goal ? `/ ${sess.goal} с` : ' с') : (sess?.goal ? `/ ${sess.goal}` : ''));
    setText('hTimer', formatTime(sess?.elapsedMs || 0));

    // фаза и статус
    const res = s.result; let phase = '—', track = '', lvl = 'blue';
    if (s.stage === 'preview') {
      const rd = s.readiness; phase = s.calibrating ? 'Пробное движение' : 'Подготовка';
      track = s.calibrating ? 'Выполните одно полное движение' : rd ? rd.message : 'Определяю положение…'; lvl = s.calibrating ? 'gold' : rd ? (rd.ready ? 'ok' : 'warn') : 'info';
    } else if (s.stage === 'done') { phase = 'Тренировка завершена'; track = ''; lvl = 'ok'; }
    else if (res) {
      phase = s.stage === 'paused' ? 'Пауза' : (PHASE_RU[res.phase] || res.phase); track = res.hint && res.status !== 'active' && res.status !== 'ready' ? res.hint : (STATUS_RU[res.status] || '');
      lvl = res.quality === 'ok' ? 'ok' : res.quality === 'bad' || res.quality === 'lost' ? 'error' : res.quality === 'warn' ? 'warn' : 'info';
    } else if (s.stage === 'running' || s.stage === 'paused') { phase = s.stage === 'paused' ? 'Пауза' : 'Ожидание кадра'; }
    if (s.suspension && ['running', 'paused'].includes(s.stage)) {
      phase = 'Пауза измерения'; track = s.suspension; lvl = 'warn';
    }
    if (s.cameraIssue && s.stage === 'preview') { track = s.cameraIssue; lvl = 'warn'; }
    if (ui.phase !== phase) { ui.phase = phase; setText('hPhase', phase); }
    const trKey = track + lvl;
    if (ui.track !== trKey) { ui.track = trKey; const t = $('hTrack'); t.textContent = track; t.className = `chip ${lvlClass(lvl)}`; t.hidden = !track; }
    const msg = s.suspension ? null : res?.message; const mKey = msg ? msg.text + msg.level : '';
    if (ui.msg !== mKey) { ui.msg = mKey; const m = $('hMsg'); m.textContent = msg?.text || ''; m.className = `hud-msg ${msg ? lvlClass(msg.level) : ''}`; }

    // проверка камеры
    const rd = s.readiness; const sig = s.cameraIssue || (s.stage === 'preview' && rd ? rd.items.map(i => i.id + i.ok).join() + rd.message : s.stage);
    if (ui.readySig !== sig) {
      ui.readySig = sig; const list = $('readyList');
      if (s.cameraIssue) list.textContent = s.cameraIssue + ' Перезапустите камеру или проверьте подключение.';
      else if (s.stage === 'preview' && rd) list.innerHTML = `<div class="fit-rd">${rd.person ? `<span class="rd ok">${icon('check', 15)} Человек обнаружен</span>` : `<span class="rd bad">${icon('x', 15)} Человек не обнаружен</span>`}${rd.items.map(i => `<span class="rd ${i.ok ? 'ok' : 'bad'}">${icon(i.ok ? 'check' : 'x', 15)} ${esc(i.label)}</span>`).join('')}</div><div class="${rd.ready ? 'fit-ready' : 'fit-notready'} mt8">${esc(rd.message)}</div>`;
      else if (s.stage === 'preview') list.textContent = 'Определяю положение тела…';
      else list.textContent = cam ? 'Камера включена.' : 'Включите камеру, чтобы проверить, что тело видно целиком.';
    }
    if (s.stage === 'preview') {
      const ap = Math.round((s.autoProgress || 0) * 100);
      const bar = $('autoBar'); if (bar && bar.style.width !== ap + '%') bar.style.width = ap + '%';
      setText('autoTxt', s.cameraIssue || (s.loading ? s.loading : s.calibrating ? 'Выполните одно полное движение' : rd ? (rd.ready ? 'Тело найдено. Не двигайтесь, сейчас начнём…' : rd.message) : 'Определяю положение тела…'));
    }
    const bc = $('bCalib'); if (bc) { bc.disabled = !(s.stage === 'preview' && cam && !s.enabling && !s.cameraIssue); bc.innerHTML = s.calibrating ? `${icon('check', 15)} Готово — применить` : `${icon('target', 15)} Пробное движение`; }
    const bb = $('bBar'); if (bb) bb.disabled = !(s.stage === 'preview' && cam && !s.enabling && !s.cameraIssue);
    for (const b of $('modelSeg').querySelectorAll('button')) b.disabled = !!s.loading || locked;
    const perf = s.cameraActive && s.activeModel ? [`Активна модель ${MODEL_LABELS[s.activeModel]}`, s.stats?.fps ? `${s.stats.fps} кадр/с` : ''].filter(Boolean).join(' · ') : '';
    setText('perf', perf);

    // цель
    if (sess?.goalReached && !ui.goalShown && s.stage === 'running') { ui.goalShown = true; goalReached(sess.reps); }
  }

  function goalReached(n) {
    confetti(120); ctl.pause();
    modal({ title: 'Цель достигнута!', html: `<div class="center"><div class="fit-big">${n}</div><div class="muted">${isSec(def.id) ? 'секунд удержания' : 'повторений'} за ${formatTime(ctl.session.elapsedMs)}</div><p class="mt12">Завершить тренировку или продолжить?</p></div>`,
      buttons: [{ label: 'Продолжить', cls: 'ghost', onClick: () => ctl.resume() }, { label: 'Завершить', cls: 'primary', onClick: () => finish() }], onClose: () => {} });
  }

  async function finish() {
    const sum = ctl.finish(); if (!sum) return;
    lastSummary = { ...sum, origin: 'live', pose_model: ctl.usedModels.size === 1 ? [...ctl.usedModels][0] : null };
    ui.stage = null;
    ctl.interruptCamera();
    releaseWake(); ui.goalShown = false;
    showSummary(lastSummary);
  }

  function showSummary(sum) {
    const canNorm = def.normId && sum.reps > 0;
    modal({
      title: 'Тренировка завершена',
      html: `<div class="center"><div class="fit-big">${amount(def.id, sum.reps)}</div><div class="muted">${esc(def.title)}${sum.variant ? ' · ' + esc(VARIANT_RU[sum.variant]) : ''}</div></div>
        <div class="fit-sum mt12"><div><span class="muted">Время</span><b>${dur(sum.duration_sec)}</b></div><div><span class="muted">Режим</span><b>${esc(MODES[sum.mode])}</b></div>
        <div><span class="muted">Цель</span><b>${sum.goal || '—'}</b></div><div><span class="muted">Не засчитано</span><b>${sum.attempts}</b></div></div>
        ${canNorm ? `<div class="lbl mt12">Что сделать с результатом</div><div class="fit-choice" id="rec">
          <label><input type="radio" name="rec" value="history" checked><span><b>Только в историю тренировок</b><small>Физическая карта не изменится</small></span></label>
          <label><input type="radio" name="rec" value="card"><span><b>Записать в Физическую карту</b><small>${amount(def.id, sum.reps)} по нормативу «${esc(def.title)}», шкала «Спорт» в профиле обновится. Отметка: «по камере»</small></span></label>
          <label class="${sum.mode === 'strict' ? '' : 'off'}"><input type="radio" name="rec" value="credit" ${sum.mode === 'strict' ? '' : 'disabled'}><span><b>Отправить на зачёт инструктору</b><small>${sum.mode === 'strict' ? 'Руководитель или кадровая служба подтвердит результат — тогда он станет «подтверждённым»' : 'Зачёт возможен только после тренировки в строгом режиме'}</small></span></label></div>` : ''}
        <p class="tiny muted mt12">Сохраняются только итоги. Видео и изображения не записываются.</p>`,
      buttons: [{ label: 'Позже', cls: 'ghost' }, { label: 'Сохранить', cls: 'primary', onClick: async ({ body }) => {
        try {
          const r = await saveWorkout(state.me.id, sum);
          const choice = body.querySelector('input[name=rec]:checked')?.value || 'history';
          let extra = '';
          if (canNorm && choice !== 'history') {
            if (r.saved !== 'server') { toast('Тренировка сохранена на устройстве. Вернитесь к итогам, когда появится связь, чтобы отправить результат в карту.', 'info'); return; }
            const rec = await post('/api/fitcard/record', { workout_id: r.workout.id, credit: choice === 'credit' });
            extra = rec.status === 'pending' ? ' и отправлена на зачёт' : ` и записана в карту (шкала «Спорт»: ${rec.before}% → ${rec.after}%)`;
          }
          toast(r.saved === 'server' ? `Тренировка сохранена${extra}` : 'Нет связи: тренировка сохранена на устройстве и отправится позже', 'ok');
          lastSummary = null; ui.stage = null; ctl.emit();
          if (extra) setTimeout(() => { location.hash = '#/fitcard'; }, 600);
        } catch (e) { toast(e.message || 'Не удалось сохранить', 'err'); return false; }
      } }],
    });
  }

  // ---- действия ----
  function savePref(patch) { Object.assign(prefs, patch); savePrefs(prefs); }
  async function acquireWake() { try { wake = await navigator.wakeLock?.request('screen'); } catch { wake = null; } }
  function releaseWake() { try { wake?.release?.(); } catch { /* */ } wake = null; }
  let curVariant = variant;
  function reselect() { ctl.selectExercise(def.id, { variant: curVariant, mode, goal, barY: ctl.analyzer?.barY ?? null }); ui.reps = -1; ui.goalShown = false; }

  actions(root, {
    cam: async () => { ui.stage = null; await ctl.enableCamera(); },
    camoff: () => { releaseWake(); ctl.disableCamera(); },
    retrycam: () => { ctl.disableCamera(); return ctl.enableCamera(); },
    start: async () => { ui.goalShown = false; await ctl.startWorkout(); acquireWake(); },
    pause: () => ctl.pause(),
    resume: () => ctl.resume(),
    finish: () => finish(),
    reset: async () => { if (ctl.session.reps > 0 && !(await confirmDialog('Счётчик и таймер обнулятся, результат не сохранится.', { title: 'Сбросить тренировку?', okLabel: 'Сбросить', danger: true }))) return; ctl.reset(); ui.reps = -1; ui.goalShown = false; },
    summary: () => { if (lastSummary) showSummary(lastSummary); },
    again: async () => {
      if (lastSummary && !(await confirmDialog('Начать новую тренировку без сохранения предыдущей?', { okLabel: 'Начать' }))) return;
      lastSummary = null; reselect(); ctl.reset();
    },
    switch: () => ctl.switchCamera(),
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
    bar: () => { barMode = !barMode; stage.classList.toggle('picking', barMode); if (barMode) toast('Нажмите на видео в том месте, где находится перекладина', 'info'); else clearBar(); },
  });

  function setGoal(g) {
    if (!Number.isFinite(g) || g < 1) return;
    goal = Math.min(Math.round(g), 1000); savePref({ [`goal_${def.id}`]: goal }); ctl.setGoal(goal);
    root.querySelectorAll('#goals button').forEach(x => x.classList.toggle('on', Number(x.dataset.v) === goal));
    const gi = $('goalIn'); if (gi && Number(gi.value) !== goal && !PRESETS.includes(goal)) gi.value = goal; else if (gi && PRESETS.includes(goal)) gi.value = '';
    ui.goalShown = false;
  }
  $('goalIn').addEventListener('change', (e) => setGoal(Number(e.target.value)));
  if (!PRESETS.includes(goal)) $('goalIn').value = goal;

  // отметка перекладины (подтягивания)
  function clearBar() {
    ctl.analyzer?.setBar?.(null);
    barMode = false;
    stage.classList.remove('picking');
    bar.hidden = true;
  }
  function paintBar() {
    const y = ctl.analyzer?.barY;
    if (!Number.isFinite(y) || !video.videoWidth || !video.videoHeight) return;
    const rect = displayedVideo();
    const marker = project({ x: 0, y }, rect);
    bar.style.left = `${marker.x}px`;
    bar.style.top = `${marker.y}px`;
    bar.style.width = `${rect.w}px`;
    bar.hidden = false;
  }
  stage.addEventListener('click', (e) => {
    if (!barMode || !video.videoWidth || !video.videoHeight || e.target.closest('button')) return;
    const bounds = video.getBoundingClientRect();
    const point = unproject(e.clientX - bounds.left, e.clientY - bounds.top, displayedVideo());
    if (!point) {
      toast('Отметьте перекладину внутри изображения камеры.', 'info');
      return;
    }
    ctl.analyzer.setBar(point.y);
    barMode = false;
    stage.classList.remove('picking');
    paintBar();
    toast('Перекладина отмечена. Не двигайте камеру.', 'ok');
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
    if (!document.hidden) return;
    releaseWake();
    ctl.interruptCamera('Вкладка была скрыта. Включите камеру и заново займите исходную позу.');
  };
  document.addEventListener('visibilitychange', onVis);
  const onHide = () => cleanup();
  window.addEventListener('pagehide', onHide);
  window.addEventListener('arlan:session-end', onHide);
  window.addEventListener('hashchange', onHide, { once: true });
  function cleanup() {
    if (disposed) return; disposed = true;
    ro.disconnect(); releaseWake();
    document.removeEventListener('visibilitychange', onVis); document.removeEventListener('fullscreenchange', onFsChange);
    window.removeEventListener('arlan:session-end', onHide);
    window.removeEventListener('pagehide', onHide); window.removeEventListener('hashchange', onHide); window.removeEventListener('orientationchange', orientationChanged);
    document.body.classList.remove('fit-fs');
    if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
    ctl.dispose();
  }

  ctl.emit();
  fit();
}

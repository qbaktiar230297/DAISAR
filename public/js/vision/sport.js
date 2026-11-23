import { confirmDialog, esc, icon, toast } from '../ui.js';
import { state } from '../state.js';
import { CameraManager } from '../fitness/camera.js';
import { restoreAnatomicalSides } from '../fitness/pose.js';
import { PoseDetector } from '../fitness/detector.js';
import { DetectionLoop } from '../fitness/loop.js';
import { SkeletonRenderer } from '../fitness/draw.js';
import { EXERCISES } from '../fitness/config.js';
import { formatTime } from '../fitness/session.js';
import { saveWorkout } from '../fitness/storage.js';
import { CIRCUIT, MOTION_NAMES, movementTracker } from './motion.js';
import { appendCoverage, onLeave, pickRectangle, prepareVideo } from './media.js';
import { mountPoseReview } from './pose-review.js';

const NAMES = { ...Object.fromEntries(Object.entries(EXERCISES).map(([id, def]) => [id, def.title])), ...MOTION_NAMES };
const hints = {
  rope: 'В кадре должны быть обе стопы. Счётчик видит прыжки по движению тела.',
  lunges: 'Снимайте сбоку под небольшим углом, чтобы были видны обе ноги.',
  balance: 'Встаньте лицом к камере. Отдельно сохраняется лучшее удержание на каждой ноге.',
  circuit: '10 приседаний, 8 отжиманий и 20 секунд планки. Между упражнениями 25 секунд отдыха.',
  video: 'Выберите упражнение и видео до 5 минут. Запись обрабатывается на устройстве.',
  demo: 'Замедлите демонстрацию и повторяйте. Камера и эталонное движение показаны рядом.',
};

const metric = (label, value) => `<div><strong>${esc(value)}</strong><span>${esc(label)}</span></div>`;

function drawDemo(canvas, exercise, phase) {
  const g = canvas.getContext('2d'), w = canvas.width, h = canvas.height;
  const f = (1 - Math.cos(phase)) / 2;
  const color = '#92dfd0';
  g.clearRect(0, 0, w, h);
  g.fillStyle = '#0c1a2e'; g.fillRect(0, 0, w, h);
  g.strokeStyle = '#496784'; g.lineWidth = 2;
  g.beginPath(); g.moveTo(30, 244); g.lineTo(w - 30, 244); g.stroke();
  const hip = [185 - 24 * f, 121 + 49 * f], shoulder = [180 + 22 * f, 67 + 59 * f];
  const positions = exercise === 'squats'
    ? [[shoulder[0], shoulder[1] - 23], shoulder, [208 + 30 * f, 102 + 25 * f], [226 + 35 * f, 125 + 12 * f],
       hip, [189 + 32 * f, 179 + 22 * f], [187, 236]]
    : [[104, 120 + (exercise === 'pushups' ? 42 * f : 0)], [129, 143 + (exercise === 'pushups' ? 43 * f : 0)],
       [117 + (exercise === 'pushups' ? 38 * f : 42), 190], [129, 236], [214, 176 + (exercise === 'pushups' ? 24 * f : 0)], [280, 207], [342, 236]];
  g.strokeStyle = color; g.lineWidth = 5; g.lineCap = 'round'; g.lineJoin = 'round';
  for (const chain of [[0,1,2,3], [1,4,5,6]]) {
    g.beginPath();
    chain.forEach((n, i) => i ? g.lineTo(...positions[n]) : g.moveTo(...positions[n]));
    g.stroke();
  }
  g.fillStyle = color;
  positions.forEach(([x,y], i) => { g.beginPath(); g.arc(x, y, i === 0 ? 12 : 5, 0, 2 * Math.PI); g.fill(); });
}

export async function mount(root, tool, { alive }) {
  const fileMode = tool === 'video', demoMode = tool === 'demo', circuit = tool === 'circuit';
  const selectable = fileMode || demoMode;
  const choices = demoMode ? ['squats', 'pushups', 'plank'] : Object.keys(NAMES);
  const uid = state.me.id;
  root.innerHTML = `<section class="card vision-panel"><p class="muted">${esc(hints[tool])}</p><p class="muted">Кадры обрабатываются на устройстве. В историю можно сохранить только итог.</p>
    <div class="vision-actions">${selectable ? `<label>Упражнение <select id="vs-ex">${choices.map(id => `<option value="${id}">${esc(NAMES[id])}</option>`).join('')}</select></label>` : ''}
      ${circuit ? '<label>Круги <select id="vs-rounds"><option value="1">1 круг</option><option value="2">2 круга</option><option value="3">3 круга</option></select></label>' : ''}
      ${fileMode ? '<label id="vs-variant-group" class="hidden">Вариант пресса <select id="vs-variant"><option value="crunch">Скручивания</option><option value="situp">Подъёмы корпуса</option></select></label>' : ''}
      ${fileMode ? '<label>Видео <input id="vs-file" type="file" accept="video/*"></label><button type="button" class="btn" id="vs-area" disabled>Выбрать область участника</button><label id="vs-sides" class="hidden">Ориентация видео <select id="vs-mirror"><option value="">Не указана</option><option value="normal">Обычная запись</option><option value="mirrored">Зеркальная запись</option></select></label>' : ''}
      ${demoMode ? '<label>Скорость <select id="vs-rate"><option value="0.5">×0,5</option><option value="0.75">×0,75</option><option value="1" selected>×1</option></select></label>' : ''}
      <button id="vs-start" class="btn primary">${icon(fileMode ? 'play' : 'camera', 17)} ${fileMode ? 'Разобрать видео' : 'Начать с камерой'}</button>
      <button id="vs-stop" class="btn" disabled>Завершить</button>
      <button id="vs-lighter" class="btn hidden">Лёгкая модель</button>
      ${fileMode ? '' : '<a class="btn hidden" id="vs-manual" href="#/prep/sport">Подготовка без камеры</a>'}
    </div>
    <div class="vision-sport-stage ${demoMode ? 'with-demo' : ''}">
      <div class="vision-video"><video playsinline muted aria-label="${fileMode ? 'Запись упражнения' : 'Камера тренировки'}"></video><canvas id="vs-skeleton" aria-hidden="true"></canvas></div>
      ${demoMode ? '<div class="vision-demo"><canvas id="vs-demo" width="420" height="265" aria-label="Демонстрация движения"></canvas><button type="button" id="vs-demo-toggle" class="btn sm">Пауза демонстрации</button></div>' : ''}
    </div>
    ${fileMode ? '<canvas id="vs-area-preview" class="vision-canvas select-area hidden" aria-label="Выделите участника"></canvas><p id="vs-area-note" class="muted small hidden"></p><div id="vs-coverage" aria-live="off"></div>' : ''}
    <div id="vs-metrics" class="vision-metrics"></div>
    <p id="vs-status" class="vision-status" role="status" aria-live="polite"></p>
    <div id="vs-result"></div><button id="vs-save" class="btn primary hidden">Сохранить в историю</button>
    ${fileMode ? '<div id="vs-pose-review"></div>' : ''}
  </section>`;
  const $ = sel => root.querySelector(sel);
  const video = $('video'), skeleton = $('#vs-skeleton');
  const demo = $('#vs-demo'), status = $('#vs-status'), metrics = $('#vs-metrics');
  const startButton = $('#vs-start'), stopButton = $('#vs-stop'), save = $('#vs-save');
  const startLabel = startButton.innerHTML;
  const lighter = $('#vs-lighter'), manual = $('#vs-manual');
  const camera = new CameraManager(), renderer = new SkeletonRenderer(skeleton);
  const detector = new PoseDetector();
  const select = $('#vs-ex');
  const review = fileMode ? mountPoseReview($('#vs-pose-review'), video, alive) : null;
  const resize = new ResizeObserver(() => {
    const r = video.getBoundingClientRect();
    renderer.resize(r.width, r.height);
  });
  resize.observe(video);
  let url, loop, run = 0, started, active = false, preparing = false, suspendedAt = null, last = null, current;
  let summaries = [], circuitIndex = 0, restUntil = 0, frames = 0, quality = 0, lastPaint = -Infinity;
  let circuitPlan = [];
  let lastFrameTime = null;
  let decode = null, region, coverage = [], lastAssessed = false;
  let profile = fileMode ? 'heavy' : 'auto';
  let animation, phase = 0, tickAt, demoPaused = false;

  function paintDemo(t) {
    if (!alive()) return;
    if (!demoPaused) {
      phase += Math.min(70, t - (tickAt ?? t)) * Number($('#vs-rate').value) * .002;
      drawDemo(demo, select.value, phase);
    }
    tickAt = t;
    animation = requestAnimationFrame(paintDemo);
  }
  if (demo) {
    animation = requestAnimationFrame(paintDemo);
    $('#vs-demo-toggle').onclick = e => {
      demoPaused = !demoPaused;
      e.currentTarget.textContent = demoPaused ? 'Продолжить демонстрацию' : 'Пауза демонстрации';
    };
  }

  const report = text => { if (status.textContent !== text) status.textContent = text; };
  const clock = () => fileMode ? video.currentTime * 1000 : performance.now();
  if (fileMode) {
    select.onchange = () => {
      $('#vs-variant-group').classList.toggle('hidden', select.value !== 'abs');
      $('#vs-sides').classList.toggle('hidden', !['lunges', 'balance'].includes(select.value));
    };
    const preview = $('#vs-area-preview');
    const note = $('#vs-area-note');
    const file = $('#vs-file');
    const area = $('#vs-area');
    area.onclick = () => {
      if (!url || active || preparing || video.readyState < 2) return;
      const scale = Math.min(1, 960 / Math.max(video.videoWidth, video.videoHeight));
      preview.width = Math.round(video.videoWidth * scale);
      preview.height = Math.round(video.videoHeight * scale);
      drawRegion();
      preview.classList.remove('hidden');
      note.classList.remove('hidden');
      note.textContent = 'Обведите фигуру одного участника на кадре.';
    };
    function drawRegion() {
      const context = preview.getContext('2d');
      context.drawImage(video, 0, 0, preview.width, preview.height);
      if (!region) return;
      const [x, y, w, h] = region;
      context.setLineDash([7, 5]);
      context.strokeStyle = '#72ebff';
      context.lineWidth = 2;
      context.strokeRect(x * preview.width, y * preview.height, w * preview.width, h * preview.height);
    }
    pickRectangle(preview, coordinates => {
      if (active || preparing || !url) return;
      region = coordinates;
      drawRegion();
      note.textContent = 'Область выбрана. Запустите разбор.';
    });
    file.onchange = async () => {
      if (summaries.length && !save.classList.contains('hidden')) {
        file.value = '';
        report('Сначала сохраните текущий итог или обновите страницу.');
        return;
      }
      stop({ finish: false });
      if (url) { URL.revokeObjectURL(url); url = null; }
      video.removeAttribute('src');
      video.load();
      review.clear();
      region = undefined;
      coverage = [];
      preview.width = preview.height = 0;
      preview.classList.add('hidden');
      note.classList.add('hidden');
      $('#vs-coverage').replaceChildren();
      $('#vs-result').replaceChildren();
      area.disabled = true;
      if (!file.files[0]) return;
      const loading = new AbortController();
      decode = loading;
      startButton.disabled = true;
      stopButton.disabled = false;
      report('Открываю видео на устройстве…');
      try {
        const opened = await prepareVideo(video, file.files[0], { signal: loading.signal });
        if (loading !== decode || !alive()) { URL.revokeObjectURL(opened); return; }
        if (Number.isNaN(video.duration) || video.duration <= 0 || (Number.isFinite(video.duration) && video.duration > 300.5)) {
          URL.revokeObjectURL(opened);
          video.removeAttribute('src'); video.load();
          throw new Error('Выберите запись длительностью до 5 минут.');
        }
        url = opened;
        video.controls = true;
        area.disabled = false;
        report('Видео готово. Выберите область участника или разберите весь кадр.');
      } catch (error) {
        if (loading === decode && alive()) report(error.message);
      } finally {
        if (loading === decode) {
          decode = null;
          startButton.disabled = stopButton.disabled = !url;
          stopButton.disabled = true;
        }
      }
    };
  }

  function paintCoverage(t, complete = false) {
    if (!fileMode) return;
    const duration = Number.isFinite(video.duration) ? Math.min(300, video.duration) : video.ended ? t / 1000 : 300;
    const position = Math.min(duration, Math.max(0, t / 1000));
    const overview = $('#vs-coverage');
    if (!complete) {
      overview.innerHTML = `<label>Позиция в записи <progress max="${duration || 1}" value="${position}"></progress> ${formatTime(t)} / ${formatTime(duration * 1000)}</label>`;
      return;
    }
    appendCoverage(coverage, lastFrameTime ?? 0, t, 'skipped');
    const skipped = coverage.filter(entry => entry.kind === 'skipped');
    const assessed = coverage.some(entry => entry.kind === 'assessed');
    const partial = skipped.length || position < duration - .1;
    overview.innerHTML = `<p>${!assessed ? 'Итог неопределён: подходящие кадры не найдены.' : partial ? 'Частичный разбор.' : 'Разбор завершён.'}
      Обработано до ${formatTime(t)} из ${formatTime(duration * 1000)}.</p>`
      + (coverage.length ? `<details><summary>Оценённые и пропущенные отрезки</summary><ul>${coverage.map(entry =>
        `<li>${(entry.from / 1000).toFixed(1)}–${(entry.to / 1000).toFixed(1)} с · ${entry.kind === 'assessed' ? 'оценён' : 'пропущен'}</li>`
      ).join('')}</ul></details>` : '');
  }
  function begin(exercise, goal = null) {
    const variant = exercise === 'abs' ? ($('#vs-variant')?.value || 'crunch') : null;
    const tracker = movementTracker(exercise, { variant });
    current = { exercise, goal, variant, tracker, at: clock(), measured: 0, date: new Date().toISOString(), models: new Set() };
    last = null;
    lastFrameTime = null;
    lastAssessed = false;
  }
  function collect() {
    if (!current || !last || last.reps < 1) return;
    summaries.push({
      exercise: current.exercise, variant: current.variant, mode: 'standard',
      reps: last.reps, attempts: last.attempts || 0, goal: current.goal, duration_sec: Math.round((fileMode ? Math.max(0, clock() - current.at) : current.measured) / 1000),
      started_at: current.date, pose_model: current.models.size === 1 ? [...current.models][0] : null, vision_stats: last.stats || null,
      origin: fileMode ? 'video' : 'live',
    });
  }
  function stop({ finish = true } = {}) {
    run++;
    if (decode) { decode.abort(); decode = null; }
    if (finish && (active || suspendedAt !== null)) {
      collect();
      paintCoverage(clock(), true);
    }
    active = false; suspendedAt = null;
    startButton.innerHTML = startLabel;
    loop?.stop(); loop = null;
    camera.stop(); video.pause();
    if (!fileMode) renderer.clear();
    if (fileMode) { video.controls = true; $('#vs-area').disabled = !url; }
    startButton.disabled = preparing; stopButton.disabled = true;
    root.querySelectorAll('input, select:not(#vs-rate)').forEach(el => { el.disabled = false; });
    if (!finish) return;
    if (summaries.length) {
      $('#vs-result').innerHTML = `<div class="list vision-results">${summaries.map(w =>
        `<div class="li"><span class="grow">${esc(NAMES[w.exercise])}</span><b>${w.reps}${['plank', 'balance'].includes(w.exercise) ? ' с' : ''}</b></div>`).join('')}</div>`;
      save.classList.remove('hidden');
      report(fileMode ? `Тело найдено в ${Math.round(100 * quality / Math.max(1, frames))}% обработанных кадров.` : 'Тренировка завершена. Можно сохранить результаты.');
    } else if (fileMode && frames && ['lunges', 'balance'].includes(current?.exercise) && !$('#vs-mirror').value) {
      report('Укажите ориентацию видео и повторите разбор, чтобы определить левую и правую ногу.');
    } else report(frames ? 'Завершённых повторений нет. Проверьте, видно ли тело целиком.' : 'Камера или анализ остановлены.');
  }

  function pauseLive(reason) {
    if (!active && suspendedAt === null) {
      if (preparing) stop({ finish: false });
      return;
    }
    run++;
    suspendedAt ??= clock();
    active = false;
    loop?.stop(); loop = null;
    camera.stop();
    renderer.clear();
    invalidateMotion();
    lastFrameTime = null;
    lastAssessed = false;
    startButton.disabled = preparing;
    startButton.textContent = 'Продолжить с камерой';
    stopButton.disabled = false;
    report(reason);
  }

  function invalidateMotion() {
    current?.tracker.drop?.();
    current?.tracker.resetCycle?.();
    current?.tracker.smoother?.reset();
    current?.tracker.gate?.forceRelock();
  }

  function update(frame, t) {
    if (fileMode && t >= 300_000) { stop(); return; }
    frames++;
    if (frame.lm) quality++;
    renderer.render({ frame, mirrored: false, fit: 'contain', videoW: video.videoWidth, videoH: video.videoHeight, showSkeleton: true });
    if (restUntil) {
      if (t < restUntil) { report(`Отдых ${Math.ceil((restUntil - t) / 1000)} с. Далее — ${NAMES[circuitPlan[circuitIndex].exercise]}.`); return; }
      restUntil = 0;
      begin(circuitPlan[circuitIndex].exercise, circuitPlan[circuitIndex].goal);
    }
    const from = lastFrameTime ?? (fileMode ? 0 : t);
    const gap = lastFrameTime !== null && t - lastFrameTime > 400;
    lastFrameTime = t;
    if (!frame.lm || gap) {
      invalidateMotion();
      lastAssessed = false;
      if (fileMode) {
        appendCoverage(coverage, from, t, 'skipped');
        lastAssessed = false;
        paintCoverage(t);
      }
      report(frame.candidates > 1 ? (fileMode ? 'В выбранной области несколько человек. Остановите разбор и уточните область участника.'
        : 'В зоне несколько человек. Останьтесь в кадре один.')
        : 'Подсчёт приостановлен. Проверьте видимость тела и исходное положение.');
      return;
    }
    if (detector.model) current.models.add(detector.model);
    const countBySide = fileMode && ['lunges', 'balance'].includes(current.exercise);
    const orientation = countBySide ? $('#vs-mirror').value : 'normal';
    if (!orientation) {
      invalidateMotion();
      appendCoverage(coverage, from, t, 'skipped');
      lastAssessed = false;
      paintCoverage(t);
      report('Укажите ориентацию видео, чтобы определить левую и правую ногу.');
      return;
    }
    const observed = orientation === 'mirrored' ? restoreAnatomicalSides(frame) : frame;
    const result = current.tracker.update({ ...observed, t });
    last = result;
    const assessed = !['no-person', 'low-visibility'].includes(result.status) && result.tracking !== 'relocking';
    if (fileMode) appendCoverage(coverage, from, t, lastAssessed && assessed ? 'assessed' : 'skipped');
    else if (lastAssessed && assessed) current.measured += t - from;
    lastAssessed = assessed;
    if (t - lastPaint > 100) {
      lastPaint = t;
      if (fileMode) paintCoverage(t);
      const seconds = ['balance', 'plank'].includes(current.exercise);
      const s = result.stats;
      metrics.innerHTML = metric(NAMES[current.exercise], `${result.reps}${seconds ? ' с' : ''}${current.goal ? ` / ${current.goal}` : ''}`)
        + (s && current.exercise === 'rope' ? metric('Темп, прыжков / мин', s.pace || '—') + metric('Лучшая серия', s.longest)
          : s ? metric('Левая', `${s.left}${seconds ? ' с' : ''}`) + metric('Правая', `${s.right}${seconds ? ' с' : ''}`) : '')
        + metric(fileMode ? 'Позиция в записи' : 'Время', formatTime(t - started));
      report(frame.lm ? (result.hint || 'Движение в кадре.') : 'Покажите тело целиком.');
    }
    if (circuit && result.reps >= current.goal) {
      collect(); last = null;
      circuitIndex++;
      if (circuitIndex === circuitPlan.length) stop();
      else restUntil = t + 25000;
    }
  }

  startButton.onclick = async () => {
    if (active || preparing || startButton.disabled) return;
    if (fileMode && !url) { report('Сначала откройте видео.'); return; }
    if (summaries.length && !save.classList.contains('hidden') && suspendedAt === null) {
      if (!fileMode || save.disabled) {
        report('Сначала сохраните результаты текущего подхода.');
        return;
      }
      startButton.disabled = true;
      save.disabled = true;
      const revision = run;
      const discard = await confirmDialog('Отказаться от несохранённого итога и разобрать этот файл заново?', {
        title: 'Повторный разбор', okLabel: 'Разобрать заново',
      });
      if (!alive() || revision !== run) return;
      save.disabled = startButton.disabled = false;
      if (!discard) return;
      summaries = [];
      save.classList.add('hidden');
      $('#vs-result').replaceChildren();
    }
    const marker = ++run;
    preparing = true; startButton.disabled = true; stopButton.disabled = false;
    if (fileMode) {
      $('#vs-area').disabled = true;
      $('#vs-area-preview').classList.add('hidden');
      coverage = []; lastAssessed = false;
    }
    root.querySelectorAll('input, select:not(#vs-rate)').forEach(el => { el.disabled = true; });
    report('Подготавливаю модель позы…');
    try {
      manual?.classList.add('hidden');
      lighter.classList.add('hidden');
      await detector.init({ model: profile });
      if (!alive() || marker !== run) return;
      if (fileMode) {
        video.currentTime = 0;
        video.controls = false;
        video.playbackRate = .75;
        await video.play();
      } else {
        await camera.start(video, { width: 960, height: 720 });
      }
      if (!alive() || marker !== run) { camera.stop(); video.pause(); return; }
      if (suspendedAt !== null) {
        if (restUntil) restUntil += clock() - suspendedAt;
        suspendedAt = null;
      } else {
        circuitIndex = restUntil = frames = quality = 0;
        circuitPlan = circuit ? Array.from({ length: Number($('#vs-rounds').value) }, () => CIRCUIT).flat() : [];
        lastPaint = -Infinity;
        summaries = [];
        $('#vs-result').textContent = '';
        started = clock();
        begin(circuit ? circuitPlan[0].exercise : selectable ? select.value : tool, circuit ? circuitPlan[0].goal : null);
      }
      lastAssessed = false;
      startButton.innerHTML = startLabel;
      active = true;
      loop = new DetectionLoop({
        video, detect: (v, ts) => detector.detect(v, ts, region), minIntervalMs: 17,
        onFrame: (frame, stats) => {
          if (stats.degraded && detector.model !== 'lite') lighter.classList.remove('hidden');
          update(frame, clock());
        },
        onStall: fileMode ? undefined : () => pauseLive('Кадры прервались. Включите камеру, чтобы продолжить.'),
        onError: () => {
          if (fileMode) { stop(); report('Не удалось продолжить распознавание. Попробуйте другую запись.'); }
          else pauseLive('Распознавание прервалось. Включите камеру, чтобы продолжить.');
        },
      });
      loop.start();
    } catch (error) {
      if (marker !== run || !alive()) return;
      if (suspendedAt === null) stop({ finish: false });
      else camera.stop();
      report(error.message);
      if (profile !== 'lite') lighter.classList.remove('hidden');
      manual?.classList.remove('hidden');
    } finally {
      preparing = false;
      if (!active && alive()) startButton.disabled = false;
    }
  };
  lighter.onclick = async () => {
    if (profile === 'lite') return;
    profile = 'lite';
    lighter.classList.add('hidden');
    if (!active || !loop) { report('Выбрана лёгкая модель. Запустите анализ.'); return; }
    const currentRun = run;
    const switchedAt = clock();
    loop.stop();
    if (fileMode) video.pause();
    invalidateMotion();
    lastFrameTime = null;
    lastAssessed = false;
    report('Загружаю лёгкую модель. Прежний итог сохранён.');
    try {
      await detector.init({ model: profile });
      if (currentRun !== run || !alive()) return;
      if (fileMode) await video.play();
      if (currentRun === run && active) {
        if (restUntil && !fileMode) restUntil += clock() - switchedAt;
        loop?.start();
      }
    } catch {
      if (currentRun !== run || !alive()) return;
      if (fileMode) { stop(); report('Лёгкая модель не запустилась. Повторите при стабильном подключении.'); }
      else pauseLive('Лёгкая модель не запустилась. Включите камеру, чтобы продолжить.');
      manual?.classList.remove('hidden');
    }
  };
  const orientation = () => {
    if (fileMode || !active) return;
    invalidateMotion();
    lastFrameTime = null;
    lastAssessed = false;
    report('Изменился ракурс. Снова займите исходную позу.');
  };
  window.addEventListener('orientationchange', orientation);
  stopButton.onclick = () => stop();
  video.onended = () => { if (active) stop(); };
  camera.onEnded = () => pauseLive('Камера отключилась. Включите её снова, чтобы продолжить.');
  save.onclick = async () => {
    save.disabled = true;
    let queued = false;
    try {
      for (const workout of summaries) {
        if (state.me?.id !== uid) break;
        if (!workout.saved) workout.saved = (await saveWorkout(uid, workout)).saved;
        queued ||= workout.saved === 'local';
      }
      if (!alive()) return;
      save.classList.add('hidden');
      report(queued ? 'Результаты на устройстве. История отправит их при подключении.' : 'Результаты сохранены в истории тренировок.');
      toast(queued ? 'Итог сохранён на устройстве' : 'Тренировка сохранена', 'ok');
    } catch (error) { if (alive()) report(error.message); }
    finally { save.disabled = false; }
  };
  const pauseHidden = () => {
    if (!document.hidden) return;
    if (fileMode) { if (preparing || active || decode) stop(); }
    else pauseLive('Вкладка скрыта. Включите камеру, чтобы продолжить.');
  };
  document.addEventListener('visibilitychange', pauseHidden);
  onLeave(root, () => {
    stop({ finish: false }); detector.dispose(); resize.disconnect();
    document.removeEventListener('visibilitychange', pauseHidden);
    window.removeEventListener('orientationchange', orientation);
    cancelAnimationFrame(animation);
    if (url) URL.revokeObjectURL(url);
    video.removeAttribute('src'); video.load();
  });
}

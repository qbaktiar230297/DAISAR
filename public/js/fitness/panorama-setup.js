// Настройка панорамы: автосовмещение и калибровка объектива (OpenCV в фоновом потоке), синхронизация кадров и ручная правка
// каждой камеры. Все изменения сразу видны на панораме и сохраняются в этом браузере.
import { icon, esc } from '../ui.js';
import { bendTerms, defaultCameras, LIMITS, turnAll } from './stitch.js';
import { cameraAt } from './panorama.js';

const FIELDS = [
  { key: 'yaw', label: 'Поворот, °', step: 0.1 }, { key: 'pitch', label: 'Наклон, °', step: 0.1 }, { key: 'roll', label: 'Крен, °', step: 0.1 },
  { key: 'fov', label: 'Угол обзора, °', step: 0.1 }, { key: 'k1', label: 'Искажение объектива', step: 0.005 },
  { key: 'light', label: 'Яркость', step: 0.05 }, { key: 'delay', label: 'Задержка, мс', step: 10 },
];
const WHOLE = { yaw: [-60, 60], pitch: [-30, 30], roll: [-30, 30] }; // «вся панорама»: доворот от текущего положения
const BOARD_SHOTS = 14, SYNC_MS = 10000;
const RAD = Math.PI / 180;
const number = (value, digits = 1) => value.toLocaleString('ru-RU', { maximumFractionDigits: digits });

function openWorker() {
  const worker = new Worker('/js/fitness/stitch-worker.js'), waiting = new Map();
  let last = 0;
  const fail = message => { for (const call of waiting.values()) call.reject(new Error(message)); waiting.clear(); };
  worker.onmessage = ({ data }) => { const call = waiting.get(data.id); waiting.delete(data.id); if (data.error) call?.reject(new Error(data.error)); else call?.resolve(data.result); };
  worker.onerror = () => fail('OpenCV не загрузился. Проверьте соединение и повторите.');
  return {
    call: (message, transfer = []) => new Promise((resolve, reject) => { waiting.set(++last, { resolve, reject }); worker.postMessage({ ...message, id: last }, transfer); }),
    stop: () => { worker.terminate(); fail('Остановлено.'); },
  };
}

/** getPanorama() — открытая панорама; onChange(cameras) — сохранить настройки; onToggle(open) — панель открыта или закрыта. */
export function mountPanoramaSetup(host, { getPanorama, onChange, onToggle = () => {} }) {
  let open = false, selected = 0, busy = null, worker = null, whole = null, seams = true, saveTimer = null;
  host.innerHTML = `<div class="fit-3d-head"><h2 id="panoSetupTitle">Настройка камер</h2><button type="button" class="btn ghost sm" data-pano="close">${icon('check', 15)} Готово</button></div>
    <p class="small muted">Поставьте камеры рядом веером, чтобы соседние кадры совпадали на 20–30 %. Затем нажмите «Совместить автоматически».</p>
    <div class="fit-3d-tools">
      <button type="button" class="btn primary sm" data-pano="align">Совместить автоматически</button>
      <button type="button" class="btn ghost sm" data-pano="sync">Синхронизировать кадры</button>
      <button type="button" class="btn ghost sm" data-pano="seams" aria-pressed="true">Показать швы</button>
      <button type="button" class="btn ghost sm" data-pano="reset">Сбросить</button>
      <button type="button" class="btn ghost sm" data-pano="stop" hidden>Остановить</button>
    </div>
    <p class="small fit-pano-note" role="status" data-pano-note></p>
    <div class="seg fit-pano-tabs" role="group" aria-label="Какую камеру настраивать"></div>
    <div class="fit-pano-fields"></div>
    <div class="fit-3d-tools" data-pano-camera>
      <button type="button" class="btn ghost sm" data-pano="flip">Перевернуть на 180°</button>
      <button type="button" class="btn ghost sm" data-pano="off" aria-pressed="false">Убрать из панорамы</button>
      <button type="button" class="btn ghost sm" data-pano="lens">Измерить объектив по доске</button>
      <a class="btn ghost sm" href="/img/charuco-6x4.png" target="_blank" rel="noopener">Доска для печати</a>
    </div>`;
  const find = selector => host.querySelector(selector), note = find('[data-pano-note]'), tabs = find('.fit-pano-tabs'), fields = find('.fit-pano-fields');
  const button = name => find(`[data-pano="${name}"]`);
  const say = (text, kind = '') => { note.textContent = text; note.dataset.kind = kind; };
  const cameras = () => getPanorama().cameras, nameOf = index => getPanorama().sources[index]?.name ?? '';

  function apply(next, { frame = false } = {}) {
    const panorama = getPanorama();
    if (frame) panorama.holdFrame(false);
    panorama.adjust(next);
    if (frame) panorama.holdFrame(open);
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => onChange(next), 300);
  }
  const change = patch => apply(cameras().map((camera, i) => (i === selected ? { ...camera, ...patch } : camera)));

  function drawGuide() {
    const panorama = getPanorama();
    if (!panorama) return;
    panorama.guide = open && seams ? { selected: panorama.active.findIndex(({ index }) => index === selected) } : null;
    panorama.redraw();
  }
  function values() { return whole ? whole.turn : cameras()[selected]; }
  function showValues() {
    const current = values();
    for (const row of fields.children) for (const input of row.querySelectorAll('input')) if (input !== document.activeElement) input.value = String(Number(current[row.dataset.key].toFixed((input.step.split('.')[1] ?? '').length)));
  }
  function render() {
    const list = cameras();
    selected = whole ? -1 : Math.min(Math.max(0, selected), list.length - 1);
    tabs.innerHTML = list.map((camera, i) => `<button type="button" class="${i === selected ? 'on' : ''}" aria-pressed="${i === selected}" data-tab="${i}">${esc(nameOf(i))}${camera.off ? ' (выкл.)' : ''}</button>`).join('')
      + `<button type="button" class="${whole ? 'on' : ''}" aria-pressed="${!!whole}" data-tab="-1">Вся панорама</button>`;
    fields.innerHTML = FIELDS.filter(({ key }) => !whole || WHOLE[key]).map(({ key, label, step }) => {
      const [low, high] = whole ? WHOLE[key] : LIMITS[key];
      return `<div class="fit-pano-field" data-key="${key}"><label for="pano-${key}">${label}</label><input type="range" id="pano-${key}" min="${low}" max="${high}" step="${step}"><input type="number" class="input" aria-label="${label}, точное значение" min="${low}" max="${high}" step="${step}"></div>`;
    }).join('');
    find('[data-pano-camera]').hidden = !!whole;
    if (!whole) {
      button('off').textContent = list[selected].off ? 'Вернуть в панораму' : 'Убрать из панорамы';
      button('off').setAttribute('aria-pressed', String(!!list[selected].off));
    }
    showValues(); drawGuide();
  }
  function setBusy(name) {
    busy = name;
    for (const item of ['align', 'sync', 'lens', 'reset', 'flip', 'off']) button(item).disabled = !!name;
    button('stop').hidden = !['sync', 'lens'].includes(name);
  }

  // ---- OpenCV ----
  async function align() {
    const panorama = getPanorama();
    say('Загружаю OpenCV и ищу одинаковые детали в соседних кадрах…');
    const images = await panorama.grab(panorama.active.map(({ camera }) => camera.id));
    if (images.length < 2) { say('Для совмещения нужны хотя бы две работающие камеры.', 'warn'); return; }
    worker ??= openWorker();
    const list = images.map(({ id }) => cameras().find(camera => camera.id === id));
    const result = await worker.call({ type: 'align', images: images.map(item => item.image), cameras: list }, images.map(item => item.image));
    if (!open) return;
    if (!result) { say('Общих деталей не нашлось. Поверните камеры так, чтобы соседние кадры совпадали на четверть, и проверьте свет.', 'warn'); return; }
    const found = new Map(result.joined.map(i => [result.cameras[i].id, result.cameras[i]]));
    apply(cameras().map(camera => { const { yaw, pitch, roll, fov, k1, k2, cx, cy } = found.get(camera.id) ?? camera; return { ...camera, yaw, pitch, roll, fov, k1, k2, cx, cy }; }), { frame: true });
    const missed = list.filter(camera => !found.has(camera.id)).map(camera => nameOf(cameras().findIndex(item => item.id === camera.id)));
    if (missed.length) say(`Совмещено камер: ${found.size} из ${list.length}. Не нашлось общих деталей с другими у камеры: ${missed.join(', ')}. Поверните её ближе к соседней.`, 'warn');
    else say(`Совмещено камер: ${found.size} из ${list.length}, расхождение ${number(Math.max(result.error, 0.1))} пикс. Больше не двигайте камеры.`, 'ok');
  }
  async function measureLens() {
    const panorama = getPanorama(), index = selected, { id } = cameras()[index];
    worker ??= openWorker();
    say('Загружаю OpenCV…');
    for (let restart = true, count = 0; count < BOARD_SHOTS; restart = false) {
      const [shot] = await panorama.grab([id]);
      if (!shot) { say('Камера не передаёт видео.', 'warn'); return; }
      const result = await worker.call({ type: 'board', image: shot.image, restart }, [shot.image]);
      if (busy !== 'lens') return;
      count = result.count;
      say(`Снимков: ${count} из ${BOARD_SHOTS}. ${!result.seen ? 'Доска не видна: покажите её целиком, без бликов.' : result.fresh ? 'Есть. Передвиньте доску в другую часть кадра.' : 'Передвиньте или наклоните доску, особенно ближе к краям кадра.'}`);
      await new Promise(resolve => setTimeout(resolve, 350));
    }
    say('Считаю объектив…');
    const { error, ...measured } = await worker.call({ type: 'lens' });
    if (busy !== 'lens') return;
    if (!(error < 2) || !(measured.fov >= LIMITS.fov[0] && measured.fov <= LIMITS.fov[1])) { say('Не получилось: доска была неровной или двигалась. Повторите медленнее.', 'warn'); return; }
    apply(cameras().map((camera, i) => (i === index ? { ...camera, ...measured, board: true } : camera)), { frame: true });
    say(`Объектив измерен: угол обзора ${number(measured.fov)}°, погрешность ${number(error, 2)} пикс. Теперь совместите камеры.`, 'ok');
  }
  async function synchronize() {
    say('Пройдите перед камерами туда и обратно через места, где соседние кадры совпадают. Измеряю 10 секунд…');
    const delays = await getPanorama().measureDelays(SYNC_MS);
    if (busy !== 'sync') return;
    if (!delays) { say('Движения в общих зонах не хватило. Повторите и пройдите через них дважды.', 'warn'); return; }
    const found = new Map(delays.map(item => [item.id, Math.min(item.delay, LIMITS.delay[1])]));
    apply(cameras().map(camera => (found.has(camera.id) ? { ...camera, delay: found.get(camera.id) } : camera)));
    say(`Кадры синхронизированы: ${cameras().map((camera, i) => (found.has(camera.id) ? `${nameOf(i)} +${camera.delay} мс` : null)).filter(Boolean).join(', ')}.`, 'ok');
  }

  const actions = {
    align, lens: measureLens, sync: synchronize,
    close: () => toggle(false),
    stop: () => { setBusy(null); say('Остановлено.'); },
    seams: () => { seams = !seams; button('seams').setAttribute('aria-pressed', String(seams)); drawGuide(); },
    reset: () => { apply(defaultCameras(cameras().map(camera => camera.id)).map((camera, i) => ({ ...camera, aspect: cameras()[i].aspect })), { frame: true }); say('Настройки камер сброшены.'); },
    flip: () => { const { roll } = cameras()[selected]; change({ roll: roll > 0 ? roll - 180 : roll + 180 }); },
    off: () => {
      const { off, ...camera } = cameras()[selected];
      if (!off && getPanorama().active.length < 2) { say('В панораме должна остаться хотя бы одна камера.', 'warn'); return; }
      apply(cameras().map((item, i) => (i === selected ? { ...camera, ...(off ? {} : { off: true }) } : item)), { frame: true });
    },
  };
  host.addEventListener('click', async event => {
    const tab = event.target.closest('[data-tab]')?.dataset.tab, name = event.target.closest('[data-pano]')?.dataset.pano;
    if (tab !== undefined) { choose(Number(tab)); return; }
    if (!actions[name] || (busy && name !== 'stop' && name !== 'close' && name !== 'seams')) return;
    const long = ['align', 'lens', 'sync'].includes(name);
    if (long) setBusy(name);
    try { await actions[name](); } catch (error) { if (open) say(error.message, 'warn'); }
    if (long && busy === name) setBusy(null);
    if (open && getPanorama()) render();
  });
  function choose(index) {
    whole = index < 0 ? { base: cameras(), turn: { yaw: 0, pitch: 0, roll: 0 } } : null;
    selected = index;
    render();
  }
  function set(key, value) {
    if (!Number.isFinite(value)) return;
    if (whole) { whole.turn[key] = value; apply(turnAll(whole.base, whole.turn)); }
    else change(key === 'k1' ? { ...bendTerms(value), board: false } : { [key]: value, ...(key === 'fov' ? { board: false } : {}) });
    showValues();
  }
  fields.addEventListener('input', event => {
    const { min, max, value } = event.target;
    if (value !== '') set(event.target.closest('[data-key]').dataset.key, Math.min(Number(max), Math.max(Number(min), Number(value))));
  });

  // ---- перетаскивание камеры прямо на панораме ----
  let drag = null;
  function down(event) {
    const panorama = getPanorama();
    if (!open || !panorama || busy) return;
    const box = event.currentTarget.getBoundingClientRect(), index = cameraAt(panorama, (event.clientX - box.left) / box.width, (event.clientY - box.top) / box.height);
    if (index < 0) return;
    choose(index);
    const { yaw, pitch } = cameras()[index], { left, right, top, bottom } = panorama.bounds;
    drag = { x: event.clientX, y: event.clientY, yaw, pitch, across: (right - left) / box.width / RAD, down: (bottom - top) / box.height / RAD };
    event.currentTarget.setPointerCapture(event.pointerId);
  }
  function move(event) {
    if (!drag) return;
    const yaw = drag.yaw + (event.clientX - drag.x) * drag.across, pitch = drag.pitch - (event.clientY - drag.y) * drag.down;
    change({ yaw: ((yaw + 180) % 360 + 360) % 360 - 180, pitch: Math.min(LIMITS.pitch[1], Math.max(LIMITS.pitch[0], pitch)) });
    showValues();
  }
  const up = () => { drag = null; };

  function toggle(next) {
    if (next === open || (next && !getPanorama())) return;
    open = next; host.hidden = !open; whole = null;
    const panorama = getPanorama();
    panorama?.holdFrame(open);
    if (open) { selected = Math.max(0, selected); setBusy(null); say(''); render(); } else { setBusy(null); worker?.stop(); worker = null; drawGuide(); }
    onToggle(open);
  }
  return {
    toggle, get open() { return open; },
    /** canvas — картинка панорамы: камеру можно двигать мышью или пальцем. */
    attach(canvas) { canvas.addEventListener('pointerdown', down); canvas.addEventListener('pointermove', move); canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', up); },
    dispose() { clearTimeout(saveTimer); worker?.stop(); worker = null; },
  };
}

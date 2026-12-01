import { get, post } from '../api.js';
import { esc } from '../ui.js';
import { CameraManager } from '../fitness/camera.js';
import { recognizeCanvas } from '../docscan/ocr.js';
import { modelClient } from './model-client.js';
import { canvasBlob, copyCanvas, download, imageCanvas, loadRoomDetector, MAX_ROOM_PEOPLE, onLeave, pickRectangle, prepareVideo, readQr, surface } from './media.js';

const imageInput = (id, label) => `<label>${label}<input type="file" id="${id}" accept="image/*"></label>`;
const date = iso => new Intl.DateTimeFormat('ru-RU', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(iso));
const sourceMarkup = label => `<div class="vision-actions">${imageInput('vc-image', label)}
  <button id="vc-camera" class="btn">Включить камеру</button><button id="vc-shot" class="btn hidden">Снять кадр</button></div>
  <div id="vc-live" class="vision-video hidden"><video muted playsinline aria-label="Предпросмотр камеры"></video><canvas id="vc-overlay" aria-hidden="true"></canvas></div>`;

function photoSource(root, { bind, alive, report }, receive, { guide = () => {} } = {}) {
  const camera = new CameraManager(), view = root.querySelector('#vc-live'), video = view.querySelector('video');
  const overlay = view.querySelector('canvas'), input = root.querySelector('#vc-image'), button = root.querySelector('#vc-camera'), shot = root.querySelector('#vc-shot');
  let revision = 0, paused = false;
  function stop() {
    revision++;
    camera.stop(); view.classList.add('hidden'); shot.classList.add('hidden');
    button.textContent = 'Включить камеру';
  }
  bind('#vc-camera', async () => {
    if (camera.active) { stop(); return; }
    const id = ++revision;
    paused = false;
    await camera.start(video, { facing: 'environment', width: 1280, height: 960 });
    if (id !== revision || !alive() || paused) { camera.stop(); return; }
    view.classList.remove('hidden'); shot.classList.remove('hidden');
    button.textContent = 'Выключить камеру';
    if (video.videoWidth) guide(overlay, video);
  });
  video.addEventListener('resize', () => { if (camera.active) guide(overlay, video); });
  bind('#vc-shot', async () => {
    if (!camera.active || !video.videoWidth) throw new Error('Дождитесь кадра с камеры.');
    const canvas = surface(video.videoWidth, video.videoHeight);
    canvas.getContext('2d').drawImage(video, 0, 0);
    stop();
    await receive(canvas);
  });
  input.onchange = async () => {
    const file = input.files[0];
    if (!file) return;
    stop();
    const id = revision;
    try {
      const frame = await imageCanvas(file);
      if (alive() && id === revision) await receive(frame);
    } catch (error) { if (id === revision) report(error.message, true); }
  };
  camera.onEnded = stop;
  const visibility = () => { if (document.hidden) { paused = true; stop(); } };
  document.addEventListener('visibilitychange', visibility);
  onLeave(root, () => { stop(); document.removeEventListener('visibilitychange', visibility); });
  return { overlay, video };
}

function inventory(root, ctx) {
  const { bind, report, alive, query } = ctx;
  root.innerHTML = `<p class="muted">Отсканируйте QR-код, сфотографируйте инвентарный номер или введите его вручную. Карточки и журнал выдачи доступны в вашем аккаунте.</p>
    ${sourceMarkup('Фото этикетки')}
    <label>Код оборудования <input id="vc-code" maxlength="180" autocomplete="off" value="${esc(String(query.code || '').slice(0, 180))}"></label>
    <div class="vision-actions"><button id="vc-search" class="btn primary">Открыть карточку</button><button id="vc-list" class="btn">Моё оборудование</button></div>
    <div id="vc-result"></div>`;
  const $ = sel => root.querySelector(sel), code = $('#vc-code'), result = $('#vc-result');
  async function find() {
    const key = code.value.trim();
    if (!key) throw new Error('Отсканируйте QR-код или введите номер.');
    const data = await get(`/api/vision/inventory?code=${encodeURIComponent(key)}`);
    if (!alive()) return;
    const { item, events } = data;
    if (!item) {
      result.innerHTML = `<p>Для кода <b>${esc(key)}</b> пока нет карточки.</p>
        <label>Название оборудования <input id="vc-title" maxlength="120"></label><button id="vc-add" class="btn primary">Добавить оборудование</button>`;
      bind('#vc-add', async () => { await post('/api/vision/inventory', { code: key, title: $('#vc-title').value }); code.value = key; await find(); report('Карточка создана.'); });
      return;
    }
    result.innerHTML = `<h3>${esc(item.title)}</h3><p class="muted">${esc(item.code)} · ${item.holder ? 'Выдано: ' + esc(item.holder) : 'На месте'}</p>
      ${item.holder ? '<button class="btn primary" id="vc-op">Отметить возврат</button>' : '<label>Кому выдать <input id="vc-holder" maxlength="100"></label><button class="btn primary" id="vc-op">Отметить выдачу</button>'}
      <a class="btn" href="#/equipment/condition?code=${encodeURIComponent(item.code)}">Сравнить состояние по фото</a>
      <div class="vision-results">${events.map(e => `<div class="li wrap"><b>${e.action === 'issue' ? 'Выдача' : 'Возврат'}</b><span class="grow">${esc(e.holder)}</span><time>${esc(date(e.created_at))}</time></div>`).join('')}</div>`;
    bind('#vc-op', async () => {
      await post(`/api/vision/inventory/${item.id}/operation`, { action: item.holder ? 'return' : 'issue', holder: $('#vc-holder')?.value });
      code.value = item.code; await find();
      report(item.holder ? 'Возврат записан.' : 'Выдача записана.');
    });
  }
  photoSource(root, ctx, async canvas => {
    let value = await readQr(canvas);
    const fromQr = !!value;
    if (!value) {
      report('В кадре нет QR-кода. Читаю номер на этикетке…');
      const { text } = await recognizeCanvas(canvas);
      const codes = text.toUpperCase().match(/[A-ZА-ЯЁ0-9]+(?:[-_.][A-ZА-ЯЁ0-9]+)*/g) || [];
      const guess = [...new Set(codes.filter(s => s.length >= 4 && s.length <= 48 && /\d/.test(s)))];
      if (guess.length === 1) value = guess[0];
    }
    if (!alive()) return;
    if (!value) { report('Не удалось однозначно прочитать код. Снимите этикетку крупнее или введите номер.', true); return; }
    if (value.length > 180 || /[\u0000-\u001f\u007f]/.test(value)) throw new Error('QR-код содержит неподдерживаемое значение.');
    code.value = value;
    if (fromQr) { report('QR-код считан.'); await find(); }
    else report('Номер распознан. Проверьте его и откройте карточку.');
  });
  bind('#vc-search', find);
  if (code.value) $('#vc-search').click();
  bind('#vc-list', async () => {
    const { items } = await get('/api/vision/inventory');
    if (!alive()) return;
    result.innerHTML = items.length ? items.map((item, i) => `<button class="btn vision-equipment" data-index="${i}"><b>${esc(item.title)}</b><span>${esc(item.code)} · ${item.holder ? 'выдано' : 'на месте'}</span></button>`).join('') : '<p class="muted">Оборудование пока не добавлено.</p>';
    items.forEach((item, i) => bind(`[data-index="${i}"]`, async () => { code.value = item.code; await find(); }));
  });
}

function drawCover(ctx, image, w, h, dx = 0, dy = 0) {
  const scale = Math.max(w / image.width, h / image.height);
  const width = image.width * scale, height = image.height * scale;
  ctx.drawImage(image, (w - width) / 2 + dx * w, (h - height) / 2 + dy * h, width, height);
}

function photo(root, ctx) {
  const { bind, report, alive, query } = ctx;
  const code = String(query.code || '').slice(0, 180);
  root.innerHTML = `${code ? `<p><b>Код оборудования:</b> ${esc(code)}</p>` : ''}<p class="muted">Загрузите первый снимок. Его полупрозрачный контур поможет выставить камеру для второго снимка.</p>
    ${imageInput('vc-before', 'Первый снимок')}${sourceMarkup('Второй снимок')}
    <label>Видимость второго снимка <input type="range" id="vc-mix" min="0" max="100" value="50"></label>
    <label>Сдвиг второго снимка по горизонтали <input type="range" id="vc-x" min="-20" max="20" value="0"></label>
    <label>Сдвиг второго снимка по вертикали <input type="range" id="vc-y" min="-20" max="20" value="0"></label>
    <canvas class="vision-canvas hidden" aria-label="Сравнение двух снимков" id="vc-preview"></canvas>
    <button class="btn primary" id="vc-download">Скачать «до и после»</button>`;
  const $ = sel => root.querySelector(sel), preview = $('#vc-preview'), first = $('#vc-before');
  let before, after;
  const offset = () => [Number($('#vc-x').value) / 100, Number($('#vc-y').value) / 100];
  function render() {
    const base = before || after;
    if (!base) return;
    preview.width = base.width; preview.height = base.height;
    const g = preview.getContext('2d');
    g.drawImage(base, 0, 0);
    if (before && after) {
      g.globalAlpha = Number($('#vc-mix').value) / 100;
      drawCover(g, after, base.width, base.height, ...offset());
      g.globalAlpha = 1;
    }
    preview.classList.remove('hidden');
  }
  function guide(canvas, video) {
    canvas.width = video.videoWidth; canvas.height = video.videoHeight;
    if (!before) return;
    const edges = surface(canvas.width, canvas.height), g = edges.getContext('2d');
    drawCover(g, before, edges.width, edges.height);
    const source = g.getImageData(0, 0, edges.width, edges.height);
    const out = g.createImageData(edges.width, edges.height);
    const y = i => source.data[4*i] * .3 + source.data[4*i+1] * .59 + source.data[4*i+2] * .11;
    for (let row = 0; row < edges.height - 1; row++) for (let col = 0; col < edges.width - 1; col++) {
      const p = row * edges.width + col, sharpness = Math.abs(y(p)-y(p+1)) + Math.abs(y(p)-y(p+edges.width));
      if (sharpness > 34) out.data.set([104, 234, 211, 160], p*4);
    }
    canvas.getContext('2d').putImageData(out, 0, 0);
  }
  const capture = photoSource(root, ctx, async next => { after = next; render(); }, { guide });
  first.onchange = async () => {
    try {
      const file = first.files[0], im = await imageCanvas(file);
      if (!alive() || first.files[0] !== file) return;
      before = im; render();
      if (capture.video.videoWidth) guide(capture.overlay, capture.video);
    } catch (error) { report(error.message, true); }
  };
  ['#vc-x','#vc-y','#vc-mix'].forEach(sel => $(sel).oninput = render);
  bind('#vc-download', async () => {
    if (!before || !after) throw new Error('Добавьте оба снимка.');
    const w = Math.min(before.width, 1100), h = Math.round(w * before.height / before.width), output = surface(w * 2, h + 48);
    const g = output.getContext('2d'); g.fillStyle = '#0d1828'; g.fillRect(0, 0, output.width, output.height);
    g.drawImage(before, 0, 48, w, h);
    g.save(); g.translate(w, 48); g.beginPath(); g.rect(0, 0, w, h); g.clip(); drawCover(g, after, w, h, ...offset()); g.restore();
    g.font = 'bold 24px sans-serif'; g.fillStyle = '#fff'; g.fillText('До', 14, 32); g.fillText('После', w + 14, 32);
    const suffix = code.replace(/[^a-zа-яё0-9_-]+/gi, '_').slice(0, 48);
    download(await canvasBlob(output), `daisar-before-after${suffix ? '-' + suffix : ''}.png`);
  });
}

function room(root, ctx) {
  const { bind, alive, report, query } = ctx;
  root.innerHTML = `<p class="muted">Снимите зал и выделите зону на кадре. Люди учитываются по нижней точке рамки. Проверьте отметки перед сохранением. В историю записываются число, зал и время.</p>
    ${sourceMarkup('Фото зала')}
    <label>Режим подсчёта <select id="vc-engine">
      <option value="large">Повышенная точность · RF-DETR Large</option>
      <option value="fast">Быстрый · EfficientDet-Lite2</option>
    </select></label>
    <p class="muted small" id="vc-mode-hint"></p>
    <label>Зал или зона <input id="vc-room" maxlength="100" value="${esc(String(query.room || '').slice(0, 100))}" placeholder="Например, спортивный зал № 1"></label>
    <canvas class="vision-canvas select-area hidden" id="vc-preview" aria-label="Кадр, выделяйте зону подсчёта"></canvas>
    <div class="vision-actions"><button class="btn primary" id="vc-count">Посчитать людей</button><button class="btn" id="vc-zone">Весь кадр</button><button class="btn" id="vc-save" disabled>Сохранить замер</button><button class="btn ghost" id="vc-log">История замеров</button></div>
    <div id="vc-result"></div>`;
  const $ = sel => root.querySelector(sel), preview = $('#vc-preview'), save = $('#vc-save');
  const engine = $('#vc-engine'), highAccuracy = modelClient('people');
  const compact = /Android|iPhone|iPad|Mobile/.test(navigator.userAgent) || navigator.connection?.saveData || (navigator.deviceMemory > 0 && navigator.deviceMemory <= 3);
  engine.value = compact ? 'fast' : 'large';
  let image, zone = [0,0,1,1], found, model;
  const showMode = () => {
    $('#vc-mode-hint').textContent = engine.value === 'large'
      ? 'Первая загрузка модели — 122 МБ. Подходит для снимков с несколькими людьми.'
      : 'Модель загружается быстрее и подходит для телефона.';
  };
  showMode();
  engine.onchange = () => {
    found = null; save.disabled = true;
    if (image) draw();
    showMode();
    report('');
  };
  function draw() {
    copyCanvas(image, preview);
    const g = preview.getContext('2d'), [x,y,w,h] = zone;
    g.lineWidth = 4; g.strokeStyle = '#7df4cd';
    g.strokeRect(x*preview.width + 2,y*preview.height + 2,w*preview.width - 4,h*preview.height - 4);
    g.fillStyle = '#7df4cd'; g.font = 'bold 22px sans-serif';
    found?.people.forEach(({ anchor: [u, v], bounds }, i) => {
      if (bounds) {
        const [left, top, width, height] = bounds;
        g.strokeStyle = '#7df4cd';
        g.strokeRect(left * preview.width, top * preview.height, width * preview.width, height * preview.height);
      }
      const a = u * preview.width, b = Math.min(preview.height - 14, v * preview.height);
      g.beginPath(); g.arc(a, b, 11, 0, 2*Math.PI); g.fill();
      g.strokeStyle = '#132333'; g.stroke();
      g.fillText(String(i + 1), a + 15, b);
    });
  }
  function setZone(next) { zone = next; found = null; save.disabled = true; if (image) draw(); }
  photoSource(root, ctx, async next => {
    image = next; setZone([0,0,1,1]); preview.classList.remove('hidden'); report('Выделите зону или посчитайте людей во всём кадре.');
  });
  pickRectangle(preview, setZone);
  $('#vc-zone').onclick = () => setZone([0,0,1,1]);
  bind('#vc-count', async () => {
    if (!image) throw new Error('Сначала загрузите кадр.');
    const target = image;
    const precise = engine.value === 'large';
    engine.disabled = true;
    try {
      report(precise ? 'Загружаю RF-DETR Large и анализирую кадр…' : 'Ищу людей на снимке…');
      let detected, name = 'RF-DETR Large', sourceLimit;
      if (precise) {
        try { detected = await highAccuracy.run(target); }
        catch {
          if (!alive()) return;
          report('RF-DETR Large недоступна. Запускаю быструю модель…');
        }
      }
      if (!alive() || target !== image) return;
      if (!detected) {
        if (!model) {
          const ready = await loadRoomDetector();
          if (!alive()) { ready.close(); return; }
          model = ready;
        }
        detected = model.detect(target);
        name = model.name;
        sourceLimit = model.limit;
      }
      if (target !== image) return;
      const [x, y, w, h] = zone;
      const inZone = detected.filter(({ anchor: [u, v] }) => u >= x && u <= x + w && v >= y && v <= y + h);
      const people = inZone.slice(0, MAX_ROOM_PEOPLE);
      found = { people, count: people.length, reached_limit: inZone.length >= MAX_ROOM_PEOPLE || (sourceLimit !== undefined && detected.length >= sourceLimit) };
      draw(); save.disabled = false;
      report(`В выбранной зоне найдено: ${found.count}. Модель: ${name}.${found.reached_limit ? ' Достигнут предел замера. Проверьте число визуально.' : ''}`);
    } finally { engine.disabled = false; }
  });
  bind('#vc-save', async () => {
    if (!found || found.saved) throw new Error('Сначала выполните новый подсчёт.');
    const measurement = found;
    await post('/api/vision/occupancy', { room: $('#vc-room').value, count: measurement.count, reached_limit: measurement.reached_limit });
    measurement.saved = true;
    report('Замер сохранён.');
  });
  bind('#vc-log', async () => {
    const { items } = await get('/api/vision/occupancy');
    if (!alive()) return;
    $('#vc-result').innerHTML = items.length ? items.map(i => `<div class="li wrap"><b class="grow">${esc(i.room)}</b><span>Людей: ${i.count}${i.reached_limit ? ' · предел модели' : ''}</span><time>${esc(date(i.created_at))}</time></div>`).join('') : '<p class="muted">Замеров пока нет.</p>';
  });
  onLeave(root, () => { highAccuracy.close(); model?.close(); });
}

function uniform(root, ctx) {
  const { bind, alive, report } = ctx;
  root.innerHTML = `<p class="muted">Сфотографируйте форму спереди. Можно выделить участок груди. DAISAR предложит отметки по тексту или QR на бейдже и по ярким полосам. Итоговые галочки отмечает пользователь.</p>
    ${sourceMarkup('Фото формы')}
    <canvas class="vision-canvas select-area hidden" id="vc-preview" aria-label="Фото формы. Можно выделить область проверки."></canvas>
    <button class="btn primary" id="vc-run">Проверить видимые отметки</button>
    <div id="vc-result"></div>`;
  const preview = root.querySelector('#vc-preview');
  let image, area = [0,0,1,1], revision = 0;
  const draw = () => {
    copyCanvas(image, preview);
    const [x,y,w,h] = area, g = preview.getContext('2d');
    if (w === 1 && h === 1) return;
    g.strokeStyle = '#7df4cd'; g.lineWidth = 4;
    g.strokeRect(x * preview.width, y * preview.height, w * preview.width, h * preview.height);
  };
  const result = root.querySelector('#vc-result');
  photoSource(root, ctx, async next => {
    image = next; area = [0,0,1,1]; revision++; result.textContent = ''; draw(); preview.classList.remove('hidden');
  });
  pickRectangle(preview, box => { if (image) { area = box; revision++; result.textContent = ''; draw(); } });
  bind('#vc-run', async () => {
    if (!image) throw new Error('Сначала выберите фото.');
    const current = revision;
    const [x,y,w,h] = area;
    const sample = surface(Math.max(1, Math.round(image.width*w)), Math.max(1, Math.round(image.height*h)));
    const g = sample.getContext('2d');
    g.drawImage(image, x*image.width,y*image.height,w*image.width,h*image.height,0,0,sample.width,sample.height);
    report('Ищу признаки бейджа и яркие полосы…');
    const [qr, text] = await Promise.all([readQr(sample).catch(() => ''), recognizeCanvas(sample)]);
    if (!alive() || revision !== current) return;
    const badge = !!qr || /сотрудник|полиция|бейдж|police|badge|қызметкер/i.test(text.text);
    const strip = brightStripe(sample);
    result.innerHTML = `<div class="vision-results">
      <label><input type="checkbox"> Бейдж виден <small>${badge ? 'Найден текст или QR в выбранной области' : 'Нет уверенной подсказки'}</small></label>
      <label><input type="checkbox"> Светлые полосы видны <small>${strip ? 'Обнаружен ряд ярких участков' : 'Нет уверенной подсказки'}</small></label></div>`;
    report('Сверьте подсказки со снимком и отметьте то, что видно.');
  });
}

function brightStripe(canvas) {
  const resized = surface(120, Math.max(8, Math.round(120 * canvas.height / canvas.width)));
  const g = resized.getContext('2d'); g.drawImage(canvas, 0, 0, resized.width, resized.height);
  const { data, width, height } = g.getImageData(0, 0, resized.width, resized.height);
  let adjacentRows = 0;
  for (let y = 2; y < height - 2; y++) {
    let run = 0, longest = 0;
    for (let x = 1; x < width - 1; x++) {
      const i = 4*(y*width + x), r = data[i], green = data[i+1], b = data[i+2];
      const neutral = Math.min(r, green, b) > 154 && Math.max(r, green, b) - Math.min(r, green, b) < 50;
      const yellow = r > 157 && green > 146 && (r + green) / 2 - b > 48;
      const brightness = (r + green + b) / 3;
      const adjacent = [i - 8*width, i + 8*width].some(p => brightness - (data[p] + data[p+1] + data[p+2]) / 3 > 24);
      run = (neutral || yellow) && adjacent ? run + 1 : 0;
      longest = Math.max(longest, run);
    }
    adjacentRows = longest >= 16 ? adjacentRows + 1 : 0;
    if (adjacentRows >= 2) return true;
  }
  return false;
}

export async function mount(root, tool, { alive, query = {} }) {
  if (tool === 'face') {
    const { mountFaceScanner } = await import('./face-scanner.js');
    if (alive()) mountFaceScanner(root, { alive });
    return;
  }
  root.innerHTML = '<section class="card vision-panel"><div class="vision-tool-body"></div><p class="vision-status" role="status"></p></section>';
  const body = root.querySelector('.vision-tool-body'), status = root.querySelector('.vision-status');
  const report = (text, error = false) => { if (alive()) { status.textContent = text; status.classList.toggle('vision-error', error); } };
  let busy = false;
  const bind = (selector, action) => {
    const element = body.querySelector(selector);
    element.onclick = async () => {
      if (busy) return;
      busy = true; element.disabled = true;
      try { await action(); }
      catch (err) { report(err.message, true); }
      finally { element.disabled = false; busy = false; }
    };
  };
  const ctx = { bind, alive, report, query };
  if (tool === 'blur') {
    const { blur } = await import('./blur.js');
    if (alive()) blur(body, ctx);
  } else ({ inventory, photo, room, uniform })[tool](body, ctx);
}

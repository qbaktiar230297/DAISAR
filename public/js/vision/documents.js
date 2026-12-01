import { esc } from '../ui.js';
import { openAwardForm, openDocForm } from '../components.js';
import { recognizeCanvas, recognizeFile } from '../docscan/ocr.js';
import { findDates } from '../docscan/parse.js';
import { canvasBlob, copyCanvas, download, imageCanvas, pickRectangle, surface } from './media.js';
import { closeHash, diffText, sensitiveBoxes } from './document-analysis.js';
import { exam } from './exam.js';

const imageInput = (id, label) => `<label>${label}<input type="file" id="${id}" accept="image/*"></label>`;
const FILE_LIMIT = 24 * 1024 * 1024;

async function fingerprints(file) {
  if (file.size > FILE_LIMIT) throw new Error('Принимаются файлы размером до 24 МБ.');
  const exact = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()))).join('-');
  if (!file.type.startsWith('image/')) return { exact, visual: '' };
  const image = await imageCanvas(file, 900);
  const small = surface(9, 8), ctx = small.getContext('2d');
  ctx.drawImage(image, 0, 0, 9, 8);
  const d = ctx.getImageData(0, 0, 9, 8).data;
  const gray = p => d[p*4] * .299 + d[p*4+1] * .587 + d[p*4+2] * .114;
  let visual = '';
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) visual += gray(y*9 + x) > gray(y*9 + x + 1) ? '1' : '0';
  return { exact, visual };
}

const sides = { '': 'Не указано', front: 'Лицевая сторона', back: 'Оборотная сторона', other: 'Другая страница' };
function suggestSide(text) {
  const front = /дата рождения|туған күні|фамилия|тегі|given names/i.test(text);
  const back = /кем выдан|берген орган|срок действия|date of expiry|(?:[A-Z0-9<]{8,})<{2,}/i.test(text);
  return front === back ? '' : front ? 'front' : 'back';
}
function pack(root, { bind, report, alive }) {
  root.innerHTML = `<p class="muted">Выберите до 12 фотографий или PDF. Инструмент отмечает одинаковые файлы и похожие снимки. При проверке удостоверения подтвердите стороны в таблице.</p>
    <label>Страницы <input type="file" id="vd-files" accept="image/*,application/pdf" multiple></label>
    <label><input type="checkbox" id="vd-id" checked> В комплекте нужны обе стороны удостоверения</label>
    <label><input type="checkbox" id="vd-ocr"> Предложить стороны по надписям на фотографиях</label>
    <button class="btn primary" id="vd-run">Проверить комплект</button><div id="vd-result"></div>`;
  const input = root.querySelector('#vd-files'), result = root.querySelector('#vd-result');
  let records = [];
  function completeness() {
    if (!records.length) return;
    const labels = [...result.querySelectorAll('select')].filter(el => el.dataset.duplicate !== 'true').map(el => el.value);
    const missing = ['front','back'].filter(side => !labels.includes(side)).map(side => sides[side].toLowerCase());
    const flagged = records.filter(a => a.note).length;
    report(`Проверено: ${records.length}. Возможных повторов: ${flagged}.${root.querySelector('#vd-id').checked
      ? (missing.length ? ' Не отмечена: ' + missing.join(', ') + '.' : ' Обе стороны отмечены.') : ''}`);
  }
  input.onchange = () => { records = []; result.textContent = ''; report(''); };
  root.querySelector('#vd-id').onchange = completeness;
  result.onchange = completeness;
  bind('#vd-run', async () => {
    const files = [...input.files];
    if (files.length < 1 || files.length > 12) throw new Error('Выберите от 1 до 12 файлов.');
    const next = [];
    input.disabled = true;
    try {
      for (const file of files) {
        const fp = await fingerprints(file);
        if (!alive()) return;
        const exact = next.findIndex(item => item.exact === fp.exact);
        const similar = next.findIndex(item => closeHash(item.visual, fp.visual));
        const note = exact >= 0 ? `Тот же файл, что № ${exact + 1}` : similar >= 0 ? `Похож на снимок № ${similar + 1}. Проверьте вручную.` : '';
        let side = '';
        if (exact < 0 && root.querySelector('#vd-ocr').checked && file.type.startsWith('image/')) {
          report(`Распознаю страницу ${next.length + 1} из ${files.length}…`);
          try { side = suggestSide((await recognizeFile(file)).text); }
          catch { /* Сторону можно указать вручную. */ }
          if (!alive()) return;
        }
        next.push({ name: file.name, ...fp, side, note, duplicate: exact >= 0 });
      }
      records = next;
      result.innerHTML = `<div class="list">${next.map((item,i) => `<div class="li wrap"><div class="grow"><b>${i + 1}. ${esc(item.name)}</b><div class="small muted">${esc(item.note)}</div></div>
        <select aria-label="Сторона страницы ${i + 1}" data-duplicate="${item.duplicate}">${Object.entries(sides).map(([k,v]) => `<option value="${k}" ${k === item.side ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select></div>`).join('')}</div>`;
      completeness();
    } finally { input.disabled = false; }
  });
}

function compare(root, { bind, report, alive }) {
  root.innerHTML = `<p class="muted">Загрузите фотографии старой и новой версии. Проверьте распознанный текст и исправьте ошибки перед сравнением.</p>
    <div class="vision-columns">${imageInput('vd-before', 'Старая версия')}${imageInput('vd-after', 'Новая версия')}</div>
    <button class="btn" id="vd-ocr">Распознать обе версии</button>
    <div class="vision-columns"><label>Старый текст<textarea rows="7" id="vd-old"></textarea></label><label>Новый текст<textarea rows="7" id="vd-new"></textarea></label></div>
    <button class="btn primary" id="vd-run">Сравнить строки</button><div id="vd-result" class="vision-diff"></div>`;
  const $ = id => root.querySelector('#vd-' + id);
  bind('#vd-ocr', async () => {
    const files = [$('before').files[0], $('after').files[0]];
    if (files.some(f => !f)) throw new Error('Добавьте обе версии.');
    for (const [i,file] of files.entries()) {
      report(i ? 'Распознаю новую версию…' : 'Распознаю старую версию…');
      const result = await recognizeFile(file);
      if (!alive()) return;
      $(i ? 'new' : 'old').value = result.text;
    }
    report('Проверьте текст и нажмите «Сравнить строки».');
  });
  bind('#vd-run', async () => {
    if (!$('old').value.trim() || !$('new').value.trim()) throw new Error('Нужен текст обеих версий.');
    const result = diffText($('old').value, $('new').value);
    $('result').innerHTML = result.map(r => `<div class="${r.kind}"><b>${r.kind === 'added' ? '+' : '−'} ${r.line}</b><span>${esc(r.text)}</span></div>`).join('');
    report(result.length ? `Строк с изменениями: ${result.length}.` : 'Тексты совпадают.');
  });
}

function award(root, { bind, report, alive }) {
  root.innerHTML = `<p class="muted">Сфотографируйте надпись на награде или удостоверении. DAISAR предложит название и тип. Перед сохранением проверьте поля.</p>
    ${imageInput('vd-file', 'Фото награды')}${imageInput('vd-proof', 'Фото удостоверения · по желанию')}
    <button class="btn primary" id="vd-run">Подготовить черновик</button>`;
  bind('#vd-run', async () => {
    const file = root.querySelector('#vd-file').files[0], proof = root.querySelector('#vd-proof').files[0];
    if (!file) throw new Error('Выберите фото награды.');
    report('Читаю надпись…');
    const image = await imageCanvas(file, 1600);
    const a = await recognizeCanvas(image);
    const b = proof ? await recognizeFile(proof) : null;
    if (!alive()) return;
    const text = [a.text, b?.text].filter(Boolean).join('\n');
    const lines = text.split(/\r?\n/).map(x => x.trim()).filter(x => /[а-яёa-z]{2}/i.test(x));
    const type = /құрмет грамотасы|грамот|сертификат|аттестат/i.test(text) ? 'certificate'
      : /нагрудн|значок|төсбелгі|знак отличия/i.test(text) ? 'badge'
        : /кубок|победител|жүлде/i.test(text) ? 'prize' : 'medal';
    const title = (lines.find(s => /медал|знак|сертификат|кубок|медаль|грамот/i.test(s)) || lines[0] || '').slice(0,160);
    const dates = [...new Set(findDates(b?.text || '').filter(x => x.kind === 'issue' || x.kind === 'other').map(x => x.iso))];
    const photo = new File([await canvasBlob(image)], 'award.png', { type: 'image/png' });
    if (!alive()) return;
    report(title ? 'Черновик подготовлен.' : 'Надпись прочитать не удалось. Название можно ввести вручную.');
    openAwardForm({ type, draft: { file: photo, scan: proof, title, date: dates.length === 1 ? dates[0] : '' },
      onSaved: () => { if (alive()) report('Награда сохранена в профиле.'); } });
  });
}

function redact(root, { bind, report, alive }) {
  root.innerHTML = `<p class="muted">Найдите личные данные автоматически или выделите область пальцем или мышью. Проверьте результат и скачайте копию с закрытыми полями.</p>
    ${imageInput('vd-file', 'Фотография документа')}
    <div class="vision-actions"><button class="btn" id="vd-run">Найти данные</button><button class="btn" id="vd-undo">Убрать последнее выделение</button><button class="btn primary" id="vd-download">Скачать копию</button></div>
    <div class="vision-actions"><button class="btn" id="vd-to-docs">Сохранить копию в «Документы»</button><button class="btn" id="vd-to-award">Приложить копию к новой награде</button></div>
    <canvas class="vision-canvas select-area hidden" id="vd-preview" aria-label="Документ, выделяйте области для маскировки"></canvas>`;
  const input = root.querySelector('#vd-file'), preview = root.querySelector('canvas');
  let original = null, masks = [];
  function draw() {
    copyCanvas(original, preview);
    const ctx = preview.getContext('2d');
    ctx.fillStyle = '#101010';
    for (const [x,y,w,h] of masks) {
      const left = Math.floor(x * preview.width), top = Math.floor(y * preview.height);
      ctx.fillRect(left, top, Math.ceil((x+w) * preview.width) - left, Math.ceil((y+h) * preview.height) - top);
    }
  }
  input.onchange = async () => {
    original = null; masks = []; preview.classList.add('hidden');
    try {
      const file = input.files[0], image = await imageCanvas(file, 2100);
      if (!alive() || file !== input.files[0]) return;
      original = image; draw(); preview.classList.remove('hidden'); report('Изображение готово.');
    } catch (error) { if (alive()) report(error.message, true); }
  };
  pickRectangle(preview, box => { if (original) { masks.push(box); draw(); report(`Закрыто областей: ${masks.length}.`); } });
  root.querySelector('#vd-undo').onclick = () => { if (masks.length) { masks.pop(); draw(); report(`Закрыто областей: ${masks.length}.`); } };
  bind('#vd-run', async () => {
    if (!original) throw new Error('Сначала выберите изображение.');
    const selected = original;
    report('Ищу строки с личными данными…');
    const result = await recognizeCanvas(selected, undefined, { preciseBoxes: true });
    if (!alive() || selected !== original) return;
    const found = sensitiveBoxes(result.lines, original.width, original.height);
    for (const box of found) if (!masks.some(m => m.every((v,i) => Math.abs(v-box[i]) < .002))) masks.push(box);
    draw();
    report(found.length ? `Найдено областей: ${found.length}. Проверьте остальной текст перед скачиванием.` : 'Автоматически ничего не найдено. Выделите нужные области вручную.');
  });
  bind('#vd-download', async () => {
    if (!original || !masks.length) throw new Error('Сначала закройте хотя бы одну область.');
    download(await canvasBlob(preview), 'daisar-redacted.png');
  });
  async function shareFile() {
    if (!original || !masks.length) throw new Error('Сначала закройте хотя бы одну область.');
    return new File([await canvasBlob(preview)], 'daisar-redacted.png', { type: 'image/png' });
  }
  bind('#vd-to-docs', async () => {
    const draftFile = await shareFile();
    if (alive()) await openDocForm({ draftFile, onSaved: () => report('Копия добавлена в «Документы».') });
  });
  bind('#vd-to-award', async () => {
    const scan = await shareFile();
    if (alive()) openAwardForm({ draft: { scan }, onSaved: () => report('Копия прикреплена к новой награде.') });
  });
}

export async function mount(root, tool, { alive }) {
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
      catch (error) { report(error.message, true); }
      finally { element.disabled = false; busy = false; }
    };
  };
  ({ pack, compare, exam, award, redact })[tool](body, { bind, report, alive });
}

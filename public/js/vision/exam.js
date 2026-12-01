import { esc } from '../ui.js';
import { canvasBlob, copyCanvas, download, imageCanvas, surface } from './media.js';
import { markedChoice, perspectiveMap } from './document-analysis.js';

const W = 720, H = 960, LETTERS = ['A', 'B', 'C', 'D'];
const rowY = n => 215 + Math.floor(n / 2) * 44;
const choiceX = (n, a) => 115 + (n % 2) * 345 + a * 55;

function formImage(count) {
  const c = surface(W, H), g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, W, H);
  g.strokeStyle = g.fillStyle = '#111';
  g.lineWidth = 2;
  g.strokeRect(1, 1, W - 2, H - 2);
  g.font = 'bold 26px sans-serif'; g.fillText('DAISAR · Бланк ответов', 38, 64);
  g.font = '16px sans-serif'; g.fillText('ФИО __________________________________', 38, 110);
  g.fillText('Закрасьте один круг в каждой строке.', 38, 154);
  for (const n of [0, 1]) LETTERS.forEach((letter, a) => g.fillText(letter, choiceX(n, a) - 5, 186));
  for (let n = 0; n < count; n++) {
    g.fillText(String(n + 1), 48 + (n % 2) * 345, rowY(n) + 5);
    for (let a = 0; a < 4; a++) {
      g.beginPath(); g.arc(choiceX(n,a), rowY(n), 13, 0, Math.PI * 2); g.stroke();
    }
  }
  return c;
}

export function scanAnswers(canvas, corners, count) {
  const map = perspectiveMap(corners);
  const { width, height } = canvas;
  const data = canvas.getContext('2d').getImageData(0, 0, width, height).data;
  return Array.from({ length: count }, (_, n) => markedChoice(LETTERS.map((_, a) => {
    let dark = 0, total = 0;
    for (let y = -8; y <= 8; y += 2) for (let x = -8; x <= 8; x += 2) {
      if (x*x + y*y > 64) continue;
      const [u,v] = map((choiceX(n,a) + x) / W, (rowY(n) + y) / H);
      const idx = 4 * (Math.max(0, Math.min(width - 1, Math.round(u * width))) + width * Math.max(0, Math.min(height - 1, Math.round(v * height))));
      if ((data[idx] + data[idx + 1] + data[idx + 2]) / 3 < 125) dark++;
      total++;
    }
    return dark / total;
  })));
}

export function exam(root, { bind, report }) {
  root.innerHTML = `<p class="muted">Скачайте и распечатайте бланк DAISAR. Загрузите заполненный лист и отметьте четыре угла внешней рамки по часовой стрелке, начиная с верхнего левого.</p>
    <label>Количество вопросов <input id="vd-count" type="number" min="1" max="30" value="20"></label>
    <div class="vision-actions"><button id="vd-form" class="btn">Скачать бланк</button>
      <label>Заполненный бланк <input type="file" id="vd-file" accept="image/*"></label></div>
    <canvas class="vision-canvas hidden" id="vd-preview" aria-label="Снимок бланка"></canvas>
    <button id="vd-reset" class="btn sm hidden">Сбросить углы</button>
    <label>Ключ ответов <input id="vd-key" type="text" maxlength="100" placeholder="A B C D …"></label>
    <button class="btn primary" id="vd-run">Считать ответы</button>
    <output id="vd-score"></output><div id="vd-answers" class="vision-answers"></div>`;
  const $ = sel => root.querySelector(sel);
  const preview = $('#vd-preview'), file = $('#vd-file'), answers = $('#vd-answers'), score = $('#vd-score');
  let image, corners = [];
  let scanned = [];
  const count = () => Math.max(1, Math.min(30, Math.floor(Number($('#vd-count').value) || 20)));
  bind('#vd-form', async () => download(await canvasBlob(formImage(count())), `daisar-blank-${count()}.png`));
  file.onchange = async () => {
    image = null; corners = []; scanned = []; answers.textContent = ''; score.textContent = '';
    preview.classList.add('hidden'); $('#vd-reset').classList.add('hidden');
    try {
      const selected = file.files[0];
      const next = await imageCanvas(selected);
      if (!root.isConnected || file.files[0] !== selected) return;
      image = next; draw();
      preview.classList.remove('hidden'); $('#vd-reset').classList.remove('hidden');
      report('Отметьте верхний левый угол рамки.');
    } catch (error) { report(error.message, true); }
  };
  function draw() {
    copyCanvas(image, preview);
    const g = preview.getContext('2d');
    g.font = 'bold 22px sans-serif';
    g.lineWidth = 4;
    corners.forEach(([u,v], i) => {
      const x = u * preview.width, y = v * preview.height;
      g.strokeStyle = '#19a992'; g.beginPath(); g.arc(x, y, 13, 0, Math.PI * 2); g.stroke();
      g.fillStyle = '#19a992'; g.fillText(String(i + 1), x + 14, y + 7);
    });
  }
  preview.onclick = e => {
    if (!image || corners.length >= 4) return;
    const b = preview.getBoundingClientRect();
    corners.push([(e.clientX - b.left) / b.width, (e.clientY - b.top) / b.height]);
    draw();
    report(['', 'Отметьте верхний правый угол.', 'Отметьте нижний правый угол.', 'Отметьте нижний левый угол.', 'Все углы отмечены. Считайте ответы.'][corners.length]);
  };
  $('#vd-reset').onclick = () => { corners = []; if (image) draw(); report('Отметьте верхний левый угол рамки.'); };
  function tally() {
    const key = [...$('#vd-key').value.toUpperCase().replaceAll('А','A').replaceAll('В','B').replaceAll('С','C').replace(/[^ABCD]/g, '')];
    const values = [...answers.querySelectorAll('select')].map(el => el.value);
    const review = scanned.filter((a,i) => a.state === 'review' && !answers.querySelector(`select[data-n="${i}"]`).dataset.reviewed).length;
    const right = values.filter((a,i) => a && a === key[i]).length;
    score.textContent = key.length === scanned.length ? `Совпало с ключом: ${right} из ${key.length}. Требуют проверки: ${review}.`
      : `Распознано отметок: ${values.filter(Boolean).length}. Требуют проверки: ${review}. Для оценки введите ключ из ${scanned.length} ответов.`;
  }
  answers.onchange = e => { if (e.target instanceof HTMLSelectElement) e.target.dataset.reviewed = '1'; tally(); };
  $('#vd-key').oninput = () => { if (scanned.length) tally(); };
  bind('#vd-run', async () => {
    if (!image || corners.length !== 4) throw new Error('Загрузите фото и отметьте четыре угла рамки.');
    scanned = scanAnswers(image, corners, count());
    answers.innerHTML = scanned.map((a,i) => `<label class="${a.state === 'review' ? 'vision-review' : ''}">№ ${i + 1} ${a.state === 'review' ? '· проверьте' : ''}
      <select data-n="${i}" aria-label="${esc(`Ответ ${i + 1}`)}"><option value="">Пусто</option>${LETTERS.map((letter,k) =>
        `<option ${k === a.index ? 'selected' : ''}>${letter}</option>`).join('')}</select></label>`).join('');
    tally(); report('Ответы можно исправить в списке.');
  });
}

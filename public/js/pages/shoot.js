// Подсчёт очков по фото мишени: фото → центр → край → три пробоины. Очки считаются по геометрии (и на устройстве для показа,
// и на сервере для записи); фото остаётся доказательством для инструктора.
import { post, uploadRaw } from '../api.js';
import { state } from '../state.js';
import { icon, esc, pageHeader, actions, toast, uploadZone } from '../ui.js';
import { scoreSession, SHOTS, TARGET } from '../shoot/score.js';
import { drawTarget } from '../shoot/draw.js';

const STEPS = {
  center: ['1', 'Нажмите на центр мишени (середина «десятки»)'],
  edge: ['2', 'Нажмите на внешний край мишени (любая точка последнего кольца)'],
  shots: ['3', `Отметьте пробоины: ${SHOTS} зачётных выстрела (нажимайте в центр отверстия)`],
  done: ['✓', 'Готово — проверьте очки и сохраните результат'],
};

export async function scan({ root }) {
  let img = null, file = null, step = 'photo';
  const g = { center: null, radius: 0, shots: [] };
  let targetMm = TARGET.mm, caliberMm = TARGET.caliberMm, canvas, ctx, W = 0, H = 0;

  root.innerHTML = `<div class="page wide training-workspace training-target">${pageHeader({ title: 'Подсчёт по мишени', sub: 'Стрельба из пистолета: очки по фото', back: '#/prep/shooting' })}
    <div class="fit-layout training-split"><div class="fit-main"><div class="card training-target-stage" id="stage"><h2>Фото мишени</h2><div id="zone"></div>
      <div class="sc-wrap hidden" id="sw"><div class="sc-hint" id="hint"></div><canvas id="cv"></canvas></div></div></div>
    <aside class="fit-side training-inspector"><div class="card"><h2>Мишень</h2>
      <div class="grid2 mt8"><div class="fgroup"><label for="tmm">Диаметр, мм</label><div class="inp"><input id="tmm" type="number" value="${targetMm}" min="50" max="2000" inputmode="numeric"></div></div>
      <div class="fgroup"><label for="cal">Калибр, мм</label><div class="inp"><input id="cal" type="number" value="${caliberMm}" min="3" max="20" step="0.1" inputmode="decimal"></div></div></div>
      <p class="tiny muted">По умолчанию: мишень Ø 500 мм (10 равных колец), калибр 9 мм. Край пробоины, касающийся кольца, даёт очко выше.</p></div>
      <div class="card" id="res"><h2>Результат</h2><div class="muted small mt8">Загрузите фото мишени и отметьте пробоины.</div></div>
      <div class="card tiny muted">${icon('info', 14)} Фото снимайте строго перед мишенью, чтобы она была круглой, при хорошем свете. Модель колец упрощённая (равные кольца), поэтому для зачёта результат подтверждает инструктор: он видит ваше фото с отметками.</div></aside></div></div>`;

  const $ = (id) => root.querySelector('#' + id);
  uploadZone($('zone'), { accept: 'image/*', label: 'Сфотографировать мишень или выбрать снимок', hint: 'JPG, PNG, WebP', image: true, onPick: load });

  async function load(f) {
    if (!f) return;
    file = f; const url = URL.createObjectURL(f);
    img = new Image(); try { await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = url; }); } catch { toast('Не удалось открыть снимок', 'err'); return; }
    Object.assign(g, { center: null, radius: 0, shots: [] }); step = 'center';
    $('zone').classList.add('hidden'); $('sw').classList.remove('hidden');
    canvas = $('cv'); ctx = canvas.getContext('2d');
    canvas.addEventListener('pointerdown', onTap);
    resize(); window.addEventListener('resize', resize);
    refresh();
  }
  function resize() {
    if (!img || !canvas) return;
    const cw = Math.min($('sw').clientWidth || 640, 760); W = cw; H = Math.round(cw * img.height / img.width);
    const dpr = window.devicePixelRatio || 1; canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr); canvas.style.width = W + 'px'; canvas.style.height = H + 'px';
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); draw();
  }
  function scoreNow() {
    if (!g.center || !g.radius) return null;
    const shots = g.shots.length === SHOTS ? g.shots : [...g.shots, ...Array(SHOTS - g.shots.length).fill({ x: g.center.x + 9, y: g.center.y })];
    return scoreSession({ center: g.center, radius: g.radius, shots, targetMm, caliberMm });
  }
  function draw() {
    if (!ctx) return;
    ctx.clearRect(0, 0, W, H); ctx.drawImage(img, 0, 0, W, H);
    const sc = g.shots.length ? scoreNow() : null;
    const shots = g.shots.map((s, i) => ({ ...s, score: sc?.ok ? sc.shots[i].score : null }));
    drawTarget(ctx, W, H, { center: g.center, radius: g.radius, shots }, { rings: !!g.radius });
  }
  function refresh() {
    const [n, t] = STEPS[step] || ['', ''];
    $('hint').innerHTML = `<b>${n}</b> ${esc(t)}`;
    const sc = g.center && g.radius && g.shots.length === SHOTS ? scoreNow() : null;
    const list = g.shots.map((s, i) => { const x = scoreNow(); const v = x?.ok ? x.shots[i].score : '—'; return `<span class="chip ${v >= 9 ? 'green' : v >= 7 ? 'blue' : 'gold'}">Выстрел ${i + 1}: <b>${v}</b></span>`; }).join('');
    $('res').innerHTML = `<h2>Результат</h2>
      <div class="row between mt8"><span class="muted">Очки</span><b class="fit-big sm">${sc?.ok ? sc.total : g.shots.length ? '…' : '—'}<small class="muted"> / ${SHOTS * 10}</small></b></div>
      <div class="row wrap mt8" style="gap:6px">${list}</div>
      <div class="row mt12" style="gap:8px;flex-wrap:wrap"><button class="btn sm ghost" data-act="undo" ${g.shots.length || g.radius || g.center ? '' : 'disabled'}>${icon('rotate-ccw', 14)} Отменить</button><button class="btn sm ghost" data-act="reset" ${img ? '' : 'disabled'}>Заново</button></div>
      ${step === 'done' ? `<div class="fit-choice mt12" id="rec"><label><input type="radio" name="rec" value="card" checked><span><b>Записать в Физическую карту</b><small>Результат «по фото мишени», шкала «Стрельба» обновится</small></span></label>
        <label><input type="radio" name="rec" value="credit"><span><b>Отправить на зачёт инструктору</b><small>Инструктор увидит фото с вашими отметками и подтвердит или отклонит</small></span></label></div>
        <button class="btn primary block mt12" data-act="save">${icon('check', 16)} Сохранить результат</button>` : ''}`;
  }
  function onTap(e) {
    const r = canvas.getBoundingClientRect(); const p = { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.width };
    if (step === 'center') { g.center = p; step = 'edge'; }
    else if (step === 'edge') { const d = Math.hypot(p.x - g.center.x, p.y - g.center.y); if (d < 0.05) { toast('Край мишени слишком близко к центру', 'err'); return; } g.radius = d; step = 'shots'; }
    else if (step === 'shots' && g.shots.length < SHOTS) { g.shots.push(p); if (g.shots.length === SHOTS) step = 'done'; }
    draw(); refresh();
  }
  $('tmm').addEventListener('input', (e) => { targetMm = Number(e.target.value) || TARGET.mm; draw(); refresh(); });
  $('cal').addEventListener('input', (e) => { caliberMm = Number(e.target.value) || TARGET.caliberMm; draw(); refresh(); });

  actions(root, {
    undo: () => { if (g.shots.length) { g.shots.pop(); step = 'shots'; } else if (g.radius) { g.radius = 0; step = 'edge'; } else if (g.center) { g.center = null; step = 'center'; } draw(); refresh(); },
    reset: () => { Object.assign(g, { center: null, radius: 0, shots: [] }); step = 'center'; draw(); refresh(); },
    save: async (b) => {
      const sc = scoreNow(); if (!sc?.ok) { toast(sc?.error || 'Отметьте мишень и пробоины', 'err'); return; }
      const credit = root.querySelector('input[name=rec]:checked')?.value === 'credit';
      b.disabled = true;
      try {
        const up = await uploadRaw(file, 'target_photo');
        const r = await post('/api/shooting/record', { file_id: up.id, center: g.center, radius: g.radius, shots: g.shots.map(s => ({ x: s.x, y: s.y })), target_mm: targetMm, caliber_mm: caliberMm, credit });
        toast(r.status === 'pending' ? `Отправлено на зачёт: ${r.total} из ${r.max}` : `Записано: ${r.total} из ${r.max}. Шкала «Стрельба»: ${r.before}% → ${r.after}%`, 'ok');
        location.hash = '#/fitcard';
      } catch (e) { toast(e.message || 'Не удалось сохранить', 'err'); b.disabled = false; }
    },
  });
  const off = () => { window.removeEventListener('resize', resize); window.removeEventListener('hashchange', off); };
  window.addEventListener('hashchange', off);
}

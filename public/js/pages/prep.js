import { toolSection } from '../work-tools.js';
import { get, post, del } from '../api.js';
import { confetti, mdLite, trendChart } from '../fx.js';
import { state } from '../state.js';
import {
  icon, esc, pageHeader, progress, empty, actions, modal, toast, debounce, gradeClass, fmtDate, pctColor, withLoading, skeleton, timeAgo,
} from '../ui.js';

const AI_EX = { pullups: 'pullups', pushups: 'pushups', plank: 'plank' }; // нормативы, которые можно считать камерой (AI Тренировки)
const EX_ICON = { pullups: 'dumbbell', pushups: 'activity', plank: 'timer', sprint100: 'footprints', run1000: 'footprints', pistol: 'crosshair' };

// =====================================================================================
// Хаб «Подготовка»
// =====================================================================================
export async function hub({ root, alive }) {
  const [{ skills: s }, courses] = await Promise.all([get('/api/skills'), get('/api/courses')]);
  if (!alive()) return;
  const cp = Math.round(courses.courses.reduce((a, c) => a + c.pct, 0) / courses.courses.length);
  const card = (href, ic, title, sub, pct, tone) => `<a class="card link" href="${href}"><div class="row"><span class="tic" style="width:52px;height:52px;border-radius:15px;display:grid;place-items:center;flex:none;background:rgba(255,255,255,.07);color:${tone}">${icon(ic, 28)}</span>
    <div class="grow"><div style="font-weight:650">${title}</div><div class="muted small">${sub}</div></div>${icon('chevron-right', 20)}</div>${pct == null ? '' : `<div class="mt12">${progress(pct, pctColor(pct))}</div>`}</a>`;
  root.innerHTML = `<div class="page">${pageHeader({ title: 'Подготовка', sub: 'Нормативы, тесты и обучение' })}
    <div class="card level mb12"><div class="grow"><div class="row between mb8"><span class="muted">Профессиональные навыки</span><b style="font-size:24px">${s.professional}%</b></div>${progress(s.professional, 'green', true)}</div></div>
    <div class="desk-2"><div class="col">
      ${card('#/fitness', 'camera', 'AI Тренировки', 'Камера помогает считать полные повторения. При желании можно выбрать обычный норматив без камеры.', null, '#38c8ff')}
      ${card('#/prep/sport', 'dumbbell', 'Спорт — нормативы', `Сдано ${s.sport.passed} из ${s.sport.total} · ${s.sport.pct}%`, s.sport.pct, '#45e0a5')}
      ${card('#/prep/tests', 'file-check', 'Тесты', `Пройдено ${s.tests.passed} из ${s.tests.total} · ${s.tests.pct}%`, s.tests.pct, '#5aa7ff')}
      ${card('#/prep/shooting', 'crosshair', 'Стрельба', s.shooting.passed ? `Результат: ${s.shooting.items[0].display}` : 'Результат не введён', s.shooting.pct, '#f6c765')}
    </div><div class="col">
      ${card('#/prep/courses', 'graduation-cap', 'Курсы', `Прогресс обучения: ${cp}%`, cp, '#a98bff')}
      ${card('#/prep/npa', 'scale', 'Библиотека НПА', 'Кодексы и законы РК', null, '#7fb4ff')}
      ${card('#/prep/faq', 'circle-question-mark', 'Вопросы и ответы', 'Ответы на частые вопросы', null, '#ffb066')}
    </div></div></div>`;
}

// =====================================================================================
// Спорт
// =====================================================================================
export async function sport({ root, alive }) {
  const { skills: s } = await get('/api/skills');
  if (!alive()) return;
  const sp = s.sport;
  root.innerHTML = `<div class="page">${pageHeader({ title: 'Спорт', sub: 'Нормативы физической подготовки', back: '#/prep' })}
    <div class="card"><div class="row between mb8"><span class="muted">Спортивные показатели</span><b style="font-size:26px">${sp.pct}%</b></div>${progress(sp.pct, 'green', true)}
      <p class="muted small mt8">Сдано нормативов: ${sp.passed} из ${sp.total}. Каждый новый результат сразу меняет шкалу в вашем профиле (до 100%).</p></div>
    <a class="card link fit-promo mb12" href="#/fitcard"><span class="eic fit-ic">${icon('heart-pulse', 28)}</span><div class="grow"><div style="font-weight:700">Физическая карта</div><div class="muted small">Все результаты, источник («по камере», «подтверждено инструктором»), срок действия и что нужно до следующей оценки</div></div>${icon('chevron-right', 20)}</a>
    <a class="card link fit-promo mb12" href="#/fitness"><span class="eic fit-ic">${icon('camera', 28)}</span><div class="grow"><div style="font-weight:700">AI Тренировки <span class="chip blue">камера</span></div><div class="muted small">Отжимания, приседания, подтягивания, брусья, пресс: камера считает повторения и показывает технику</div></div>${icon('chevron-right', 20)}</a>
    <div class="sect-title"><span>Упражнения</span></div>
    <div class="col">${sp.items.map(i => `<div class="card ex-card ex-wrap"><a class="ex-main" href="#/prep/sport/${i.id}"><span class="eic">${icon(EX_ICON[i.id], 26)}</span>
      <div class="grow"><div style="font-weight:650">${esc(i.title)}</div>
        <div class="muted small">${i.value == null ? 'Не сдавалось' : `Последний результат: <b style="color:var(--text)">${esc(i.display)}</b>`}</div>
        <div class="mt8">${progress(i.pct ?? 0, pctColor(i.pct ?? 0))}</div></div>
      <div class="right"><div class="${gradeClass(i.grade)}" style="font-weight:700">${i.grade || '—'}</div></div></a>
      <div class="ex-btns">${AI_EX[i.id] ? `<a class="btn sm primary" href="#/fitness/${AI_EX[i.id]}">${icon('camera', 15)} AI-счётчик</a>` : ''}<a class="btn sm" href="#/prep/sport/${i.id}">Пройти вручную</a></div></div>`).join('')}</div></div>`;
}

let timerHandle = null;
export async function sportRun({ root, params, alive }) {
  clearInterval(timerHandle);
  const [hist, sk] = await Promise.all([get(`/api/results?exercise=${encodeURIComponent(params.ex)}`), get('/api/skills')]);
  if (!alive()) return;
  const ex = hist.exercise;
  const meta = sk.skills.sport.items.find(i => i.id === ex.id) || {};
  const isReps = ex.input === 'reps', isMMSS = ex.input === 'mmss';
  let mode = isReps ? 'counter' : 'timer';
  let count = 0, running = false, startAt = 0, elapsed = 0;

  const fmtTimer = (ms) => {
    const t = ms / 1000, m = Math.floor(t / 60), sec = (t % 60);
    return isMMSS || t >= 60 ? `${m}:${sec.toFixed(1).padStart(4, '0')}` : sec.toFixed(1);
  };
  const draw = () => {
    const best = hist.history.length ? hist.history[0] : null;
    root.innerHTML = `<div class="page">${pageHeader({ title: ex.title, sub: `Цель: ${isMMSS ? `${Math.floor(ex.target / 60)}:${String(ex.target % 60).padStart(2, '0')} мин.` : `${ex.target} ${ex.unit}`}`, back: '#/prep/sport' })}
      ${AI_EX[ex.id] ? `<a class="card link fit-promo mb12" href="#/fitness/${AI_EX[ex.id]}"><span class="eic fit-ic">${icon('camera', 26)}</span><div class="grow"><div style="font-weight:700">AI-счётчик по камере</div><div class="muted small">Камера сама посчитает ${ex.input === 'time' ? 'время удержания' : 'повторения'}, результат можно записать в норматив</div></div>${icon('chevron-right', 20)}</a>` : ''}
      <div class="card center">
        <p class="muted small">${esc(ex.hint)}</p>
        ${!isReps ? `<div class="seg mt12" style="max-width:300px;margin-inline:auto"><button data-act="mode" data-m="timer" class="${mode === 'timer' ? 'on' : ''}">Секундомер</button><button data-act="mode" data-m="manual" class="${mode === 'manual' ? 'on' : ''}">Вручную</button></div>` : `<div class="seg mt12" style="max-width:300px;margin-inline:auto"><button data-act="mode" data-m="counter" class="${mode === 'counter' ? 'on' : ''}">Счётчик</button><button data-act="mode" data-m="manual" class="${mode === 'manual' ? 'on' : ''}">Вручную</button></div>`}
        ${mode === 'counter' ? `<button class="counter-btn" data-act="inc" aria-label="Добавить повторение"><span id="cnt">${count}</span></button><div class="muted small">Нажимайте на круг после каждого ${ex.id === 'pistol' ? 'очка' : 'повторения'}</div>
          <div class="row mt12" style="justify-content:center"><button class="btn" data-act="dec">−1</button><button class="btn ghost" data-act="reset">Сброс</button></div>` : ''}
        ${mode === 'timer' ? `<div class="big-timer" id="tm">${fmtTimer(elapsed)}</div><div class="row" style="justify-content:center"><button class="btn ${running ? 'danger' : 'primary'}" data-act="toggle" style="min-width:140px">${icon(running ? 'square' : 'play', 18)} ${running ? 'Стоп' : elapsed ? 'Продолжить' : 'Старт'}</button><button class="btn ghost" data-act="reset">${icon('rotate-ccw', 16)} Сброс</button></div>` : ''}
        ${mode === 'manual' ? `<div class="form mt16" style="max-width:300px;margin-inline:auto;text-align:left">${isMMSS
          ? `<div class="grid2"><div class="fgroup"><label>Минуты</label><div class="inp"><input id="m_min" type="number" min="0" max="15" inputmode="numeric" placeholder="4"></div></div><div class="fgroup"><label>Секунды</label><div class="inp"><input id="m_sec" type="number" min="0" max="59" inputmode="numeric" placeholder="05"></div></div></div>`
          : `<div class="fgroup"><label>Результат (${esc(ex.unit)})</label><div class="inp"><input id="m_val" type="number" step="${ex.input === 'time' ? '0.1' : '1'}" min="0" inputmode="decimal" placeholder="${ex.target}"></div></div>`}</div>` : ''}
        <button class="btn primary block mt16" data-act="save" style="max-width:300px">${icon('check', 18)} Сохранить результат</button>
      </div>
      ${hist.history.length > 1 ? `<div class="sect-title"><span>Динамика</span><span class="tiny muted">последние ${Math.min(12, hist.history.length)} попыток</span></div><div class="card">${trendChart(hist.history.slice(0, 12).reverse())}</div>` : ''}
      <div class="sect-title"><span>История попыток</span></div>
      <div class="card tight">${hist.history.length ? hist.history.map(h => `<div class="hist"><span>${esc(h.display)} <span class="tiny dim">· ${fmtDate(h.created_at)}</span></span><span class="row gap6"><b class="${gradeClass(h.grade)}">${h.grade} · ${h.pct}%</b><button class="btn sm icon ghost" data-act="rm" data-id="${h.id}" aria-label="Удалить попытку" style="min-height:28px;width:28px">${icon('trash-2', 14)}</button></span></div>`).join('') : empty('timer', 'Попыток пока нет')}</div></div>`;
    if (mode === 'timer' && running) tick();
  };
  const tick = () => {
    clearInterval(timerHandle);
    timerHandle = setInterval(() => {
      if (!alive()) return clearInterval(timerHandle);
      elapsed = performance.now() - startAt;
      const el = root.querySelector('#tm'); if (el) el.textContent = fmtTimer(elapsed);
    }, 50);
  };
  const currentValue = () => {
    if (mode === 'counter') return count;
    if (mode === 'timer') return Math.round(elapsed / 100) / 10;
    if (isMMSS) { const m = Number(root.querySelector('#m_min').value || 0), s = Number(root.querySelector('#m_sec').value || 0); return m * 60 + s; }
    return Number(root.querySelector('#m_val').value);
  };

  draw();
  actions(root, {
    mode: (b) => { if (running) { running = false; clearInterval(timerHandle); } mode = b.dataset.m; draw(); },
    inc: () => { count = Math.min(ex.id === 'pistol' ? 30 : 300, count + 1); root.querySelector('#cnt').textContent = count; navigator.vibrate?.(15); },
    dec: () => { count = Math.max(0, count - 1); root.querySelector('#cnt').textContent = count; },
    reset: () => { count = 0; elapsed = 0; running = false; clearInterval(timerHandle); draw(); },
    toggle: () => {
      if (running) { running = false; clearInterval(timerHandle); elapsed = performance.now() - startAt; }
      else { running = true; startAt = performance.now() - elapsed; tick(); }
      draw();
    },
    rm: async (b) => { await del(`/api/results/${b.dataset.id}`); sportRun({ root, params, alive }); },
    save: async (b) => {
      if (running) { running = false; clearInterval(timerHandle); elapsed = performance.now() - startAt; }
      const value = currentValue();
      if (!Number.isFinite(value) || value <= 0) { toast('Введите результат или пройдите упражнение', 'err'); return; }
      const r = await withLoading(b, () => post('/api/results', { exercise: ex.id, value }));
      showResult(r);
    },
  });

  function showResult(r) {
    const up = r.after - r.before;
    if (r.result.pct >= 90) confetti();
    modal({
      title: 'Результат сохранён',
      html: `<div class="result-pop"><div class="muted">${esc(r.result.title)}</div><div class="big ${gradeClass(r.result.grade)}">${esc(r.result.display)}</div>
        <div class="chip ${r.result.pct >= 70 ? 'green' : 'gold'}" style="font-size:14px">${r.result.grade} · ${r.result.pct}%</div></div>
        <div class="card mt16"><div class="row between small muted mb8"><span>${r.category === 'sport' ? 'Шкала «Спорт» в профиле' : 'Шкала «Стрельба» в профиле'}</span><b style="color:var(--text)">${r.before}% → ${r.after}%</b></div>${progress(r.after, 'green', true)}
          <div class="small mt8 ${up > 0 ? 'c-green' : 'muted'}">${up > 0 ? `+${up}% к показателям профиля` : up < 0 ? `${up}% — результат хуже предыдущего` : 'Показатель не изменился'}</div></div>`,
      buttons: [{ label: 'Ещё раз', cls: 'ghost', onClick: () => { sportRun({ root, params, alive }); } }, { label: 'К нормативам', cls: 'primary', onClick: () => { location.hash = r.category === 'sport' ? '#/prep/sport' : '#/prep/shooting'; } }],
      onClose: () => { if (location.hash.includes(ex.id)) sportRun({ root, params, alive }); },
    });
  }
}

// =====================================================================================
// Стрельба
// =====================================================================================
export async function shooting({ root, alive }) {
  const [hist, sk] = await Promise.all([get('/api/results?exercise=pistol'), get('/api/skills')]);
  if (!alive()) return;
  const sh = sk.skills.shooting;
  root.innerHTML = `<div class="page">${pageHeader({ title: 'Стрельба', sub: 'Стрельба из пистолета', back: '#/prep' })}
    <a class="card link fit-promo mb12" href="#/shooting/scan"><span class="eic fit-ic">${icon('crosshair', 28)}</span><div class="grow"><div style="font-weight:700">Подсчёт по фото мишени</div><div class="muted small">Сфотографируйте мишень, отметьте пробоины — очки посчитаются, результат можно отправить инструктору на зачёт</div></div>${icon('chevron-right', 20)}</a>
    <div class="desk-2"><div class="card"><div class="row between mb8"><span class="muted">Показатель стрельбы</span><b style="font-size:26px">${sh.pct}%</b></div>${progress(sh.pct, 'gold', true)}
      <p class="muted small mt8">${esc(hist.exercise.hint)} Результат вводится после зачётных стрельб.</p>
      <form class="form mt12" id="sf" novalidate><div class="grid3">${[1, 2, 3].map(i => `<div class="fgroup"><label>Серия ${i}</label><div class="inp"><input type="number" name="s${i}" min="0" max="10" inputmode="numeric" placeholder="0–10"></div></div>`).join('')}</div>
        <div class="row between"><span class="muted">Итого</span><b id="tot" style="font-size:22px">0 / 30</b></div>
        <button class="btn primary" type="submit">${icon('check', 18)} Сохранить результат</button></form></div>
      <div><div class="sect-title" style="margin-top:0"><span>История</span></div><div class="card tight">${hist.history.length ? hist.history.map(h => `<div class="hist"><span>${esc(h.display)} <span class="tiny dim">· ${fmtDate(h.created_at)}</span></span><span class="row gap6"><b class="${gradeClass(h.grade)}">${h.grade} · ${h.pct}%</b><button class="btn sm icon ghost" data-act="rm" data-id="${h.id}" aria-label="Удалить" style="min-height:28px;width:28px">${icon('trash-2', 14)}</button></span></div>`).join('') : empty('crosshair', 'Результатов пока нет')}</div></div></div></div>`;
  const form = root.querySelector('#sf');
  const sum = () => [1, 2, 3].reduce((a, i) => a + (Number(form[`s${i}`].value) || 0), 0);
  form.addEventListener('input', () => { root.querySelector('#tot').textContent = `${sum()} / 30`; });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    for (let i = 1; i <= 3; i++) { const v = form[`s${i}`].value; if (v === '' || v < 0 || v > 10) { toast(`Серия ${i}: введите от 0 до 10`, 'err'); return; } }
    const r = await withLoading(form.querySelector('button'), () => post('/api/results', { exercise: 'pistol', value: sum() }).catch(err => { toast(err.message, 'err'); }));
    if (!r) return;
    toast(`Сохранено: ${r.result.display} — ${r.result.grade}. Шкала: ${r.before}% → ${r.after}%`, 'ok');
    shooting({ root, alive });
  });
  actions(root, { rm: async (b) => { await del(`/api/results/${b.dataset.id}`); shooting({ root, alive }); } });
}

// =====================================================================================
// Тесты
// =====================================================================================
export async function tests({ root, alive }) {
  const { subjects } = await get('/api/quiz');
  if (!alive()) return;
  root.innerHTML = `<div class="page">${pageHeader({ title: 'Тесты', sub: 'Проверьте знания — результат попадёт в профиль', back: '#/prep' })}
    <div class="desk-2">${subjects.map(s => `<a class="card link" href="#/prep/tests/${s.id}" style="margin-bottom:12px"><div class="row"><span class="tic" style="width:50px;height:50px;border-radius:14px;display:grid;place-items:center;background:rgba(90,167,255,.15);color:#5aa7ff;flex:none">${icon('file-check', 26)}</span>
      <div class="grow"><div style="font-weight:650">${esc(s.title)}</div><div class="muted small">${esc(s.desc)}</div></div></div>
      <div class="row between mt12 small"><span class="muted">${s.total} вопросов · попыток: ${s.attempts}</span>${s.last ? `<span class="chip ${s.last.score / s.last.total >= .7 ? 'green' : 'gold'}">Последний: ${s.last.score}/${s.last.total}</span>` : '<span class="chip">Не пройден</span>'}</div>
      <span class="btn primary block mt12">${s.last ? 'Пройти снова' : 'Начать тест'}</span></a>`).join('')}</div>
    ${toolSection('Проверка бумажных бланков', ['exam'])}</div>`;
}

export async function quiz({ root, params, alive }) {
  const q = await get(`/api/quiz/${params.subject}`);
  if (!alive()) return;
  const answers = new Map(); let idx = 0;
  const total = q.questions.length;
  const draw = () => {
    const cur = q.questions[idx];
    root.innerHTML = `<div class="page">${pageHeader({ title: q.title, sub: `Вопрос ${idx + 1} из ${total}`, back: '#/prep/tests' })}
      ${progress(((idx) / total) * 100)}
      <div class="card mt16"><h3 style="line-height:1.4">${esc(cur.q)}</h3>
        <div class="col mt16" role="radiogroup">${cur.options.map((o, n) => `<button class="q-opt ${answers.get(cur.id) === o.i ? 'sel' : ''}" role="radio" aria-checked="${answers.get(cur.id) === o.i}" data-act="pick" data-i="${o.i}"><span class="mark">${'АБВГ'[n]}</span><span>${esc(o.t)}</span></button>`).join('')}</div></div>
      <div class="row mt16">${idx > 0 ? `<button class="btn ghost grow" data-act="prev">${icon('arrow-left', 16)} Назад</button>` : ''}<button class="btn primary grow" data-act="next" ${answers.has(cur.id) ? '' : 'disabled'}>${idx === total - 1 ? 'Завершить' : 'Далее'} ${icon(idx === total - 1 ? 'check' : 'arrow-right', 16)}</button></div></div>`;
  };
  draw();
  actions(root, {
    pick: (b) => { answers.set(q.questions[idx].id, Number(b.dataset.i)); draw(); },
    prev: () => { idx--; draw(); },
    next: async (b) => {
      if (idx < total - 1) { idx++; draw(); return; }
      const r = await withLoading(b, () => post(`/api/quiz/${params.subject}`, { answers: [...answers].map(([qq, i]) => ({ q: qq, i })) }));
      result(r);
    },
    again: () => quiz({ root, params, alive }),
  });
  function result(r) {
    const up = r.after - r.before;
    if (r.pct >= 90) confetti();
    root.innerHTML = `<div class="page">${pageHeader({ title: 'Результат', sub: q.title, back: '#/prep/tests' })}
      <div class="card center"><div class="muted">Правильных ответов</div><div class="result-pop"><div class="big ${gradeClass(r.grade)}">${r.score} / ${r.total}</div><span class="chip ${r.pct >= 70 ? 'green' : 'gold'}" style="font-size:14px">${r.grade} · ${r.pct}%</span></div>
        <div class="delta-bar mt16"><span class="small muted nowrap">Шкала «Тесты»</span><div class="grow">${progress(r.after, '', true)}</div><b>${r.before}% → ${r.after}%</b></div>
        <div class="row mt16" style="justify-content:center"><button class="btn" data-act="again">${icon('rotate-ccw', 16)} Пройти снова</button><a class="btn primary" href="#/skills">${icon('chart-column', 16)} К навыкам</a></div></div>
      <div class="sect-title"><span>Разбор ответов</span></div>
      <div class="col">${r.review.map((x, n) => `<div class="card tight"><div class="row" style="align-items:flex-start"><span class="chip ${x.ok ? 'green' : 'red'}">${x.ok ? icon('check', 14) : icon('x', 14)} ${n + 1}</span><div class="grow"><div style="font-weight:600">${esc(x.q)}</div>
        ${x.ok ? '' : `<div class="small mt8 grade-bad">Ваш ответ: ${esc(x.chosen || '—')}</div>`}<div class="small mt8 c-green">Верно: ${esc(x.correct)}</div><div class="small muted mt8">${esc(x.explanation)}</div>
        ${state.config.ai ? `<button class="btn sm mt8" data-act="explain" data-id="${x.id}" data-ch="${esc(x.chosen || '')}">${icon('sparkles', 14)} Объяснить с ИИ</button><div class="ai-md small mt8 hidden" id="ex${x.id}"></div>` : ''}</div></div></div>`).join('')}</div></div>`;
    actions(root, {
      again: () => quiz({ root, params, alive }),
      explain: async (b) => {
        const box = root.querySelector(`#ex${b.dataset.id}`);
        box.classList.remove('hidden'); box.innerHTML = '<span class="typing"><i></i><i></i><i></i></span>';
        try { const r = await post('/api/ai/explain', { subject: params.subject, id: Number(b.dataset.id), chosen: b.dataset.ch }); box.innerHTML = mdLite(r.text); b.remove(); }
        catch (e) { box.innerHTML = `<span class="grade-bad">${esc(e.message)}</span>`; }
      },
    });
  }
}

// =====================================================================================
// Курсы
// =====================================================================================
export async function mountCourses(el) {
  const { courses } = await get('/api/courses');
  el.innerHTML = `<div class="desk-2">${courses.map(c => `<a class="card link" href="#/prep/courses/${c.id}" style="margin-bottom:12px"><div class="row"><span class="tic" style="width:50px;height:50px;border-radius:14px;display:grid;place-items:center;background:rgba(142,108,248,.17);color:#b49cff;flex:none">${icon(c.icon, 26)}</span>
    <div class="grow"><div style="font-weight:650;line-height:1.3">${esc(c.title)}</div><div class="muted small">${c.hours} ч · ${c.lessons} уроков · ${esc(c.level)}</div></div></div>
    <div class="row mt12"><div class="grow">${progress(c.pct, 'purple')}</div><b class="small">${c.pct}%</b></div></a>`).join('')}</div>`;
}
export async function courses({ root }) {
  root.innerHTML = `<div class="page">${pageHeader({ title: 'Курсы', sub: 'Обучение и повышение квалификации', back: '#/prep' })}<div id="cl">${skeleton(3)}</div></div>`;
  await mountCourses(root.querySelector('#cl'));
}

export async function course({ root, params, alive }) {
  const r = await get(`/api/courses/${params.id}`);
  if (!alive()) return;
  let prog = r.progress; const c = r.course;
  const draw = () => {
    root.innerHTML = `<div class="page">${pageHeader({ title: c.title, back: '#/prep/courses', right: `<button class="iconbtn" data-act="bm" aria-label="В избранное">${icon('star', 20)}</button>` })}
      <div class="card"><p class="muted">${esc(c.summary)}</p><div class="row wrap mt12"><span class="chip purple">${icon('clock', 14)} ${c.hours} ч</span><span class="chip">${esc(c.level)}</span><span class="chip blue">${c.lessons.length} уроков</span></div>
        <div class="row mt16"><div class="grow">${progress(prog.pct, 'purple', true)}</div><b>${prog.pct}%</b></div></div>
      <div class="sect-title"><span>Уроки</span></div>
      <div class="card tight">${c.lessons.map((l, i) => { const d = prog.done.includes(i); return `<div class="lesson"><button class="tcheck" data-act="lesson" data-i="${i}" data-d="${d ? 0 : 1}" aria-label="Отметить пройденным" style="width:26px;height:26px;border-radius:8px;border:1.5px solid ${d ? 'var(--green)' : 'var(--line2)'};background:${d ? 'var(--green)' : 'rgba(255,255,255,.04)'};color:${d ? '#04261a' : 'transparent'};display:grid;place-items:center;flex:none">${icon('check', 16)}</button>
        <div class="grow"><div style="font-weight:600;${d ? 'color:var(--muted)' : ''}">${i + 1}. ${esc(l.title)}</div><div class="small muted mt8">${esc(l.text)}</div></div></div>`; }).join('')}</div>
      ${prog.pct === 100 ? `<div class="alert ok mt16">${icon('circle-check', 20)}<span>Курс пройден! Прогресс учтён в разделе «Доп. навыки».</span></div>` : ''}</div>`;
  };
  draw();
  actions(root, {
    lesson: async (b) => { const r2 = await post(`/api/courses/${params.id}/lesson`, { index: Number(b.dataset.i), done: b.dataset.d === '1' }); prog = r2.progress; draw(); },
    bm: async () => { const b = await post('/api/bookmarks', { kind: 'course', ref: params.id }); toast(b.bookmarked ? 'Курс добавлен в избранное' : 'Убрано из избранного', 'ok'); },
  });
}

// =====================================================================================
// НПА и FAQ
// =====================================================================================
export async function mountNpa(el) {
  el.innerHTML = `<div class="inp mb12">${icon('search', 18)}<input type="search" id="q" placeholder="Поиск по законам и кодексам" autocomplete="off"></div><div id="list">${skeleton(3)}</div>`;
  const list = el.querySelector('#list');
  const load = async (q = '') => {
    const { items } = await get(`/api/npa?q=${encodeURIComponent(q)}`);
    list.innerHTML = items.length ? `<div class="desk-2">${items.map(n => `<div class="card" style="margin-bottom:12px"><div class="row" style="align-items:flex-start"><span class="chip blue">${esc(n.kind)}</span><span class="grow"></span>
      <button class="btn sm icon ${n.bookmarked ? 'gold' : ''}" data-act="bm" data-id="${n.id}" aria-label="В избранное">${icon('star', 16)}</button></div>
      <h3 class="mt8" style="line-height:1.35">${esc(n.title)}</h3><p class="muted small mt8">${esc(n.desc)}</p>
      <a class="btn sm mt12" href="${esc(n.link)}" target="_blank" rel="noopener noreferrer">${icon('external-link', 16)} Открыть на adilet.zan.kz</a></div>`).join('')}</div>` : empty('search', 'Ничего не найдено');
  };
  el.querySelector('#q').addEventListener('input', debounce((e) => load(e.target.value), 250));
  actions(el, { bm: async (b) => { const r = await post('/api/bookmarks', { kind: 'npa', ref: b.dataset.id }); b.classList.toggle('gold', r.bookmarked); toast(r.bookmarked ? 'Добавлено в избранное' : 'Убрано из избранного', 'ok'); } });
  load();
}
export async function npa({ root }) {
  root.innerHTML = `<div class="page">${pageHeader({ title: 'Библиотека НПА', sub: 'Нормативные правовые акты', back: '#/prep' })}<div id="nl"></div></div>`;
  await mountNpa(root.querySelector('#nl'));
}

export async function faq({ root, alive }) {
  const { items } = await get('/api/faq');
  if (!alive()) return;
  root.innerHTML = `<div class="page">${pageHeader({ title: 'Вопросы и ответы', back: '#/prep' })}<div class="card tight">${items.map((x, i) => `<button class="acc-q" data-act="acc" data-i="${i}" aria-expanded="false"><span>${esc(x.q)}</span>${icon('chevron-down', 20)}</button><div class="acc-a hidden" id="a${i}">${esc(x.a)}</div>`).join('')}</div>
    <div class="card mt16 row">${icon('bot', 28)}<div class="grow"><b>Не нашли ответ?</b><div class="muted small">Спросите помощника</div></div><a class="btn sm primary" href="#/assistant">Спросить</a></div></div>`;
  actions(root, { acc: (b) => { const a = root.querySelector(`#a${b.dataset.i}`); const open = a.classList.toggle('hidden'); b.setAttribute('aria-expanded', String(!open)); } });
}

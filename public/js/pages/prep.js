import { toolSection } from '../work-tools.js';
import { get, post, del } from '../api.js';
import { mdLite, trendChart } from '../fx.js';
import { state } from '../state.js';
import {
  icon, esc, pageHeader, progress, empty, actions, modal, toast, debounce, gradeClass, fmtDate, pctColor, withLoading, skeleton, timeAgo,
} from '../ui.js';

const AI_EX = { pullups: 'pullups', pushups: 'pushups', plank: 'plank' }; // нормативы, которые можно считать камерой (тренировки по камере)
const EX_ICON = { pullups: 'dumbbell', pushups: 'activity', plank: 'timer', sprint100: 'footprints', run1000: 'footprints', pistol: 'crosshair' };

// =====================================================================================
// Хаб «Подготовка»
// =====================================================================================
export async function hub({ root, alive }) {
  const [{ skills: s }, courses] = await Promise.all([get('/api/skills'), get('/api/courses')]);
  if (!alive()) return;
  const cp = courses.courses.length ? Math.round(courses.courses.reduce((a, c) => a + c.pct, 0) / courses.courses.length) : 0;
  const sectionLink = (href, ic, title, detail, pct = null) => `<a class="training-link" href="${href}">
    <span class="training-symbol">${icon(ic, 22)}</span><span class="training-link-title"><strong>${title}</strong><span class="muted">${detail}</span></span>
    ${pct == null ? '' : `<b class="training-link-metric">${pct}%</b>`}${icon('arrow-up-right', 18)}
  </a>`;
  root.innerHTML = `<div class="page training-workspace">
    ${pageHeader({ title: 'Подготовка', sub: 'Физические нормативы, проверка знаний и обучение' })}
    <div class="training-start">
      <section class="training-frame training-feature" aria-labelledby="prep-ai-title">
        <div class="training-feature-copy training-feature-photo">
          <img class="motion-photo" src="/img/arlan-training-in-motion.webp" alt="" width="1100" height="733" decoding="async">
          <div class="training-feature-text">
          <h2 id="prep-ai-title">Тренировки по камере</h2><p class="muted">Камера считает полные повторения и подсказывает, как встать в кадре.</p>
          <a class="btn primary" href="#/fitness">Выбрать упражнение ${icon('arrow-up-right', 16)}</a>
          </div>
        </div>
        <div class="training-feature-index">
          <span class="training-index-label">${icon('chart-column', 17)} Профессиональные навыки</span>
          <strong>${s.professional}<span>%</span></strong>
          ${progress(s.professional)}
          <a href="#/skills">Динамика навыков ${icon('arrow-up-right', 14)}</a>
        </div>
      </section>
      <section class="training-frame" aria-labelledby="prep-norm-title">
        <h2 class="training-frame-title" id="prep-norm-title">Нормативы и тесты</h2>
        ${sectionLink('#/prep/sport', 'dumbbell', 'Спорт', `Сдано ${s.sport.passed} из ${s.sport.total}`, s.sport.pct)}
        ${sectionLink('#/prep/tests', 'file-check', 'Тесты', `Пройдено ${s.tests.passed} из ${s.tests.total}`, s.tests.pct)}
        ${sectionLink('#/prep/shooting', 'crosshair', 'Стрельба', s.shooting.passed ? `Результат: ${esc(s.shooting.items[0].display)}` : 'Результат не введён', s.shooting.pct)}
      </section>
      <section class="training-frame" aria-labelledby="prep-study-title">
        <h2 class="training-frame-title" id="prep-study-title">Учебные материалы</h2>
        ${sectionLink('#/prep/courses', 'graduation-cap', 'Курсы', 'Прогресс обучения', cp)}
        ${sectionLink('#/prep/npa', 'scale', 'Библиотека НПА', 'Кодексы и законы РК')}
        ${sectionLink('#/prep/faq', 'circle-question-mark', 'Вопросы и ответы', 'Ответы на частые вопросы')}
      </section>
    </div>
  </div>`;
}

// =====================================================================================
// Спорт
// =====================================================================================
export async function sport({ root, alive }) {
  const { skills: s } = await get('/api/skills');
  if (!alive()) return;
  const sp = s.sport;
  root.innerHTML = `<div class="page training-workspace">
    ${pageHeader({ title: 'Спорт', sub: 'Нормативы физической подготовки', back: '#/prep' })}
    <div class="training-split">
      <section class="training-frame training-exercises" aria-labelledby="sport-exercises">
        <h2 class="training-frame-title" id="sport-exercises">Упражнения</h2>
        ${sp.items.map(i => `<article class="training-exercise">
          <a class="ex-main" href="#/prep/sport/${i.id}">
            <span class="training-symbol">${icon(EX_ICON[i.id], 23)}</span>
            <div class="grow"><strong>${esc(i.title)}</strong><span class="training-exercise-meta muted">${i.value == null ? 'Не сдавалось' : `Последний результат: <b>${esc(i.display)}</b>`}</span>
              ${progress(i.pct ?? 0, pctColor(i.pct ?? 0))}</div>
            <span class="training-exercise-grade ${gradeClass(i.grade)}">${esc(i.grade || '—')}</span>
          </a>
          <div class="ex-btns">${AI_EX[i.id] ? `<a class="btn sm" href="#/fitness/${AI_EX[i.id]}">По камере</a>` : ''}<a class="btn sm ghost" href="#/prep/sport/${i.id}">Пройти вручную ${icon('arrow-up-right', 14)}</a></div>
        </article>`).join('')}
      </section>
      <aside class="training-frame training-sport-summary" aria-label="Спортивные показатели">
        <div class="training-summary-metric">
          <span class="muted">Спортивные показатели</span><strong>${sp.pct}%</strong>${progress(sp.pct)}
          <span class="muted small">Сдано нормативов: ${sp.passed} из ${sp.total}</span>
        </div>
        <a class="training-link" href="#/fitness"><span class="training-symbol">${icon('camera', 22)}</span><span class="training-link-title"><strong>Тренировки по камере</strong><span class="muted">Выбор упражнения и история</span></span>${icon('arrow-up-right', 18)}</a>
        <a class="training-link" href="#/fitcard"><span class="training-symbol">${icon('heart-pulse', 22)}</span><span class="training-link-title"><strong>Физическая карта</strong><span class="muted">Результаты и сроки</span></span>${icon('arrow-up-right', 18)}</a>
      </aside>
    </div></div>`;
}

let timerHandle = null;
export async function sportRun({ root, params, alive }) {
  clearInterval(timerHandle);
  const hist = await get(`/api/results?exercise=${encodeURIComponent(params.ex)}`);
  if (!alive()) return;
  const ex = hist.exercise;
  const isReps = ex.input === 'reps', isMMSS = ex.input === 'mmss';
  const lastAccepted = hist.history.find(result => result.status === 'accepted');
  const norm = isMMSS ? `${Math.floor(ex.target / 60)}:${String(ex.target % 60).padStart(2, '0')} ${ex.unit}` : `${ex.target} ${ex.unit}`;
  let mode = isReps ? 'counter' : 'timer';
  let count = 0, running = false, startAt = 0, elapsed = 0;

  const fmtTimer = (ms) => {
    const t = ms / 1000, m = Math.floor(t / 60), sec = (t % 60);
    return isMMSS || t >= 60 ? `${m}:${sec.toFixed(1).padStart(4, '0')}` : sec.toFixed(1);
  };
  const draw = () => {
    root.innerHTML = `<div class="page training-workspace training-manual">${pageHeader({ title: ex.title, sub: 'Ручное измерение', back: '#/prep/sport' })}
      <dl class="training-frame training-comparison" aria-label="Последний результат и норматив"><div><dt>Факт</dt><dd>${lastAccepted ? esc(lastAccepted.display) : '—'}</dd><span class="muted small">${lastAccepted ? fmtDate(lastAccepted.created_at) : 'Нет зачтённого результата'}</span></div><div><dt>Норматив</dt><dd>${esc(norm)}</dd><span class="muted small">100% шкалы</span></div></dl>
      <div class="training-split"><div>
      ${AI_EX[ex.id] ? `<a class="card link fit-promo mb12" href="#/fitness/${AI_EX[ex.id]}"><span class="eic fit-ic">${icon('camera', 18)}</span><div class="grow"><div class="training-promo-title">Счётчик по камере</div><div class="muted small">${ex.input === 'time' ? 'Измерение времени удержания' : 'Подсчёт повторений'}. Результат можно записать в норматив</div></div>${icon('chevron-right', 20)}</a>` : ''}
      <div class="card center training-counter">
        <p class="muted small">${esc(ex.hint)}</p>
        ${!isReps ? `<div class="seg mt12" style="max-width:300px;margin-inline:auto"><button data-act="mode" data-m="timer" class="${mode === 'timer' ? 'on' : ''}">Секундомер</button><button data-act="mode" data-m="manual" class="${mode === 'manual' ? 'on' : ''}">Вручную</button></div>` : `<div class="seg mt12" style="max-width:300px;margin-inline:auto"><button data-act="mode" data-m="counter" class="${mode === 'counter' ? 'on' : ''}">Счётчик</button><button data-act="mode" data-m="manual" class="${mode === 'manual' ? 'on' : ''}">Вручную</button></div>`}
        ${mode === 'counter' ? `<button class="counter-btn" data-act="inc" aria-label="Добавить повторение"><span id="cnt">${count}</span></button><div class="muted small">Нажимайте на счётчик после каждого ${ex.id === 'pistol' ? 'очка' : 'повторения'}</div>
          <div class="row mt12" style="justify-content:center"><button class="btn" data-act="dec">−1</button><button class="btn ghost" data-act="reset">Сброс</button></div>` : ''}
        ${mode === 'timer' ? `<div class="big-timer" id="tm">${fmtTimer(elapsed)}</div><div class="row" style="justify-content:center"><button class="btn ${running ? 'danger' : 'primary'}" data-act="toggle" style="min-width:140px">${icon(running ? 'square' : 'play', 18)} ${running ? 'Стоп' : elapsed ? 'Продолжить' : 'Старт'}</button><button class="btn ghost" data-act="reset">${icon('rotate-ccw', 16)} Сброс</button></div>` : ''}
        ${mode === 'manual' ? `<div class="form mt16" style="max-width:300px;margin-inline:auto;text-align:left">${isMMSS
          ? `<div class="grid2"><div class="fgroup"><label>Минуты</label><div class="inp"><input id="m_min" type="number" min="0" max="15" inputmode="numeric" placeholder="4"></div></div><div class="fgroup"><label>Секунды</label><div class="inp"><input id="m_sec" type="number" min="0" max="59" inputmode="numeric" placeholder="05"></div></div></div>`
          : `<div class="fgroup"><label>Результат (${esc(ex.unit)})</label><div class="inp"><input id="m_val" type="number" step="${ex.input === 'time' ? '0.1' : '1'}" min="0" inputmode="decimal" placeholder="${ex.target}"></div></div>`}</div>` : ''}
        <button class="btn primary block mt16" data-act="save" style="max-width:300px">${icon('check', 18)} Сохранить результат</button>
      </div></div><aside class="training-attempts" aria-label="История упражнения">
      ${hist.history.length > 1 ? `<div class="sect-title"><span>Динамика</span><span class="tiny muted">последние ${Math.min(12, hist.history.length)} попыток</span></div><div class="card">${trendChart(hist.history.slice(0, 12).reverse())}</div>` : ''}
      <div class="sect-title"><span>История попыток</span></div>
      <div class="card tight">${hist.history.length ? hist.history.map(h => `<div class="hist"><span>${esc(h.display)} <span class="tiny dim">· ${fmtDate(h.created_at)}</span></span><span class="row gap6"><b class="${gradeClass(h.grade)}">${h.grade} · ${h.pct}%</b><button class="btn sm icon ghost" data-act="rm" data-id="${h.id}" aria-label="Удалить попытку" style="min-height:28px;width:28px">${icon('trash-2', 14)}</button></span></div>`).join('') : empty('timer', 'Попыток пока нет')}</div></aside></div></div>`;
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
  root.innerHTML = `<div class="page training-workspace training-shooting">${pageHeader({ title: 'Стрельба', sub: 'Стрельба из пистолета', back: '#/prep' })}
    <a class="card link fit-promo mb12" href="#/shooting/scan"><span class="eic fit-ic">${icon('crosshair', 28)}</span><div class="grow"><div style="font-weight:700">Подсчёт по фото мишени</div><div class="muted small">Сфотографируйте мишень, отметьте пробоины — очки посчитаются, результат можно отправить инструктору на зачёт</div></div>${icon('chevron-right', 20)}</a>
    <div class="training-split"><div class="card"><div class="row between mb8"><span class="muted">Показатель стрельбы</span><b style="font-size:26px">${sh.pct}%</b></div>${progress(sh.pct, 'gold', true)}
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
  root.innerHTML = `<div class="page training-workspace training-tests">${pageHeader({ title: 'Тесты', sub: 'Проверьте знания — результат попадёт в профиль', back: '#/prep' })}
    <div class="training-frame training-matrix training-studies">${subjects.map(s => `<a class="training-exercise-tile" href="#/prep/tests/${s.id}"><div class="row"><span class="training-symbol">${icon('file-check', 24)}</span>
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
  const draw = (focusQuestion = false) => {
    const cur = q.questions[idx];
    const selected = answers.get(cur.id);
    root.innerHTML = `<div class="page training-workspace training-quiz">${pageHeader({ title: q.title, sub: `Вопрос ${idx + 1} из ${total}`, back: '#/prep/tests' })}
      <section class="training-frame training-question" aria-labelledby="training-question-title">
        ${progress((idx / total) * 100)}
        <h2 id="training-question-title" tabindex="-1">${esc(cur.q)}</h2>
        <div class="col" role="radiogroup" aria-labelledby="training-question-title">${cur.options.map((o, n) => `<button class="q-opt ${selected === o.i ? 'sel' : ''}" role="radio" aria-checked="${selected === o.i}" tabindex="${selected === o.i || (selected == null && n === 0) ? 0 : -1}" data-act="pick" data-i="${o.i}"><span class="mark">${'АБВГ'[n]}</span><span>${esc(o.t)}</span></button>`).join('')}</div>
      <div class="row training-question-nav">${idx > 0 ? `<button class="btn ghost grow" data-act="prev">${icon('arrow-left', 16)} Назад</button>` : ''}<button class="btn primary grow" data-act="next" ${answers.has(cur.id) ? '' : 'disabled'}>${idx === total - 1 ? 'Завершить' : 'Далее'} ${icon(idx === total - 1 ? 'check' : 'arrow-right', 16)}</button></div></section></div>`;
    if (focusQuestion) root.querySelector('#training-question-title').focus();
  };
  const choose = button => {
    answers.set(q.questions[idx].id, Number(button.dataset.i));
    for (const option of root.querySelectorAll('[role=radio][data-act=pick]')) {
      const selected = option === button;
      option.classList.toggle('sel', selected);
      option.setAttribute('aria-checked', String(selected));
      option.tabIndex = selected ? 0 : -1;
    }
    root.querySelector('[data-act=next]').disabled = false;
  };
  draw();
  root.onkeydown = event => {
    const chosen = event.target.closest?.('[role=radio][data-act=pick]');
    if (!chosen) return;
    const forward = event.key === 'ArrowRight' || event.key === 'ArrowDown';
    const backward = event.key === 'ArrowLeft' || event.key === 'ArrowUp';
    if (!forward && !backward) return;
    event.preventDefault();
    const options = [...chosen.parentElement.querySelectorAll('[role=radio]')];
    const next = options[(options.indexOf(chosen) + (forward ? 1 : -1) + options.length) % options.length];
    choose(next);
    next.focus();
  };
  actions(root, {
    pick: choose,
    prev: () => { idx--; draw(true); },
    next: async (b) => {
      if (idx < total - 1) { idx++; draw(true); return; }
      const r = await withLoading(b, () => post(`/api/quiz/${params.subject}`, { answers: [...answers].map(([qq, i]) => ({ q: qq, i })) }));
      result(r);
    },
    again: () => quiz({ root, params, alive }),
  });
  function result(r) {
    root.innerHTML = `<div class="page training-workspace training-quiz">${pageHeader({ title: 'Результат', sub: q.title, back: '#/prep/tests' })}
      <div class="training-split training-quiz-results"><section class="card center"><div class="muted">Правильных ответов</div><div class="result-pop"><div class="big ${gradeClass(r.grade)}">${r.score} / ${r.total}</div><span class="chip ${r.pct >= 70 ? 'green' : 'gold'}" style="font-size:14px">${r.grade} · ${r.pct}%</span></div>
        <div class="delta-bar mt16"><span class="small muted nowrap">Шкала «Тесты»</span><div class="grow">${progress(r.after, '', true)}</div><b>${r.before}% → ${r.after}%</b></div>
        <div class="row mt16" style="justify-content:center"><button class="btn" data-act="again">${icon('rotate-ccw', 16)} Пройти снова</button><a class="btn primary" href="#/skills">${icon('chart-column', 16)} К навыкам</a></div></section>
      <section><h2 class="training-list-title">Разбор ответов</h2>
      <div class="col">${r.review.map((x, n) => `<div class="card tight"><div class="row" style="align-items:flex-start"><span class="chip ${x.ok ? 'green' : 'red'}">${x.ok ? icon('check', 14) : icon('x', 14)} ${n + 1}</span><div class="grow"><div style="font-weight:600">${esc(x.q)}</div>
        ${x.ok ? '' : `<div class="small mt8 grade-bad">Ваш ответ: ${esc(x.chosen || '—')}</div>`}<div class="small mt8 c-green">Верно: ${esc(x.correct)}</div><div class="small muted mt8">${esc(x.explanation)}</div>
        ${state.config.ai ? `<button class="btn sm mt8" data-act="explain" data-id="${x.id}" data-ch="${esc(x.chosen || '')}">${icon('message-circle', 14)} Объяснить с ИИ</button><div class="ai-md small mt8 hidden" id="ex${x.id}"></div>` : ''}</div></div></div>`).join('')}</div></section></div></div>`;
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
  el.innerHTML = `<div class="training-frame training-matrix training-studies">${courses.map(c => `<a class="training-exercise-tile" href="#/prep/courses/${c.id}"><div class="row"><span class="training-symbol">${icon(c.icon, 24)}</span>
    <div class="grow"><div style="font-weight:650;line-height:1.3">${esc(c.title)}</div><div class="muted small">${c.hours} ч · ${c.lessons} уроков · ${esc(c.level)}</div></div></div>
    <div class="row mt12"><div class="grow">${progress(c.pct)}</div><b class="small">${c.pct}%</b></div></a>`).join('')}</div>`;
}
export async function courses({ root }) {
  root.innerHTML = `<div class="page training-workspace training-courses">${pageHeader({ title: 'Курсы', sub: 'Обучение и повышение квалификации', back: '#/prep' })}<div id="cl">${skeleton(3)}</div></div>`;
  await mountCourses(root.querySelector('#cl'));
}

export async function course({ root, params, alive }) {
  const r = await get(`/api/courses/${params.id}`);
  if (!alive()) return;
  let prog = r.progress; const c = r.course;
  const draw = () => {
    root.innerHTML = `<div class="page training-workspace training-course">${pageHeader({ title: c.title, back: '#/prep/courses', right: `<button class="iconbtn" data-act="bm" aria-label="В избранное">${icon('star', 20)}</button>` })}
      <div class="training-split training-course-layout"><article class="card"><h2>О курсе</h2><p class="muted">${esc(c.summary)}</p><div class="row wrap mt12"><span class="chip purple">${icon('clock', 14)} ${c.hours} ч</span><span class="chip">${esc(c.level)}</span><span class="chip blue">${c.lessons.length} уроков</span></div>
        <div class="row mt16"><div class="grow">${progress(prog.pct, '', true)}</div><b>${prog.pct}%</b></div></article>
      <section><h2 class="training-list-title">Уроки</h2>
      <div class="card tight">${c.lessons.map((l, i) => { const d = prog.done.includes(i); return `<div class="lesson"><button class="tcheck" data-act="lesson" data-i="${i}" data-d="${d ? 0 : 1}" aria-label="Отметить пройденным" style="width:26px;height:26px;border-radius:8px;border:1.5px solid ${d ? 'var(--green)' : 'var(--line2)'};background:${d ? 'var(--green)' : 'rgba(255,255,255,.04)'};color:${d ? '#04261a' : 'transparent'};display:grid;place-items:center;flex:none">${icon('check', 16)}</button>
        <div class="grow"><div style="font-weight:600;${d ? 'color:var(--muted)' : ''}">${i + 1}. ${esc(l.title)}</div><div class="small muted mt8">${esc(l.text)}</div></div></div>`; }).join('')}</div>
      ${prog.pct === 100 ? `<div class="alert ok mt16">${icon('circle-check', 20)}<span>Курс пройден. Прогресс учтён в разделе «Доп. навыки».</span></div>` : ''}</section></div></div>`;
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
    list.innerHTML = items.length ? `<div class="training-frame training-matrix training-studies">${items.map(n => `<article class="training-exercise-tile"><div class="row" style="align-items:flex-start"><span class="chip blue">${esc(n.kind)}</span><span class="grow"></span>
      <button class="btn sm icon ${n.bookmarked ? 'gold' : ''}" data-act="bm" data-id="${n.id}" aria-label="В избранное">${icon('star', 16)}</button></div>
      <h3 class="mt8" style="line-height:1.35">${esc(n.title)}</h3><p class="muted small mt8">${esc(n.desc)}</p>
      <a class="btn sm mt12" href="${esc(n.link)}" target="_blank" rel="noopener noreferrer">${icon('external-link', 16)} Открыть на adilet.zan.kz</a></article>`).join('')}</div>` : empty('search', 'Ничего не найдено');
  };
  el.querySelector('#q').addEventListener('input', debounce((e) => load(e.target.value), 250));
  actions(el, { bm: async (b) => { const r = await post('/api/bookmarks', { kind: 'npa', ref: b.dataset.id }); b.classList.toggle('gold', r.bookmarked); toast(r.bookmarked ? 'Добавлено в избранное' : 'Убрано из избранного', 'ok'); } });
  load();
}
export async function npa({ root }) {
  root.innerHTML = `<div class="page training-workspace training-library">${pageHeader({ title: 'Библиотека НПА', sub: 'Нормативные правовые акты', back: '#/prep' })}<div id="nl"></div></div>`;
  await mountNpa(root.querySelector('#nl'));
}

export async function faq({ root, alive }) {
  const { items } = await get('/api/faq');
  if (!alive()) return;
  root.innerHTML = `<div class="page training-workspace training-faq">${pageHeader({ title: 'Вопросы и ответы', back: '#/prep' })}<div class="training-split"><div class="card tight">${items.map((x, i) => `<button class="acc-q" data-act="acc" data-i="${i}" aria-expanded="false"><span>${esc(x.q)}</span>${icon('chevron-down', 20)}</button><div class="acc-a hidden" id="a${i}">${esc(x.a)}</div>`).join('')}</div>
    <aside class="card training-faq-help"><h2>Остался вопрос?</h2><a class="btn sm primary" href="#/assistant">Спросить помощника ${icon('arrow-up-right', 16)}</a></aside></div></div>`;
  actions(root, { acc: (b) => { const a = root.querySelector(`#a${b.dataset.i}`); const open = a.classList.toggle('hidden'); b.setAttribute('aria-expanded', String(!open)); } });
}

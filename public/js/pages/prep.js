import { toolSection } from '../work-tools.js';
import { mistakes, noteAnswer } from '../quiz-mistakes.js';
import { get, post, del } from '../api.js';
import { dial, mdLite, setDial, trendChart } from '../fx.js';
import { state } from '../state.js';
import {
  icon, esc, pageHeader, progress, empty, actions, modal, toast, debounce, gradeClass, fmtDate, pctColor, withLoading, skeleton, timeAgo, art, award, scan, picTile, plural, EX_ART,
} from '../ui.js';

const AI_EX = { pullups: 'pullups', pushups: 'pushups', plank: 'plank' }; // нормативы, которые можно считать камерой (тренировки по камере)

// =====================================================================================
// Хаб «Подготовка»
// =====================================================================================
export async function hub({ root, alive }) {
  const [{ skills: s }, courses] = await Promise.all([get('/api/skills'), get('/api/courses')]);
  if (!alive()) return;
  const cp = courses.courses.length ? Math.round(courses.courses.reduce((a, c) => a + c.pct, 0) / courses.courses.length) : 0;
  const shot = s.shooting.items[0]?.display;
  root.innerHTML = `<div class="page training-workspace">
    ${pageHeader({ title: 'Подготовка', sub: 'Физические нормативы, проверка знаний и обучение' })}
    <div class="as-bento">
      <section class="as-card as-photo is-large as-span-7" aria-labelledby="prep-ai-title">
        <div><h2 id="prep-ai-title">Тренировки по камере</h2><p>Камера считает полные повторения и подсказывает, как встать в кадре.</p>
          <a class="btn" href="#/fitness">Выбрать упражнение ${icon('arrow-right', 18)}</a></div>
        ${scan('pushup')}
      </section>
      <section class="as-card as-fill-sun as-level as-span-5" aria-labelledby="prep-skill-title">
        <h2 id="prep-skill-title">Профессиональные навыки</h2>${award('badge', 'as-corner')}
        <p class="as-big"><strong>${s.professional}</strong>%</p>${progress(s.professional, '', true)}
        <a class="btn" href="#/skills">Динамика навыков</a>
      </section>
    </div>
    <h2 class="as-h2">Нормативы и тесты</h2>
    <div class="as-pics">
      ${picTile({ href: '#/prep/sport', picture: 'dumbbell', title: 'Спорт', text: `Сдано ${s.sport.passed} из ${s.sport.total}`, pct: s.sport.pct })}
      ${picTile({ href: '#/prep/tests', picture: 'test', title: 'Тесты', text: `Пройдено ${s.tests.passed} из ${s.tests.total}`, pct: s.tests.pct })}
      ${picTile({ href: '#/prep/shooting', picture: 'target', title: 'Стрельба', text: s.shooting.passed ? `Результат: ${shot}` : 'Результат не введён', pct: s.shooting.pct })}
    </div>
    <h2 class="as-h2">Учебные материалы</h2>
    <div class="as-pics">
      ${picTile({ href: '#/prep/courses', picture: 'course', title: 'Курсы', text: 'Прогресс обучения', pct: cp })}
      ${picTile({ href: '#/prep/npa', picture: 'law', title: 'Библиотека НПА', text: 'Кодексы и законы РК' })}
      ${picTile({ href: '#/prep/faq', picture: 'loupe', title: 'Вопросы и ответы', text: 'Ответы на частые вопросы' })}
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
    <div class="as-bento">
      <section class="as-card as-fill-sky as-level as-span-5" aria-labelledby="sport-total">
        <h2 id="sport-total">Спортивные показатели</h2>${award('medal', 'as-corner')}
        <p class="as-big"><strong>${sp.pct}</strong>%</p>${progress(sp.pct, '', true)}
        <p class="as-note">Сдано нормативов: ${sp.passed} из ${sp.total}</p>
      </section>
      <div class="as-pics as-pics-two as-span-7">
        ${picTile({ href: '#/fitness', picture: 'tripod', title: 'Тренировки по камере', text: 'Выбор упражнения и история' })}
        ${picTile({ href: '#/fitcard', picture: 'heart', title: 'Физическая карта', text: 'Результаты и сроки' })}
      </div>
    </div>
    <h2 class="as-h2" id="sport-exercises">Упражнения</h2>
    <div class="as-exs">${sp.items.map((i, n) => `<article class="as-ex">
      <a class="as-ex-pic" href="#/prep/sport/${i.id}" tabindex="-1" aria-hidden="true">${scan(EX_ART[i.id] ?? 'timer')}</a>
      <div class="as-ex-copy"><div class="as-ex-head"><h3>${esc(i.title)}</h3>${i.grade ? `<span class="as-grade ${gradeClass(i.grade)}">${esc(i.grade)}</span>` : ''}</div>
        <p>${i.value == null ? 'Ещё не сдавалось' : `Последний результат: <b>${esc(i.display)}</b>`}</p>${progress(i.pct ?? 0, pctColor(i.pct ?? 0))}
        <div class="as-ex-foot">${AI_EX[i.id] ? `<a class="btn sm primary" href="#/fitness/${AI_EX[i.id]}">${icon('camera', 16)} По камере</a>` : ''}<a class="btn sm" href="#/prep/sport/${i.id}">${AI_EX[i.id] ? 'Вручную' : 'Ввести результат'}</a></div></div>
    </article>`).join('')}</div></div>`;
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
    root.innerHTML = `<div class="page training-workspace training-manual">${pageHeader({ title: ex.title, sub: 'Ручное измерение', back: '#/prep/sport', picture: EX_ART[ex.id] })}
      <dl class="training-frame training-comparison" aria-label="Последний результат и норматив"><div><dt>Факт</dt><dd>${lastAccepted ? esc(lastAccepted.display) : '—'}</dd><span class="muted small">${lastAccepted ? fmtDate(lastAccepted.created_at) : 'Нет зачтённого результата'}</span></div><div><dt>Норматив</dt><dd>${esc(norm)}</dd><span class="muted small">100% шкалы</span></div></dl>
      <div class="training-split"><div>
      ${AI_EX[ex.id] ? `<a class="card link fit-promo mb12" href="#/fitness/${AI_EX[ex.id]}">${art(EX_ART[ex.id], 'as-promo-mini', 720)}<div class="grow"><div class="training-promo-title">Счётчик по камере</div><div class="muted small">${ex.input === 'time' ? 'Измерение времени удержания' : 'Подсчёт повторений'}. Результат можно записать в норматив</div></div>${icon('chevron-right', 20)}</a>` : ''}
      <div class="card center training-counter">
        <p class="muted small">${esc(ex.hint)}</p>
        ${!isReps ? `<div class="seg mt12" style="max-width:300px;margin-inline:auto"><button data-act="mode" data-m="timer" class="${mode === 'timer' ? 'on' : ''}">Секундомер</button><button data-act="mode" data-m="manual" class="${mode === 'manual' ? 'on' : ''}">Вручную</button></div>` : `<div class="seg mt12" style="max-width:300px;margin-inline:auto"><button data-act="mode" data-m="counter" class="${mode === 'counter' ? 'on' : ''}">Счётчик</button><button data-act="mode" data-m="manual" class="${mode === 'manual' ? 'on' : ''}">Вручную</button></div>`}
        ${mode === 'counter' ? `${dial(count / ex.target, ex.target, `<button class="counter-btn" data-act="inc" aria-label="Добавить повторение"><span id="cnt">${count}</span><small>из ${ex.target}</small></button>`)}<div class="muted small">Нажимайте на счётчик после каждого ${ex.id === 'pistol' ? 'очка' : 'повторения'}</div>
          <div class="row mt12" style="justify-content:center"><button class="btn" data-act="dec">−1</button><button class="btn ghost" data-act="reset">Сброс</button></div>` : ''}
        ${mode === 'timer' ? `${dial(elapsed / 1000 / ex.target, 60, `<div class="big-timer" id="tm">${fmtTimer(elapsed)}</div><small>норматив ${esc(norm)}</small>`)}<div class="row" style="justify-content:center"><button class="btn ${running ? 'danger' : 'primary'}" data-act="toggle" style="min-width:140px">${icon(running ? 'square' : 'play', 18)} ${running ? 'Стоп' : elapsed ? 'Продолжить' : 'Старт'}</button><button class="btn ghost" data-act="reset">${icon('rotate-ccw', 16)} Сброс</button></div>` : ''}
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
      setDial(root, elapsed / 1000 / ex.target);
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
    inc: () => { count = Math.min(ex.id === 'pistol' ? 30 : 300, count + 1); root.querySelector('#cnt').textContent = count; setDial(root, count / ex.target); navigator.vibrate?.(count === ex.target ? [30, 60, 30] : 15); },
    dec: () => { count = Math.max(0, count - 1); root.querySelector('#cnt').textContent = count; setDial(root, count / ex.target); },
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
const RINGS = Array.from({ length: 10 }, (_, index) => index + 1);
/** Мишень серии: щелчок по кольцу ставит очки, поле ввода остаётся рядом. */
const targetFace = series => `<svg class="as-target" viewBox="0 0 220 220" data-series="${series}" aria-hidden="true">${RINGS.map(value => `<circle class="${value > 9 ? 'is-ten' : value > 6 ? 'is-dark' : ''}" data-value="${value}" cx="110" cy="110" r="${(108 - (value - 1) * 10.6).toFixed(1)}"/>`).join('')}<text x="110" y="110" dy=".36em" text-anchor="middle"></text></svg>`;
export async function shooting({ root, alive }) {
  const [hist, sk] = await Promise.all([get('/api/results?exercise=pistol'), get('/api/skills')]);
  if (!alive()) return;
  const sh = sk.skills.shooting;
  root.innerHTML = `<div class="page training-workspace training-shooting">${pageHeader({ title: 'Стрельба', sub: 'Стрельба из пистолета', back: '#/prep' })}
    <a class="card link fit-promo mb12" href="#/shooting/scan">${art('target', 'as-promo-mini')}<div class="grow"><div style="font-weight:700">Подсчёт по фото мишени</div><div class="muted small">Сфотографируйте мишень и отметьте пробоины. Очки посчитаются сами, результат можно отправить инструктору</div></div>${icon('chevron-right', 20)}</a>
    <div class="training-split"><div class="card"><div class="row between mb8"><span class="muted">Показатель стрельбы</span><b style="font-size:26px">${sh.pct}%</b></div>${progress(sh.pct, 'gold', true)}
      <p class="muted small mt8">${esc(hist.exercise.hint)} Результат вводится после зачётных стрельб.</p>
      <form class="form mt12" id="sf" novalidate><div class="as-series">${[1, 2, 3].map(i => `<div class="fgroup">${targetFace(i)}<label for="series-${i}">Серия ${i}</label><div class="inp"><input type="number" id="series-${i}" name="s${i}" min="0" max="10" inputmode="numeric" placeholder="0–10"></div></div>`).join('')}</div>
        <div class="row between"><span class="muted">Итого</span><b id="tot" style="font-size:22px">0 / 30</b></div>
        <button class="btn primary" type="submit">${icon('check', 18)} Сохранить результат</button></form></div>
      <div><div class="sect-title" style="margin-top:0"><span>История</span></div><div class="card tight">${hist.history.length ? hist.history.map(h => `<div class="hist"><span>${esc(h.display)} <span class="tiny dim">· ${fmtDate(h.created_at)}</span></span><span class="row gap6"><b class="${gradeClass(h.grade)}">${h.grade} · ${h.pct}%</b><button class="btn sm icon ghost" data-act="rm" data-id="${h.id}" aria-label="Удалить" style="min-height:28px;width:28px">${icon('trash-2', 14)}</button></span></div>`).join('') : empty('crosshair', 'Результатов пока нет')}</div></div></div></div>`;
  const form = root.querySelector('#sf');
  const sum = () => [1, 2, 3].reduce((a, i) => a + (Number(form[`s${i}`].value) || 0), 0);
  const paint = () => {
    root.querySelector('#tot').textContent = `${sum()} / 30`;
    for (const face of root.querySelectorAll('.as-target')) {
      const raw = form[`s${face.dataset.series}`].value, value = raw === '' ? null : Number(raw);
      for (const ring of face.querySelectorAll('circle')) ring.classList.toggle('is-hit', Number(ring.dataset.value) === value);
      face.querySelector('text').textContent = value ?? ''; face.classList.toggle('has-value', value != null);
    }
  };
  form.addEventListener('input', paint);
  form.addEventListener('click', event => { const ring = event.target.closest('.as-target circle'); if (!ring) return; form[`s${ring.closest('.as-target').dataset.series}`].value = ring.dataset.value; paint(); });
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
const TEST_ART = { constitution: 'law', law: 'cap', service: 'cap', ethics: 'certificate', corruption: 'gavel', anticorruption: 'gavel' };
export async function tests({ root, alive }) {
  const { subjects } = await get('/api/quiz');
  if (!alive()) return;
  const missed = mistakes().length;
  root.innerHTML = `<div class="page training-workspace training-tests">${pageHeader({ title: 'Тесты', sub: 'Проверьте знания — результат попадёт в профиль', back: '#/prep' })}
    <div class="as-pics" data-count="3">
      ${picTile({ href: '#/prep/tests/exam', picture: 'timer', title: 'Пробный экзамен', text: '20 вопросов из всех тем за 20 минут' })}
      ${picTile({ href: '#/prep/tests/practice/all', picture: 'course', title: 'Тренировка', text: 'Разбор сразу после каждого ответа' })}
      ${picTile({ href: '#/prep/tests/practice/mistakes', picture: 'loupe', title: 'Работа над ошибками', text: missed ? `В списке: ${missed}` : 'Список пока пуст' })}
    </div>
    <h2 class="as-h2">Тесты на оценку</h2>
    <div class="as-studies" data-count="${subjects.length}">${subjects.map((s, n) => `<article class="as-study">
      <a class="as-study-pic" href="#/prep/tests/${s.id}" tabindex="-1" aria-hidden="true">${art(TEST_ART[s.id] ?? ['test', 'law', 'badge', 'certificate'][n % 4])}</a>
      <span class="as-study-copy"><strong>${esc(s.title)}</strong><small>${esc(s.desc)}</small>
        <span class="as-study-meta"><span>${s.total} вопросов</span><span>попыток: ${s.attempts}</span>${s.last ? `<b>${s.last.score} из ${s.last.total}</b>` : ''}</span></span>
      <span class="as-study-foot"><a class="btn ${s.last ? '' : 'primary'}" href="#/prep/tests/${s.id}">${s.last ? 'Пройти снова' : 'Начать тест'}</a><a class="btn ghost" href="#/prep/tests/practice/${s.id}" aria-label="Тренировка: ${esc(s.title)}">Тренировка</a></span></article>`).join('')}</div>
    ${toolSection('Проверка бумажных бланков', ['exam'])}</div>`;
}

export async function quiz({ root, params, alive }) {
  const q = await get(`/api/quiz/${params.subject}`);
  if (!alive()) return;
  const answers = new Map(); let idx = 0;
  const total = q.questions.length;
  const draw = (focusQuestion = false, step = 0) => { // step: 1 — вперёд, −1 — назад; вопрос приезжает с той же стороны
    const cur = q.questions[idx];
    const selected = answers.get(cur.id);
    root.innerHTML = `<div class="page training-workspace training-quiz">${pageHeader({ title: q.title, sub: `Вопрос ${idx + 1} из ${total}`, back: '#/prep/tests', picture: TEST_ART[params.subject] })}
      <section class="training-frame training-question ${step ? (step > 0 ? 'is-next' : 'is-prev') : ''}" aria-labelledby="training-question-title">
        ${progress((idx / total) * 100)}
        <h2 id="training-question-title" tabindex="-1">${esc(cur.q)}</h2>
        <div class="col" role="radiogroup" aria-labelledby="training-question-title">${cur.options.map((o, n) => `<button class="q-opt ${selected === o.i ? 'sel' : ''}" role="radio" aria-checked="${selected === o.i}" tabindex="${selected === o.i || (selected == null && n === 0) ? 0 : -1}" data-act="pick" data-i="${o.i}"><span class="mark">${'АБВГ'[n]}</span><span>${esc(o.t)}</span></button>`).join('')}</div>
      <div class="row training-question-nav">${idx > 0 ? `<button class="btn ghost grow" data-act="prev">${icon('arrow-left', 16)} Назад</button>` : ''}<button class="btn primary grow" data-act="next" ${answers.has(cur.id) ? '' : 'disabled'}>${idx === total - 1 ? 'Завершить' : 'Далее'} ${icon(idx === total - 1 ? 'check' : 'arrow-right', 16)}</button></div></section></div>`;
    const line = root.querySelector('.training-question .progress > i');
    if (step && line) { const width = line.style.width; line.style.width = `${((idx - step) / total) * 100}%`; void line.offsetWidth; line.style.width = width; }
    if (focusQuestion) root.querySelector('#training-question-title').focus({ preventScroll: true });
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
    prev: () => { idx--; draw(true, -1); },
    next: async (b) => {
      if (idx < total - 1) { idx++; draw(true, 1); return; }
      const r = await withLoading(b, () => post(`/api/quiz/${params.subject}`, { answers: [...answers].map(([qq, i]) => ({ q: qq, i })) }));
      result(r);
    },
    again: () => quiz({ root, params, alive }),
  });
  function result(r) {
    for (const x of r.review) noteAnswer(`${params.subject}:${x.id}`, x.ok);
    root.innerHTML = `<div class="page training-workspace training-quiz">${pageHeader({ title: 'Результат', sub: q.title, back: '#/prep/tests', picture: r.pct >= 70 ? 'trophy' : 'course' })}
      <div class="training-split training-quiz-results"><section class="card center"><div class="muted">Правильных ответов</div>${dial(0, r.total, `<span class="as-dial-score">${r.score}</span><small>из ${r.total}</small>`)}<div class="result-pop"><span class="chip ${r.pct >= 70 ? 'green' : 'gold'}" style="font-size:14px">${r.grade} · ${r.pct}%</span></div>
        <div class="delta-bar mt16"><span class="small muted nowrap">Шкала «Тесты»</span><div class="grow">${progress(r.after, '', true)}</div><b>${r.before}% → ${r.after}%</b></div>
        <div class="row mt16" style="justify-content:center"><button class="btn" data-act="again">${icon('rotate-ccw', 16)} Пройти снова</button>${r.score < r.total ? '<a class="btn primary" href="#/prep/tests/practice/mistakes">Работа над ошибками</a>' : `<a class="btn primary" href="#/skills">${icon('chart-column', 16)} К навыкам</a>`}</div></section>
      <section><h2 class="training-list-title">Разбор ответов</h2>
      <div class="col">${r.review.map((x, n) => `<div class="card tight"><div class="row" style="align-items:flex-start"><span class="chip ${x.ok ? 'green' : 'red'}">${x.ok ? icon('check', 14) : icon('x', 14)} ${n + 1}</span><div class="grow"><div style="font-weight:600">${esc(x.q)}</div>
        ${x.ok ? '' : `<div class="small mt8 grade-bad">Ваш ответ: ${esc(x.chosen || '—')}</div>`}<div class="small mt8 c-green">Верно: ${esc(x.correct)}</div><div class="small muted mt8">${esc(x.explanation)}</div>
        ${state.config.ai ? `<button class="btn sm mt8" data-act="explain" data-id="${x.id}" data-ch="${esc(x.chosen || '')}">${icon('message-circle', 14)} Объяснить с ИИ</button><div class="ai-md small mt8 hidden" id="ex${x.id}"></div>` : ''}</div></div></div>`).join('')}</div></section></div></div>`;
    root.querySelector('.as-dial').classList.toggle('is-low', r.pct < 70); requestAnimationFrame(() => setDial(root, r.score / r.total));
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
/** Обложка курса по его значку из базы. */
const COURSE_ART = { shield: 'cuffs', 'shield-check': 'cuffs', 'message-circle': 'chat', 'messages-square': 'chat', handshake: 'chat', users: 'people', scale: 'law', gavel: 'gavel', 'heart-pulse': 'medkit', 'heart-handshake': 'heart', dumbbell: 'dumbbell', activity: 'dumbbell', languages: 'megaphone', lock: 'lock', 'lock-keyhole': 'lock', crosshair: 'target' };
export async function mountCourses(el) {
  const { courses } = await get('/api/courses');
  // Начатый курс стоит первым и крупнее остальных
  const lead = courses.filter(c => c.pct > 0 && c.pct < 100).sort((a, b) => b.pct - a.pct)[0];
  const list = lead ? [lead, ...courses.filter(c => c !== lead)] : courses;
  el.innerHTML = `<div class="as-studies">${list.map((c, n) => `<a class="as-study ${c === lead ? 'is-lead' : ''}" href="#/prep/courses/${c.id}">
    ${art(COURSE_ART[c.icon] ?? 'course')}
    <span class="as-study-copy"><strong>${esc(c.title)}</strong><span class="as-study-meta"><span>${c.lessons} ${plural(c.lessons, 'урок', 'урока', 'уроков')}</span><span>${c.minutes} мин</span><span>${esc(c.level)}</span></span></span>
    <span class="as-pic-pct"><b>${c.pct}%</b><span class="as-pic-bar" aria-hidden="true"><i style="width:${c.pct}%"></i></span></span></a>`).join('')}</div>`;
}
export async function courses({ root }) {
  root.innerHTML = `<div class="page training-workspace training-courses">${pageHeader({ title: 'Курсы', sub: 'Обучение и повышение квалификации', back: '#/prep' })}<div id="cl">${skeleton(3)}</div></div>`;
  await mountCourses(root.querySelector('#cl'));
}

/** Тест по той же теме, что и курс. */
const COURSE_TEST = { basics: 'law', ethics: 'ethics', anticorruption: 'anticorruption' };
const readingTime = lesson => Math.max(1, Math.round(lesson.body.split(/\s+/).length / 160));

export async function course({ root, params, query = {}, alive }) {
  const r = await get(`/api/courses/${params.id}`);
  if (!alive()) return;
  let prog = r.progress; const c = r.course, unread = c.lessons.findIndex((_, i) => !prog.done.includes(i));
  let at = c.lessons[Number(query.l) - 1] ? Number(query.l) - 1 : Math.max(0, unread), tried = new Set();
  const save = async (index, done) => { prog = (await post(`/api/courses/${params.id}/lesson`, { index, done })).progress; };
  const draw = () => {
    const l = c.lessons[at], done = prog.done.includes(at), solved = tried.has(l.check.a), wrong = [...tried].filter(i => i !== l.check.a);
    root.innerHTML = `<div class="page training-workspace training-course">${pageHeader({ title: c.title, sub: c.summary, back: '#/prep/courses', picture: COURSE_ART[c.icon], right: `<button class="iconbtn" data-act="bm" aria-label="В избранное">${icon('star', 20)}</button>` })}
      <div class="as-course">
        <nav class="training-frame as-lessons" aria-label="Уроки курса"><div class="row"><div class="grow">${progress(prog.pct, '', true, 'Пройдено')}</div><b>${prog.pct}%</b></div>
          <ol>${c.lessons.map((item, i) => { const ok = prog.done.includes(i); return `<li><button type="button" class="${i === at ? 'is-now' : ''} ${ok ? 'is-done' : ''}" data-act="open" data-i="${i}" ${i === at ? 'aria-current="step"' : ''}><span class="as-lesson-no">${ok ? icon('check', 17) : i + 1}</span><span><strong>${esc(item.title)}</strong><small>${readingTime(item)} мин${ok ? ', пройден' : ''}</small></span></button></li>`; }).join('')}</ol></nav>
        <article class="training-frame as-lesson" aria-labelledby="lesson-title">
          <p class="as-topic">Урок ${at + 1} из ${c.lessons.length}</p><h2 id="lesson-title" tabindex="-1">${esc(l.title)}</h2>
          <div class="as-prose">${mdLite(l.body).replaceAll('h4>', 'h3>')}</div>
          <section class="as-self-check" aria-labelledby="lesson-check"><h3 id="lesson-check">Проверьте себя</h3><p>${esc(l.check.q)}</p>
            <div class="col">${l.check.o.map((text, i) => `<button type="button" class="q-opt ${solved && i === l.check.a ? 'is-right' : wrong.includes(i) ? 'is-wrong' : ''}" data-act="answer" data-i="${i}" ${solved || wrong.includes(i) ? 'disabled' : ''}><span class="mark">${solved && i === l.check.a ? icon('check', 20) : wrong.includes(i) ? icon('x', 20) : 'АБВГ'[i]}</span><span>${esc(text)}</span></button>`).join('')}</div>
            <div class="as-answer ${solved ? 'is-right' : 'is-wrong'}" role="status" ${tried.size ? '' : 'hidden'}><strong>${solved ? 'Верно' : 'Не совсем так'}</strong><p>${solved ? esc(l.check.e) : 'Перечитайте урок и выберите другой ответ.'}</p></div></section>
          <footer class="as-lesson-foot">${at ? `<button type="button" class="btn ghost" data-act="open" data-i="${at - 1}">${icon('arrow-left', 16)} Назад</button>` : ''}<button type="button" class="btn ${done ? '' : 'primary'}" data-act="lesson" aria-pressed="${done}">${icon('check', 16)} ${done ? 'Урок пройден' : 'Отметить пройденным'}</button>${at < c.lessons.length - 1 ? `<button type="button" class="btn ${done ? 'primary' : 'ghost'}" data-act="open" data-i="${at + 1}">Следующий урок ${icon('arrow-right', 16)}</button>` : ''}</footer>
          ${prog.pct === 100 ? `<div class="alert ok">${icon('circle-check', 20)}<span>Курс пройден, прогресс учтён в дополнительных навыках.${COURSE_TEST[c.id] ? ` <a href="#/prep/tests/${COURSE_TEST[c.id]}">Проверить знания тестом</a>` : ' <a href="#/prep/courses">Выбрать другой курс</a>'}</span></div>` : ''}
        </article></div></div>`;
  };
  draw();
  actions(root, {
    open: b => {
      at = Number(b.dataset.i); tried = new Set(); draw();
      root.querySelector('#lesson-title').focus({ preventScroll: true });
      root.querySelector('.as-lesson').scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    },
    answer: async b => {
      const i = Number(b.dataset.i), right = i === c.lessons[at].check.a, index = at;
      tried.add(i); draw();
      if (right && !prog.done.includes(index)) { await save(index, true); if (alive()) draw(); } // верный ответ отмечает урок сам
    },
    lesson: async () => { await save(at, !prog.done.includes(at)); if (alive()) draw(); },
    bm: async () => { const b = await post('/api/bookmarks', { kind: 'course', ref: params.id }); toast(b.bookmarked ? 'Курс добавлен в избранное' : 'Убрано из избранного', 'ok'); },
  });
}

// =====================================================================================
// НПА и FAQ
// =====================================================================================
const COVER = { Конституция: 'sky', Кодекс: 'tulip', Закон: 'sun' };
/** Название на обложке: без приписок в скобках и без повтора вида акта. */
const coverTitle = item => item.title.replace(/\s*\([^)]*\)\s*$/, '').replace(/^Закон\s+«(.+)»$/, '$1');
export async function mountNpa(el) {
  el.innerHTML = `<div class="inp mb12">${icon('search', 18)}<input type="search" id="q" placeholder="Поиск по законам и кодексам" autocomplete="off"></div><div id="list">${skeleton(3)}</div>`;
  const list = el.querySelector('#list');
  const load = async (q = '') => {
    const { items } = await get(`/api/npa?q=${encodeURIComponent(q)}`);
    list.innerHTML = items.length ? `<div class="as-library">${items.map(n => `<article class="as-code">
      <a class="as-code-cover" style="--cover:url('/img/art/cover_${COVER[n.kind] ?? 'sky'}.webp')" href="${esc(n.link)}" target="_blank" rel="noopener noreferrer" aria-label="${esc(n.title)}. Открыть на adilet.zan.kz"><small>${esc(n.kind)}</small><strong lang="ru">${esc(coverTitle(n))}</strong><img src="/img/award/badge.webp" alt="" width="400" height="400" loading="lazy"></a>
      <p>${esc(n.desc)}</p>
      <div class="as-code-foot"><a href="${esc(n.link)}" target="_blank" rel="noopener noreferrer" tabindex="-1" aria-hidden="true">adilet.zan.kz ${icon('arrow-up-right', 16)}</a><button class="btn sm icon ${n.bookmarked ? 'gold' : ''}" data-act="bm" data-id="${n.id}" aria-label="В избранное: ${esc(n.title)}" aria-pressed="${Boolean(n.bookmarked)}">${icon('star', 16)}</button></div></article>`).join('')}</div>` : empty('search', 'Ничего не найдено');
  };
  el.querySelector('#q').addEventListener('input', debounce((e) => load(e.target.value), 250));
  actions(el, { bm: async (b) => { const r = await post('/api/bookmarks', { kind: 'npa', ref: b.dataset.id }); b.classList.toggle('gold', r.bookmarked); b.setAttribute('aria-pressed', String(Boolean(r.bookmarked))); toast(r.bookmarked ? 'Добавлено в избранное' : 'Убрано из избранного', 'ok'); } });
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
    <aside class="card training-faq-help">${art('question')}<h2>Остался вопрос?</h2><a class="btn sm primary" href="#/assistant">Спросить помощника ${icon('arrow-up-right', 16)}</a></aside></div></div>`;
  actions(root, { acc: (b) => { const a = root.querySelector(`#a${b.dataset.i}`); const open = a.classList.toggle('hidden'); b.setAttribute('aria-expanded', String(!open)); } });
}

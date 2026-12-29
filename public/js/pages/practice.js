// Подготовка к тестам без оценки: разбор сразу после ответа, работа над ошибками и пробный экзамен на время.
// В профиль попадает только результат обычного теста (prep.js).
import { get } from '../api.js';
import { dial, setDial } from '../fx.js';
import { icon, esc, pageHeader, progress, empty, actions, plural, confirmDialog } from '../ui.js';
import { mistakes, noteAnswer } from '../quiz-mistakes.js';

const EXAM_SIZE = 20, EXAM_MIN = 20, PASS = 70;
const LETTERS = 'АБВГДЕ';
const BACK = '#/prep/tests';
const clock = sec => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
const shuffle = list => { const a = [...list]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const count = n => `${n} ${plural(n, 'вопрос', 'вопроса', 'вопросов')}`;

/** Цифры 1–4 выбирают ответ, Enter ведёт дальше. */
function keys(root, alive, { pick, next }) {
  const on = event => {
    if (!alive() || !root.isConnected) { document.removeEventListener('keydown', on); return; }
    if (event.ctrlKey || event.altKey || event.metaKey || document.querySelector('dialog[open], .sheet')) return;
    const n = Number(event.key);
    if (n >= 1 && n <= 6) pick(n - 1);
    else if (event.key === 'Enter' && !event.target.closest?.('button, a')) next();
  };
  document.addEventListener('keydown', on);
}

const optionList = (cur, chosen, open) => `<div class="col" role="radiogroup" aria-labelledby="practice-question">${cur.options.map((o, n) => {
  const right = open && o.i === cur.answer, wrong = open && o.i === chosen && !right;
  return `<button type="button" class="q-opt ${right ? 'is-right' : wrong ? 'is-wrong' : chosen === o.i ? 'sel' : ''}" role="radio" aria-checked="${chosen === o.i}" data-act="pick" data-i="${o.i}" ${open ? 'disabled' : ''}><span class="mark">${right ? icon('check', 20) : wrong ? icon('x', 20) : LETTERS[n]}</span><span>${esc(o.t)}${right ? '<span class="sr"> — верный ответ</span>' : wrong ? '<span class="sr"> — ваш ответ, неверно</span>' : ''}</span></button>`;
}).join('')}</div>`;

const reviewList = list => `<div class="col">${list.map(({ q, chosen }) => `<div class="card tight as-review"><strong>${esc(q.q)}</strong><p class="grade-bad">Ваш ответ: ${esc(q.options.find(o => o.i === chosen)?.t ?? 'нет ответа')}</p><p class="c-green">Верно: ${esc(q.options.find(o => o.i === q.answer).t)}</p><p class="muted">${esc(q.explanation)}</p></div>`).join('')}</div>`;

// =====================================================================================
// Тренировка с разбором
// =====================================================================================
export async function practice({ root, params, alive }) {
  const own = params.subject === 'mistakes', data = await get(`/api/quiz/${encodeURIComponent(own ? 'all' : params.subject)}?practice=1`);
  if (!alive()) return;
  const wanted = own ? new Set(mistakes()) : null, list = shuffle(own ? data.questions.filter(q => wanted.has(q.id)) : data.questions);
  const title = own ? 'Работа над ошибками' : `Тренировка: ${data.title}`;
  if (!list.length) {
    root.innerHTML = `<div class="page training-workspace">${pageHeader({ title, back: BACK, picture: 'trophy' })}<div class="card">${empty('circle-check', 'Вопросов с ошибками нет. Они появятся здесь после теста или тренировки.', `<a class="btn primary mt12" href="#/prep/tests/practice/all">Тренировка по всем темам</a>`)}</div></div>`;
    return;
  }
  let idx = 0, chosen = null; const wrong = []; let right = 0;
  const draw = (step = 0) => {
    const cur = list[idx], open = chosen !== null, ok = chosen === cur.answer;
    root.innerHTML = `<div class="page training-workspace training-quiz">${pageHeader({ title, sub: `Вопрос ${idx + 1} из ${list.length}`, back: BACK, picture: own ? 'loupe' : 'course' })}
      <section class="training-frame training-question ${step ? 'is-next' : ''}" aria-labelledby="practice-question">
        ${progress((idx + (open ? 1 : 0)) / list.length * 100)}
        ${params.subject === 'all' || own ? `<p class="as-topic">${esc(cur.topic)}</p>` : ''}
        <h2 id="practice-question" tabindex="-1">${esc(cur.q)}</h2>
        ${optionList(cur, chosen, open)}
        <div class="as-answer ${ok ? 'is-right' : 'is-wrong'}" role="status" ${open ? '' : 'hidden'}><strong>${ok ? 'Верно' : 'Неверно'}</strong><p>${esc(cur.explanation)}</p></div>
        <div class="row training-question-nav"><span class="muted grow">Верно: ${right}, ошибок: ${wrong.length}</span><button class="btn primary" data-act="next" ${open ? '' : 'disabled'}>${idx === list.length - 1 ? 'Итог' : 'Дальше'} ${icon('arrow-right', 16)}</button></div></section></div>`;
    if (step) root.querySelector('#practice-question').focus({ preventScroll: true });
    if (open) root.querySelector('[data-act=next]').focus({ preventScroll: true });
  };
  const pick = i => {
    if (chosen !== null || !list[idx]) return;
    const cur = list[idx]; chosen = i;
    if (chosen === cur.answer) right++; else wrong.push({ q: cur, chosen });
    noteAnswer(cur.id, chosen === cur.answer);
    draw();
  };
  const next = () => {
    if (chosen === null) return;
    chosen = null; idx++;
    if (idx < list.length) draw(1); else finish();
  };
  const finish = () => {
    const pct = Math.round(right / list.length * 100);
    root.innerHTML = `<div class="page training-workspace training-quiz">${pageHeader({ title: 'Тренировка закончена', sub: own ? 'Работа над ошибками' : data.title, back: BACK, picture: wrong.length ? 'course' : 'trophy' })}
      <div class="training-split training-quiz-results"><section class="card center"><div class="muted">Верных ответов</div>${dial(0, list.length, `<span class="as-dial-score">${right}</span><small>из ${list.length}</small>`)}
        <p class="mt12">${wrong.length ? `Вопросы с ошибками сохранены: ${count(mistakes().length)} в списке.` : 'Все ответы верные.'}</p>
        <div class="row mt16 wrap" style="justify-content:center"><button class="btn" data-act="again">${icon('rotate-ccw', 16)} Ещё раз</button>${wrong.length ? `<button class="btn primary" data-act="mistakes">Повторить ошибки</button>` : `<a class="btn primary" href="${params.subject === 'all' || own ? '#/prep/tests/exam' : `#/prep/tests/${esc(params.subject)}`}">${params.subject === 'all' || own ? 'Пробный экзамен' : 'Пройти тест на оценку'}</a>`}</div></section>
      <section>${wrong.length ? `<h2 class="training-list-title">Разбор ошибок</h2>${reviewList(wrong)}` : `<div class="card">${empty('circle-check', 'Ошибок нет. Можно проходить тест.')}</div>`}</section></div></div>`;
    root.querySelector('.as-dial').classList.toggle('is-low', pct < PASS); requestAnimationFrame(() => setDial(root, right / list.length));
  };
  draw();
  keys(root, alive, { pick: n => { const o = list[idx]?.options[n]; if (o) pick(o.i); }, next });
  actions(root, {
    pick: b => pick(Number(b.dataset.i)), next,
    again: () => practice({ root, params, alive }),
    mistakes: () => { if (own) practice({ root, params, alive }); else location.hash = '#/prep/tests/practice/mistakes'; },
  });
}

// =====================================================================================
// Пробный экзамен
// =====================================================================================
/** Поровну из каждой темы, порядок случайный. */
function examSet(questions) {
  const topics = [...Map.groupBy(shuffle(questions), q => q.topic).values()], picked = [];
  for (let round = 0; picked.length < Math.min(EXAM_SIZE, questions.length); round++) for (const topic of topics) if (topic[round] && picked.length < EXAM_SIZE) picked.push(topic[round]);
  return shuffle(picked);
}

export async function exam({ root, alive }) {
  const { questions } = await get('/api/quiz/all?practice=1');
  if (!alive()) return;
  const list = examSet(questions), answers = new Map(); let idx = 0, over = false, timer = null, endsAt = 0;
  root.innerHTML = `<div class="page training-workspace">${pageHeader({ title: 'Пробный экзамен', sub: 'Как на настоящем тестировании, но без записи в профиль', back: BACK, picture: 'timer' })}
    <section class="as-card as-exam-start"><div><h2>${count(list.length)}, ${EXAM_MIN} минут</h2><ul class="as-dots"><li>Вопросы из всех тем поровну, в случайном порядке.</li><li>Верный ответ виден только в конце, вместе с разбором.</li><li>К любому вопросу можно вернуться, пока идёт время.</li><li>Экзамен сдан при ${PASS}% верных ответов.</li></ul><button class="btn primary lg" data-act="start">${icon('play', 18)} Начать экзамен</button></div></section></div>`;
  const left = () => Math.max(0, Math.ceil((endsAt - Date.now()) / 1000));
  const map = () => `<ol class="as-qmap" aria-label="Вопросы">${list.map((q, i) => `<li><button type="button" class="${i === idx ? 'is-now' : ''} ${answers.has(q.id) ? 'is-set' : ''}" data-act="go" data-i="${i}" ${i === idx ? 'aria-current="step"' : ''} aria-label="Вопрос ${i + 1}${answers.has(q.id) ? ', ответ выбран' : ''}">${i + 1}</button></li>`).join('')}</ol>`;
  const draw = (step = 0) => {
    const cur = list[idx];
    root.innerHTML = `<div class="page training-workspace training-quiz">${pageHeader({ title: 'Пробный экзамен', sub: `Вопрос ${idx + 1} из ${list.length}`, back: BACK, picture: 'timer' })}
      <section class="training-frame training-question ${step ? (step > 0 ? 'is-next' : 'is-prev') : ''}" aria-labelledby="practice-question">
        <div class="as-exam-bar"><span class="as-exam-clock" id="examClock" role="timer" aria-label="Осталось времени">${clock(left())}</span>${map()}</div>
        <p class="as-topic">${esc(cur.topic)}</p><h2 id="practice-question" tabindex="-1">${esc(cur.q)}</h2>
        ${optionList(cur, answers.get(cur.id) ?? null, false)}
        <div class="row training-question-nav">${idx ? `<button class="btn ghost grow" data-act="prev">${icon('arrow-left', 16)} Назад</button>` : ''}${idx < list.length - 1 ? `<button class="btn primary grow" data-act="next">Дальше ${icon('arrow-right', 16)}</button>` : ''}<button class="btn ${idx < list.length - 1 ? '' : 'primary'} grow" data-act="finish">${icon('flag', 16)} Завершить</button></div></section></div>`;
    if (step) root.querySelector('#practice-question').focus({ preventScroll: true });
  };
  const move = to => { if (over || !endsAt || to < 0 || to >= list.length || to === idx) return; const step = to - idx; idx = to; draw(step); };
  const pick = i => { if (over || !endsAt) return; answers.set(list[idx].id, i); const at = root.querySelector('.training-question').scrollTop; draw(); root.querySelector('.training-question').scrollTop = at; root.querySelector(`[data-act=pick][data-i="${i}"]`)?.focus({ preventScroll: true }); };
  const finish = (late = false) => {
    if (over) return;
    over = true; clearInterval(timer);
    const spent = EXAM_MIN * 60 - left(), marked = list.map(q => ({ q, chosen: answers.get(q.id) ?? null, ok: answers.get(q.id) === q.answer })), right = marked.filter(x => x.ok).length, pct = Math.round(right / list.length * 100);
    for (const { q, ok } of marked) noteAnswer(q.id, ok);
    const wrong = marked.filter(x => !x.ok), topics = [...Map.groupBy(marked, x => x.q.topic)];
    root.innerHTML = `<div class="page training-workspace training-quiz">${pageHeader({ title: pct >= PASS ? 'Экзамен сдан' : 'Экзамен не сдан', sub: `${late ? 'Время вышло' : `Время: ${clock(spent)}`}. Результат не записан в профиль`, back: BACK, picture: pct >= PASS ? 'trophy' : 'course' })}
      <div class="training-split training-quiz-results"><section class="card center"><div class="muted">Верных ответов</div>${dial(0, list.length, `<span class="as-dial-score">${right}</span><small>из ${list.length}</small>`)}
        <dl class="as-topics">${topics.map(([topic, rows]) => { const good = rows.filter(x => x.ok).length; return `<div><dt>${esc(topic)}</dt><dd>${good} из ${rows.length}</dd>${progress(good / rows.length * 100, good / rows.length >= PASS / 100 ? 'green' : 'gold')}</div>`; }).join('')}</dl>
        <div class="row mt16 wrap" style="justify-content:center"><button class="btn" data-act="again">${icon('rotate-ccw', 16)} Новый экзамен</button>${wrong.length ? '<a class="btn primary" href="#/prep/tests/practice/mistakes">Разобрать ошибки</a>' : ''}</div></section>
      <section>${wrong.length ? `<h2 class="training-list-title">Ошибки и пропуски: ${wrong.length}</h2>${reviewList(wrong)}` : `<div class="card">${empty('circle-check', 'Все ответы верные.')}</div>`}</section></div></div>`;
    window.scrollTo(0, 0);
    root.querySelector('.as-dial').classList.toggle('is-low', pct < PASS); requestAnimationFrame(() => setDial(root, right / list.length));
  };
  keys(root, alive, { pick: n => { const o = list[idx]?.options[n]; if (o) pick(o.i); }, next: () => move(idx + 1) });
  actions(root, {
    start: () => {
      endsAt = Date.now() + EXAM_MIN * 60000; draw();
      timer = setInterval(() => {
        if (!alive() || !root.isConnected) { clearInterval(timer); return; }
        const sec = left(), el = root.querySelector('#examClock');
        if (el) { el.textContent = clock(sec); el.classList.toggle('is-low', sec <= 60); }
        if (!sec) finish(true);
      }, 500);
    },
    pick: b => pick(Number(b.dataset.i)), prev: () => move(idx - 1), next: () => move(idx + 1), go: b => move(Number(b.dataset.i)),
    finish: async () => { const skipped = list.length - answers.size; if (skipped && !(await confirmDialog(`Без ответа: ${count(skipped)}. Они будут засчитаны как ошибки.`, { title: 'Завершить экзамен?', okLabel: 'Завершить' }))) return; finish(); },
    again: () => exam({ root, alive }),
  });
}

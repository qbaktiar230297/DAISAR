import { get, post, patch, del } from '../api.js';
import { state } from '../state.js';
import { ring, mdLite } from '../fx.js';
import { boards } from '../insignia.js';
import { icon, esc, pageHeader, progress, empty, actions, modal, field, readForm, bindClearOnInput, toast, debounce, gradeClass, art } from '../ui.js';

const LOOK = { sport: 'dumbbell', tests: 'test', shooting: 'target', interview: 'chat' };

function row(name, val, grade, none = false) {
  return `<div class="srow ${none ? 'none' : ''}"><span class="ellipsis">${esc(name)}</span><span class="val">${val}</span><span class="gr ${gradeClass(grade)}">${esc(grade || '—')}</span></div>`;
}

export async function render({ root, query, alive }) {
  const uid = query.user ? Number(query.user) : state.me.id;
  const isMe = uid === state.me.id;
  const r = await get(`/api/skills?user=${uid}`);
  if (!alive()) return;
  const back = isMe ? '#/profile' : `#/u/${uid}`;
  if (r.hidden) {
    root.innerHTML = `<div class="page workspace-secondary skills-page">${pageHeader({ title: 'Профессиональные навыки', sub: r.owner.full_name, back })}<div class="card locked">${icon('lock', 34)}<div>Пользователь скрыл свои показатели</div></div></div>`;
    return;
  }
  const s = r.skills;

  const card = (key, title, pct, inner, footer = '') => `<section class="card skill-card"><div class="as-fc-top"><div><h2>${title}</h2><p class="as-big"><strong>${pct ?? '—'}</strong>${pct == null ? '' : '%'}</p>${progress(pct ?? 0)}</div>${art(LOOK[key])}</div>
      <div class="srows">${inner}</div>${footer}</section>`;

  const sportRows = s.sport.items.map(i => {
    const val = i.value == null ? '<small>не сдавал(а)</small>' : i.input === 'reps' ? `${i.value} <small>/ ${i.target}</small>` : esc(i.display);
    return row(i.title, val, i.value == null ? 'Не сдан' : i.grade, i.value == null);
  }).join('');
  const testRows = s.tests.items.map(i => row(i.title, i.score == null ? '<small>не проходил(а)</small>' : `${i.score} <small>/ ${i.total}</small>`, i.score == null ? 'Не сдан' : i.grade, i.score == null)).join('');
  const sh = s.shooting.items[0];
  const shootRows = row(sh.title, sh.value == null ? '<small>не сдавал(а)</small>' : `${sh.value} <small>/ ${sh.target}</small>`, sh.value == null ? 'Не сдан' : sh.grade, sh.value == null)
    + `<div class="srow"><span>Оценка</span><span></span><span class="gr ${gradeClass(sh.grade)}">${sh.grade || '—'}</span></div>`;
  const intRows = `<div class="srow"><span>Оценка</span><span></span><span class="gr ${gradeClass(s.interview.grade)}">${s.interview.grade || 'Ожидает'}</span></div>${s.interview.note ? `<div class="srow" style="display:block"><span class="muted small">${esc(s.interview.note)}</span></div>` : ''}`;
  const foot = (href, label) => (isMe ? `<a class="btn sm block mt12" href="${href}">${label}</a>` : '');

  root.innerHTML = `<div class="page workspace-secondary skills-page">${pageHeader({ title: 'Профессиональные навыки', sub: isMe ? '' : r.owner.full_name, back, right: `<button class="iconbtn" data-act="info" aria-label="Как считается">${icon('info', 20)}</button>` })}
    <section class="as-card as-fill-sky as-score" aria-label="Уровень профессионализма">${ring({ pct: s.level * 10, size: 190, stroke: 18, value: s.level.toFixed(1).replace('.', ','), sub: 'из 10' })}
      <div class="as-score-bars"><h2>Уровень профессионализма</h2><dl>
        <div class="as-bar"><dt>Профессиональные навыки</dt><dd>${s.professional}%</dd><i><b style="width:${s.professional}%"></b></i></div>
        <div class="as-bar"><dt>Служебные показатели</dt><dd>${s.service.pct == null ? '—' : `${s.service.pct}%`}</dd><i><b style="width:${s.service.pct ?? 0}%"></b></i></div>
        <div class="as-bar"><dt>Дополнительные навыки</dt><dd>${s.extra.pct}%</dd><i><b style="width:${s.extra.pct}%"></b></i></div></dl></div>
      ${boards(isMe ? state.me.rank : r.owner.rank, { kind: 'parade' })}</section>
    <div class="desk-2"><div class="col gap14">
      ${card('sport', 'Спорт', s.sport.pct, sportRows, foot('#/prep/sport', `${icon('dumbbell', 16)} Сдать норматив`))}
      ${card('tests', 'Тесты', s.tests.pct, testRows, foot('#/prep/tests', `${icon('file-check', 16)} Пройти тест`))}
    </div><div class="col gap14">
      ${card('shooting', 'Стрельба', s.shooting.pct, shootRows, foot('#/prep/shooting', `${icon('crosshair', 16)} Ввести результат`))}
      ${card('interview', 'Собеседование', s.interview.pct, intRows)}
      <section class="card"><div class="row between"><h3>Служебные показатели</h3><b class="c-blue" style="font-size:20px">${s.service.pct ?? '—'}${s.service.pct == null ? '' : '%'}</b></div>${progress(s.service.pct ?? 0)}
        <p class="muted small mt8">Выполнено задач: ${s.service.tasks.done} из ${s.service.tasks.total}.${s.service.pct == null ? ' Показатель появится после первых служебных задач.' : ''}</p>${isMe ? `<a class="btn sm block mt12" href="#/activity/tasks">${icon('list-checks', 16)} Мои задачи</a>` : ''}</section>
      ${isMe && state.config.ai ? `<section class="card ai-card"><h3>План подготовки от ИИ</h3><p class="small muted mt8">План на 7 дней по вашим показателям</p><button class="btn mt12" data-act="ai-plan">Составить план</button></section>` : ''}
      <section class="card" id="extra"></section>
    </div></div></div>`;

  // ---- Дополнительные навыки ----
  const extra = root.querySelector('#extra');
  const drawExtra = () => {
    extra.innerHTML = `<div class="row between"><h3>Доп. навыки</h3><b class="c-gold" style="font-size:20px">${s.extra.pct}%</b></div>${progress(s.extra.pct, 'gold')}
      <div class="mt12">${s.extra.skills.length ? s.extra.skills.map(k => `<div class="mb12"><div class="row between small"><span>${esc(k.name)}</span>${isMe ? `<span class="row gap8"><b data-lv="${k.id}">${k.level}%</b><button class="btn sm icon danger skill-remove" data-act="del-skill" data-id="${k.id}" aria-label="Удалить навык «${esc(k.name)}»">${icon('trash-2', 16)}</button></span>` : `<b>${k.level}%</b>`}</div>
        ${isMe ? `<input type="range" min="0" max="100" step="5" value="${k.level}" data-range="${k.id}" class="skill-range" aria-label="${esc(k.name)}">` : progress(k.level)}</div>`).join('') : `<p class="muted small">Навыки не указаны</p>`}</div>
      <p class="muted small">Курсы: начато ${s.extra.courses_started} из ${s.extra.courses_total}.</p>
      ${isMe ? `<div class="row mt12"><button class="btn sm grow" data-act="add-skill">${icon('plus', 16)} Добавить навык</button><a class="btn sm grow" href="#/prep/courses">${icon('graduation-cap', 16)} Курсы</a></div>` : ''}`;
    const save = debounce(async (id, level) => { try { await patch(`/api/extra-skills/${id}`, { level }); const f = await get('/api/skills'); s.extra = f.skills.extra; s.level = f.skills.level; extra.querySelector('.progress > i').style.width = s.extra.pct + '%'; extra.querySelector('b.c-gold').textContent = s.extra.pct + '%'; } catch (e) { toast(e.message, 'err'); } }, 400);
    extra.querySelectorAll('[data-range]').forEach(inp => inp.addEventListener('input', () => { extra.querySelector(`[data-lv="${inp.dataset.range}"]`).textContent = inp.value + '%'; save(inp.dataset.range, Number(inp.value)); }));
  };
  drawExtra();

  actions(root, {
    'ai-plan': (b) => {
      const m = modal({ title: 'План подготовки', html: '<div class="ai-md" id="planbox"><span class="typing"><i></i><i></i><i></i></span> <span class="muted small">ИИ составляет план…</span></div>', buttons: [{ label: 'Закрыть', cls: 'primary' }] });
      post('/api/ai/plan', {}).then((r) => { m.body.querySelector('#planbox').innerHTML = mdLite(r.text); })
        .catch((e) => { m.body.querySelector('#planbox').innerHTML = `<span class="grade-bad">${esc(e.message)}</span>`; });
    },
    info: () => modal({ title: 'Как считаются показатели', html: `<div class="col"><p><b>Спорт</b> — среднее по 5 нормативам (подтягивание, отжимание, планка, бег 100 м и 1000 м). Нормативы, которые ещё не сданы, считаются как 0%, поэтому шкала растёт по мере прохождения.</p>
      <p><b>Тесты</b> — среднее по 4 тестам (последняя попытка).</p><p><b>Стрельба</b> — очки из 30 в последнем зачёте.</p><p><b>Собеседование</b> — оценка руководителя.</p>
      <p><b>Служебные показатели</b> — доля выполненных служебных задач.</p><p><b>Доп. навыки</b> — средний уровень указанных навыков и прогресс по курсам.</p>
      <p class="muted small">Оценки: от 90% — «Отлично», от 70% — «Хорошо», от 50% — «Удовлетворительно», ниже — «Не сдан».</p></div>`, buttons: [{ label: 'Понятно', cls: 'primary' }] }),
    'del-skill': async (b) => { await del(`/api/extra-skills/${b.dataset.id}`); render({ root, query, alive }); },
    'add-skill': () => modal({
      title: 'Новый навык',
      html: `<form class="form" novalidate>${field({ name: 'name', label: 'Навык', placeholder: 'Например: Английский язык', maxlength: 60 })}<div class="fgroup"><label>Уровень: <b id="lvv">50%</b></label><input type="range" name="level" min="0" max="100" step="5" value="50" style="width:100%;accent-color:var(--sky)"></div></form>`,
      buttons: [{ label: 'Отмена', cls: 'ghost' }, { label: 'Добавить', cls: 'primary', onClick: async ({ body }) => {
        const v = readForm(body);
        if (v.name.trim().length < 2) { toast('Укажите название навыка', 'err'); return false; }
        await post('/api/extra-skills', { name: v.name, level: Number(v.level) }); render({ root, query, alive });
      } }],
      onMount: ({ body }) => { const rg = body.querySelector('[name=level]'); rg.addEventListener('input', () => { body.querySelector('#lvv').textContent = rg.value + '%'; }); },
    }),
  });
}

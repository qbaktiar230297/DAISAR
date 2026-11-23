import { get, post, patch, del } from '../api.js';
import { state } from '../state.js';
import { ring, mdLite } from '../fx.js';
import {
  icon, esc, pageHeader, progress, empty, actions, modal, field, readForm, bindClearOnInput, toast, debounce, gradeClass, fmtDate, pctColor,
} from '../ui.js';

const COLORS = { sport: '#45e0a5', tests: '#5aa7ff', shooting: '#f6c765', interview: '#a98bff' };
const TXT = { sport: 'c-green', tests: 'c-blue', shooting: 'c-gold', interview: 'c-purple' };

function row(color, name, val, grade, none = false) {
  return `<div class="srow ${none ? 'none' : ''}"><span class="dot" style="background:${color}"></span><span class="ellipsis">${esc(name)}</span><span class="val">${val}</span><span class="gr ${gradeClass(grade)}">${esc(grade || '—')}</span></div>`;
}

export async function render({ root, query, alive }) {
  const uid = query.user ? Number(query.user) : state.me.id;
  const isMe = uid === state.me.id;
  const r = await get(`/api/skills?user=${uid}`);
  if (!alive()) return;
  const back = isMe ? '#/profile' : `#/u/${uid}`;
  if (r.hidden) {
    root.innerHTML = `<div class="page">${pageHeader({ title: 'Профессиональные навыки', sub: r.owner.full_name, back })}<div class="card locked">${icon('lock', 34)}<div>Пользователь скрыл свои показатели</div></div></div>`;
    return;
  }
  const s = r.skills;

  const card = (key, title, ic, pct, inner, footer = '') => `<section class="card skill-card"><div class="head"><span class="sic ${TXT[key]}">${icon(ic, 28)}</span>
      <div class="grow"><div class="nm"><span>${title}</span><span class="pct ${TXT[key]}">${pct == null ? '—' : pct}${pct == null ? '' : '<small>%</small>'}</span></div>${progress(pct ?? 0, { sport: 'green', tests: '', shooting: 'gold', interview: 'purple' }[key])}</div></div>
      <div class="srows">${inner}</div>${footer}</section>`;

  const sportRows = s.sport.items.map(i => {
    const val = i.value == null ? '<small>не сдавал(а)</small>' : i.input === 'reps' ? `${i.value} <small>/ ${i.target}</small>` : esc(i.display);
    return row(COLORS.sport, i.title, val, i.value == null ? 'Не сдан' : i.grade, i.value == null);
  }).join('');
  const testRows = s.tests.items.map(i => row(COLORS.tests, i.title, i.score == null ? '<small>не проходил(а)</small>' : `${i.score} <small>/ ${i.total}</small>`, i.score == null ? 'Не сдан' : i.grade, i.score == null)).join('');
  const sh = s.shooting.items[0];
  const shootRows = row(COLORS.shooting, sh.title, sh.value == null ? '<small>не сдавал(а)</small>' : `${sh.value} <small>/ ${sh.target}</small>`, sh.value == null ? 'Не сдан' : sh.grade, sh.value == null)
    + `<div class="srow"><span></span><span>Оценка</span><span></span><span class="gr ${gradeClass(sh.grade)}">${sh.grade || '—'}</span></div>`;
  const intRows = `<div class="srow"><span class="dot" style="background:${COLORS.interview}"></span><span>Оценка</span><span></span><span class="gr ${gradeClass(s.interview.grade)}">${s.interview.grade || 'Ожидает'}</span></div>${s.interview.note ? `<div class="srow" style="display:block"><span class="muted small">${esc(s.interview.note)}</span></div>` : ''}`;
  const foot = (href, label) => (isMe ? `<a class="btn sm block mt12" href="${href}">${label}</a>` : '');

  root.innerHTML = `<div class="page">${pageHeader({ title: 'Профессиональные навыки', sub: isMe ? '' : r.owner.full_name, back, right: `<button class="iconbtn" data-act="info" aria-label="Как считается">${icon('info', 20)}</button>` })}
    <div class="card score-card mb12">${ring({ pct: s.level * 10, size: 128, value: s.level.toFixed(1), sub: 'из 10' })}
      <div class="mini"><div class="muted small" style="font-weight:600">Уровень профессионализма</div>
        <div class="r"><span>Проф. навыки</span><span class="progress green"><i style="width:${s.professional}%"></i></span><b>${s.professional}%</b></div>
        <div class="r"><span>Служебные</span><span class="progress"><i style="width:${s.service.pct ?? 0}%"></i></span><b>${s.service.pct ?? '—'}${s.service.pct == null ? '' : '%'}</b></div>
        <div class="r"><span>Доп. навыки</span><span class="progress gold"><i style="width:${s.extra.pct}%"></i></span><b>${s.extra.pct}%</b></div></div></div>
    <div class="desk-2"><div class="col gap14">
      ${card('sport', 'Результаты по спорту', 'footprints', s.sport.pct, sportRows, foot('#/prep/sport', `${icon('dumbbell', 16)} Сдать норматив`))}
      ${card('tests', 'Результаты по тестам', 'brain', s.tests.pct, testRows, foot('#/prep/tests', `${icon('file-check', 16)} Пройти тест`))}
    </div><div class="col gap14">
      ${card('shooting', 'Результаты по стрельбе', 'crosshair', s.shooting.pct, shootRows, foot('#/prep/shooting', `${icon('crosshair', 16)} Ввести результат`))}
      ${card('interview', 'Результаты собеседования', 'user-round', s.interview.pct, intRows)}
      <section class="card"><div class="row between"><h3>Служебные показатели</h3><b class="c-blue" style="font-size:20px">${s.service.pct ?? '—'}${s.service.pct == null ? '' : '%'}</b></div>${progress(s.service.pct ?? 0)}
        <p class="muted small mt8">Выполнено задач: ${s.service.tasks.done} из ${s.service.tasks.total}.${s.service.pct == null ? ' Показатель появится после первых служебных задач.' : ''}</p>${isMe ? `<a class="btn sm block mt12" href="#/activity/tasks">${icon('list-checks', 16)} Мои задачи</a>` : ''}</section>
      ${isMe && state.config.ai ? `<section class="card ai-card"><div class="row"><span class="news-ic">${icon('sparkles', 22)}</span><div class="grow"><b>План подготовки от ИИ</b><div class="small muted">Персональный план на 7 дней по вашим показателям</div></div></div><button class="btn primary block mt12" data-act="ai-plan">${icon('sparkles', 16)} Составить план</button></section>` : ''}
      <section class="card" id="extra"></section>
    </div></div></div>`;

  // ---- Дополнительные навыки ----
  const extra = root.querySelector('#extra');
  const drawExtra = () => {
    extra.innerHTML = `<div class="row between"><h3>Доп. навыки</h3><b class="c-gold" style="font-size:20px">${s.extra.pct}%</b></div>${progress(s.extra.pct, 'gold')}
      <div class="mt12">${s.extra.skills.length ? s.extra.skills.map(k => `<div class="mb12"><div class="row between small"><span>${esc(k.name)}</span>${isMe ? `<span class="row gap6"><b data-lv="${k.id}">${k.level}%</b><button class="btn sm icon danger" data-act="del-skill" data-id="${k.id}" aria-label="Удалить" style="min-height:28px;width:28px">${icon('x', 14)}</button></span>` : `<b>${k.level}%</b>`}</div>
        ${isMe ? `<input type="range" min="0" max="100" step="5" value="${k.level}" data-range="${k.id}" style="width:100%;accent-color:#f6c765" aria-label="${esc(k.name)}">` : progress(k.level, 'gold')}</div>`).join('') : `<p class="muted small">Навыки не указаны.</p>`}</div>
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
      html: `<form class="form" novalidate>${field({ name: 'name', label: 'Навык', placeholder: 'Например: Английский язык', maxlength: 60 })}<div class="fgroup"><label>Уровень: <b id="lvv">50%</b></label><input type="range" name="level" min="0" max="100" step="5" value="50" style="width:100%;accent-color:#f6c765"></div></form>`,
      buttons: [{ label: 'Отмена', cls: 'ghost' }, { label: 'Добавить', cls: 'primary', onClick: async ({ body }) => {
        const v = readForm(body);
        if (v.name.trim().length < 2) { toast('Укажите название навыка', 'err'); return false; }
        await post('/api/extra-skills', { name: v.name, level: Number(v.level) }); render({ root, query, alive });
      } }],
      onMount: ({ body }) => { const rg = body.querySelector('[name=level]'); rg.addEventListener('input', () => { body.querySelector('#lvv').textContent = rg.value + '%'; }); },
    }),
  });
}

import { get, post, put, del, patch } from '../api.js';
import { state, go } from '../state.js';
import {
  icon, esc, avatar, pageHeader, progress, empty, actions, modal, field, readForm, clearErrors, showFieldError, bindClearOnInput, toast, confirmDialog, fmtDate, timeAgo,
  today, pctColor, debounce, skeleton,
} from '../ui.js';
import { roleHeader } from './home.js';

const TABS = [['summary', 'Сводка'], ['readiness', 'Готовность'], ['staff', 'Сотрудники'], ['tasks', 'Задачи'], ['reports', 'Отчёты']];
const MONTHS = ['янв', 'фев', 'мар', 'апр', 'май', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
const PERIOD_RU = { month: 'За месяц', quarter: 'За квартал', year: 'За год' };
const number = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 1 });
const decimal = new Intl.NumberFormat('ru-RU', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
let period = 'month';

export async function render(ctx) {
  const { root, params, alive } = ctx;
  const tab = TABS.some(t => t[0] === params.tab) ? params.tab : 'summary';
  if (!state.me.department) {
    root.innerHTML = `<div class="page">${roleHeader('Руководитель', 'Аналитика подразделения', 'star')}<div class="card empty">${icon('building-2', 40)}<div>Укажите подразделение в профиле, чтобы увидеть аналитику и сотрудников.</div><a class="btn primary" href="#/profile/edit">Заполнить профиль</a></div></div>`;
    return;
  }
  if (!state.me.verified) {
    root.innerHTML = `<div class="page">${roleHeader('Руководитель', 'Аналитика подразделения', 'star')}<div class="card empty">${icon('shield-check', 40)}<div>Статус руководителя ожидает подтверждения кадровой службой. Аналитика и список сотрудников откроются после подтверждения.</div><a class="btn" href="#/profile">Перейти в профиль</a></div></div>`;
    return;
  }
  const d = await get(`/api/dept?period=${period}`);
  if (!alive()) return;
  const me = state.me;
  root.innerHTML = `<div class="page work-page">${pageHeader({ title: 'Подразделение', sub: d.department })}
    <div class="work-layout team-layout">
      <div class="work-side">
        <div class="lead-card work-frame">${avatar(me)}<div><div class="small">${esc(me.full_name)}</div><div class="tiny muted">${esc(me.rank || 'Руководитель')}</div></div></div>
        <nav class="work-nav" aria-label="Подразделение">${TABS.map(([k, l], i) => `<a href="#/team/${k}" ${k === tab ? 'aria-current="page"' : ''}>${icon(['chart-column', 'shield-check', 'users', 'list-checks', 'file-text'][i], 18)}<span>${l}</span>${k === 'tasks' && d.requests.length ? `<span class="badge-dot">${d.requests.length}</span>` : ''}</a>`).join('')}</nav>
      </div>
      <div id="tab" class="work-pane"></div>
    </div></div>`;
  const el = root.querySelector('#tab');
  const reload = () => render(ctx);
  if (tab === 'summary') summary(el, d, reload);
  else if (tab === 'readiness') await readiness(el, alive);
  else if (tab === 'staff') staff(el, d, reload);
  else if (tab === 'tasks') await tasks(el, d, reload, alive);
  else reports(el, d);
}

// ---------------------------------------------------------------------------------------------
function deltaHTML(delta, goodDown = false) {
  if (!delta) return '<span class="delta flat">Без изменений</span>';
  const up = delta > 0, good = goodDown ? !up : up;
  return `<span class="delta ${good ? 'up' : 'down'}">Изменение ${up ? '+' : '−'}${number.format(Math.abs(delta))}%</span>`;
}

function chartSVG(series) {
  const a = series.solve_rate, b = series.prevention;
  if (!a.length && !b.length) return empty('trending-up', 'Нет данных за период');
  const months = [...new Set([...a, ...b].map(p => p.ym))].sort();
  const W = 560, H = 230, L = 38, R = 44, T = 14, B = 30, w = W - L - R, h = H - T - B;
  const x = (ym) => L + (months.length === 1 ? w / 2 : (w * months.indexOf(ym)) / (months.length - 1));
  const maxB = Math.ceil(Math.max(...b.map(p => p.value), 1) * 1.15 / 2) * 2;
  const ya = (v) => T + h - (v / 100) * h, yb = (v) => T + h - (v / maxB) * h;
  const path = (arr, fy) => arr.map((p, i) => `${i ? 'L' : 'M'}${x(p.ym).toFixed(1)},${fy(p.value).toFixed(1)}`).join(' ');
  const monthName = (ym) => `${MONTHS[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;
  const grid = [0, 25, 50, 75, 100].map(v => `<line x1="${L}" x2="${W - R}" y1="${ya(v)}" y2="${ya(v)}" stroke="var(--line)"/>${a.length ? `<text x="${L - 8}" y="${ya(v) + 4}" text-anchor="end">${v}%</text>` : ''}`).join('');
  const rt = b.length ? [0, maxB / 2, maxB].map(v => `<text x="${W - R + 8}" y="${yb(v) + 4}">${number.format(v)}</text>`).join('') : '';
  const labels = months.map(ym => `<text x="${x(ym)}" y="${H - 8}" text-anchor="middle">${MONTHS[Number(ym.slice(5, 7)) - 1]}</text>`).join('');
  const dots = (arr, fy, color) => arr.map(p => `<circle cx="${x(p.ym)}" cy="${fy(p.value)}" r="3" fill="${color}"><title>${monthName(p.ym)}: ${number.format(p.value)}</title></circle>`).join('');
  const values = (ym, series) => series.find(p => p.ym === ym)?.value;
  const rows = months.map(ym => {
    const solve = values(ym, a), prev = values(ym, b);
    return `<tr><th scope="row">${monthName(ym)}</th><td>${solve == null ? '—' : `${number.format(solve)}%`}</td><td>${prev == null ? '—' : number.format(prev)}</td></tr>`;
  }).join('');
  return `<figure class="team-chart"><svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Динамика раскрываемости и профилактики. Точные значения приведены в таблице ниже">${grid}${rt}
    ${b.length ? `<path d="${path(b, yb)}" fill="none" stroke="var(--muted)" stroke-width="2" stroke-dasharray="5 4"/>${dots(b, yb, 'var(--muted)')}` : ''}
    ${a.length ? `<path d="${path(a, ya)}" fill="none" stroke="var(--blue)" stroke-width="2.5" stroke-linejoin="round"/>${dots(a, ya, 'var(--blue)')}` : ''}${labels}</svg>
    <figcaption class="legend mt8">${a.length ? '<span><i></i>Раскрываемость, %</span>' : ''}${b.length ? '<span><i class="secondary"></i>Профилактика, шт.</span>' : ''}</figcaption>
    <details class="chart-values mt12"><summary>Значения по месяцам</summary><div class="scroll-x"><table class="tbl"><thead><tr><th scope="col">Месяц</th><th scope="col">Раскрываемость</th><th scope="col">Профилактика, шт.</th></tr></thead><tbody>${rows}</tbody></table></div></details></figure>`;
}

function summary(el, d, reload) {
  const m = d.metrics, pct = m.staff_plan.value ? Math.round(m.staff_actual.value / m.staff_plan.value * 100) : 0;
  const stat = (label, v, unit, delta, down) => `<div class="card stat g"><div class="k">${label}</div><div class="v">${v}<small>${unit}</small></div>${deltaHTML(delta, down)}</div>`;
  const top = [...d.members].sort((a, b) => b.pct.professional - a.pct.professional).slice(0, 5);
  el.innerHTML = `<div class="work-panel-head work-summary-head"><h2>Ключевые показатели</h2><div class="row wrap">
      <div class="inp sel"><select id="per" aria-label="Период">${Object.entries(PERIOD_RU).map(([k, l]) => `<option value="${k}" ${k === period ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
      <button class="btn" data-act="edit">${icon('pencil', 15)} Обновить</button>
    </div></div>
    <div class="work-summary-metrics">
      <div class="card stat"><div class="k">Штатная численность</div><div class="v">${m.staff_plan.value}</div></div>
      <div class="card stat"><div class="k">Фактическая численность</div><div class="v">${m.staff_actual.value} <small class="c-green">(${pct}%)</small></div></div>
      ${stat('Раскрываемость', m.solve_rate.value, '%', m.solve_rate.delta)}${stat('Профилактика', m.prevention.value, '', m.prevention.delta)}
      ${stat('Рассмотрение обращений', m.appeals.value, '%', m.appeals.delta)}${stat('Дисциплина', m.discipline.value, '', m.discipline.delta, true)}
    </div>
    <div class="work-columns work-columns-main mt16"><div><div class="sect-title" style="margin-top:0"><span>Динамика показателей по месяцам</span></div><div class="card">${chartSVG(d.series)}</div></div>
      <div><div class="sect-title" style="margin-top:0"><span>Лучшие по подготовке</span><a href="#/team/staff">Все</a></div><div class="card tight">${top.length ? top.map((s, i) => `<a class="li" href="#/u/${s.user.id}" style="color:inherit"><b class="muted" style="width:18px">${i + 1}</b>${avatar(s.user)}<span class="grow"><span style="display:block;font-weight:600">${esc(s.user.full_name)}</span><span class="tiny muted">${esc(s.user.rank)}</span></span><b class="${s.pct.professional >= 70 ? 'c-green' : 'c-gold'}">${s.pct.professional}%</b></a>`).join('') : empty('users', 'Сотрудников пока нет')}</div></div></div>`;
  el.querySelector('#per').addEventListener('change', (e) => { period = e.target.value; reload(); });
  actions(el, {
    edit: () => {
      const rows = [['staff_plan', 'Штатная численность', ''], ['solve_rate', 'Раскрываемость, %', 'delta'], ['prevention', 'Профилактика, шт.', 'delta'], ['appeals', 'Рассмотрение обращений, %', 'delta'], ['discipline', 'Дисциплина (нарушений)', 'delta']];
      modal({
        title: `Показатели — ${PERIOD_RU[period].toLowerCase()}`,
        html: `<form class="form" novalidate>${rows.map(([k, l, dl]) => `<div class="grid2" style="grid-template-columns:${dl ? '1fr 110px' : '1fr'}">${field({ name: k, label: l, type: 'number', value: m[k].value, inputmode: 'numeric', min: 0 })}${dl ? field({ name: `${k}__d`, label: 'Динамика, %', type: 'number', value: m[k].delta, inputmode: 'numeric' }) : ''}</div>`).join('')}</form>`,
        buttons: [{ label: 'Отмена', cls: 'ghost' }, { label: 'Сохранить', cls: 'primary', onClick: async ({ body }) => {
          clearErrors(body); const v = readForm(body); const values = {};
          for (const [k] of rows) values[k] = { value: Number(v[k]), delta: Number(v[`${k}__d`] || 0) };
          try { await put('/api/dept/metrics', { period, values }); } catch (e) { if (e.field && showFieldError(body, e.field, e.message)) return false; throw e; }
          toast('Показатели обновлены', 'ok'); reload();
        } }],
        onMount: ({ body }) => bindClearOnInput(body),
      });
    },
  });
}

// ---------------------------------------------------------------------------------------------
function staff(el, d, reload) {
  let q = '', dept = '';
  const depts = [...new Set(d.members.map(s => s.user.department).filter(Boolean))];
  const draw = () => {
    const list = d.members.filter(s => (!dept || s.user.department === dept) && (!q || s.user.full_name.toLowerCase().includes(q) || (s.user.position || '').toLowerCase().includes(q) || (s.user.department || '').toLowerCase().includes(q)));
    el.querySelector('#sl').innerHTML = list.length ? `<div role="list" aria-label="Сотрудники">${list.map(s => `<div class="work-register-row staff-entry" role="listitem">
      <a class="staff-identity registry-identity" href="#/u/${s.user.id}">${avatar(s.user)}<span><strong>${esc(s.user.full_name)}</strong>${s.user.role === 'leader' ? '<span class="staff-role">Руководитель</span>' : ''}<span>${[s.user.rank, s.user.position].filter(Boolean).map(esc).join(' · ')}</span>${s.user.department ? `<span>${esc(s.user.department)}</span>` : ''}</span></a>
      <dl class="registry-values staff-values" aria-label="Показатели сотрудника">
        <div><dt>Уровень</dt><dd>${decimal.format(s.level)}</dd></div><div><dt>Спорт</dt><dd>${s.pct.sport}%</dd></div><div><dt>Тесты</dt><dd>${s.pct.tests}%</dd></div><div><dt>Стрельба</dt><dd>${s.pct.shooting}%</dd></div><div><dt>Собеседование</dt><dd>${s.pct.interview == null ? '—' : s.pct.interview + '%'}</dd></div><div><dt>Открытые задачи</dt><dd>${s.tasks.open}</dd></div>
      </dl>
      <div class="registry-actions"><button class="btn sm ghost" data-act="eval" data-id="${s.user.id}">Оценить собеседование</button><button class="btn sm ghost" data-act="assign" data-id="${s.user.id}">Назначить задачу</button><a class="btn sm icon ghost" href="#/messages/${s.user.id}" aria-label="Написать сотруднику ${esc(s.user.full_name)}">${icon('message-square', 16)}</a></div>
    </div>`).join('')}</div>` : empty('users', d.members.length ? 'Никого не найдено' : 'В подразделении пока нет зарегистрированных сотрудников. Они появятся после регистрации с таким же названием подразделения.');
  };
  el.innerHTML = `<div class="fgroup mb12"><label for="q">Поиск сотрудников</label><div class="inp">${icon('search', 16)}<input type="search" id="q" placeholder="ФИО или должность" autocomplete="off"></div></div><div class="muted small mb12">Сотрудников в подчинении: ${d.members.length}${d.children?.length ? ` · нижестоящих подразделений: ${d.children.length}` : ''}</div>${depts.length > 1 ? `<div class="seg mb12" id="df" role="group" aria-label="Фильтр по подразделению"><button class="on" data-act="dept" data-d="" aria-pressed="true">Все</button>${depts.map(n => `<button data-act="dept" data-d="${esc(n)}" aria-pressed="false">${esc(n)}</button>`).join('')}</div>` : ''}<div id="sl" class="work-frame work-register"></div>`;
  el.querySelector('#q').addEventListener('input', debounce((e) => { q = e.target.value.trim().toLowerCase(); draw(); }, 200));
  draw();
  actions(el, {
    dept: (b) => { dept = b.dataset.d; el.querySelectorAll('#df button').forEach(x => { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', x === b); }); draw(); },
    eval: (b) => {
      const s = d.members.find(x => x.user.id === Number(b.dataset.id));
      modal({
        title: `Собеседование: ${s.user.full_name}`,
        html: `<form class="form" novalidate><div class="fgroup"><label for="interview-score">Оценка: <b id="sv">${s.pct.interview ?? 70}%</b></label><input type="range" id="interview-score" name="score" min="0" max="100" step="1" value="${s.pct.interview ?? 70}" style="width:100%;accent-color:var(--blue)"></div>${field({ name: 'note', label: 'Комментарий', area: true, rows: 3, maxlength: 500 })}</form>`,
        buttons: [{ label: 'Отмена', cls: 'ghost' }, { label: 'Сохранить', cls: 'primary', onClick: async ({ body }) => { const v = readForm(body); await post('/api/dept/evaluate', { user_id: s.user.id, score: Number(v.score), note: v.note }); toast('Оценка сохранена, сотрудник уведомлён', 'ok'); reload(); } }],
        onMount: ({ body }) => { const r = body.querySelector('[name=score]'); r.addEventListener('input', () => { body.querySelector('#sv').textContent = r.value + '%'; }); },
      });
    },
    assign: (b) => assignTask(d, Number(b.dataset.id), reload),
  });
}

function assignTask(d, ownerId, onDone) {
  modal({
    title: 'Назначить задачу',
    html: `<form class="form" novalidate>${field({ name: 'owner_id', label: 'Сотрудник', options: [{ value: 'all', label: 'Всем сотрудникам подразделения' }, ...d.members.map(m => ({ value: m.user.id, label: m.user.full_name }))], value: ownerId || '' })}
      ${field({ name: 'title', label: 'Задача', maxlength: 160 })}${field({ name: 'description', label: 'Описание', area: true, rows: 3, maxlength: 1000 })}
      <div class="grid2">${field({ name: 'due', label: 'Срок', type: 'date', value: '' })}${field({ name: 'priority', label: 'Приоритет', options: [{ value: 'low', label: 'Низкий' }, { value: 'normal', label: 'Обычный' }, { value: 'high', label: 'Высокий' }], value: 'normal' })}</div></form>`,
    buttons: [{ label: 'Отмена', cls: 'ghost' }, { label: 'Назначить', cls: 'primary', onClick: async ({ body }) => {
      clearErrors(body); const v = readForm(body);
      if (!v.owner_id) { showFieldError(body, 'owner_id', 'Выберите сотрудника'); return false; }
      if (v.title.trim().length < 2) { showFieldError(body, 'title', 'Укажите задачу'); return false; }
      try { await post('/api/tasks', { ...v, owner_id: v.owner_id === 'all' ? 'all' : Number(v.owner_id) }); } catch (e) { if (e.field && showFieldError(body, e.field, e.message)) return false; throw e; }
      toast('Задача назначена', 'ok'); onDone();
    } }],
    onMount: ({ body }) => bindClearOnInput(body),
  });
}

// ---------------------------------------------------------------------------------------------
async function tasks(el, d, reload, alive) {
  const { assigned } = await get('/api/tasks');
  if (!alive()) return;
  const ST = { new: ['Новая', ''], progress: ['В работе', 'gold'], done: ['Выполнена', 'green'] };
  el.innerHTML = `<div class="row between mb12"><h3>Заявки на рассмотрении</h3></div>
    <div class="card tight mb12">${d.requests.length ? d.requests.map(r => `<div class="li" style="align-items:flex-start">${avatar(r.user)}<div class="grow"><div style="font-weight:600">${esc(r.title)}</div><div class="small muted">${esc(r.user.full_name)} · ${timeAgo(r.created_at)}</div><div class="small mt8" style="white-space:pre-wrap">${esc(r.text)}</div>
      <div class="row mt12"><button class="btn sm primary" data-act="decide" data-id="${r.id}" data-s="approved">${icon('check', 16)} Одобрить</button><button class="btn sm danger" data-act="decide" data-id="${r.id}" data-s="rejected">${icon('x', 16)} Отклонить</button></div></div></div>`).join('') : empty('circle-check', 'Новых заявок нет')}</div>
    <div class="row between mb12"><h3>Назначенные задачи</h3><button class="btn primary sm" data-act="assign">${icon('plus', 16)} Назначить</button></div>
    <div class="card tight">${assigned.length ? assigned.map(t => `<div class="li">${avatar(t.owner)}<button class="grow" data-act="edit" data-id="${t.id}" style="background:none;border:0;color:inherit;text-align:left;padding:0"><div style="font-weight:600">${esc(t.title)}</div><div class="small muted">${esc(t.owner?.full_name || '')}${t.due ? ' · до ' + fmtDate(t.due, false) : ''}</div></button>
      <span class="chip ${ST[t.status][1]}">${ST[t.status][0]}</span>${t.overdue ? '<span class="chip red">просрочена</span>' : ''}<button class="btn sm icon ghost" data-act="rm" data-id="${t.id}" aria-label="Удалить">${icon('trash-2', 16)}</button></div>`).join('') : empty('list-checks', 'Вы ещё не назначали задачи')}</div>`;
  actions(el, {
    assign: () => assignTask(d, null, reload),
    edit: (b) => {
      const t = assigned.find(x => x.id === Number(b.dataset.id));
      modal({
        title: 'Задача сотрудника',
        html: `<form class="form" novalidate><div class="small muted">Исполнитель: <b style="color:var(--text)">${esc(t.owner?.full_name || '')}</b> · статус: ${ST[t.status][0]}</div>${field({ name: 'title', label: 'Задача', value: t.title, maxlength: 160 })}${field({ name: 'description', label: 'Описание', area: true, rows: 3, value: t.description, maxlength: 1000 })}
          <div class="grid2">${field({ name: 'due', label: 'Срок', type: 'date', value: t.due })}${field({ name: 'priority', label: 'Приоритет', options: [{ value: 'low', label: 'Низкий' }, { value: 'normal', label: 'Обычный' }, { value: 'high', label: 'Высокий' }], value: t.priority })}</div></form>`,
        buttons: [{ label: 'Отмена', cls: 'ghost' }, { label: 'Сохранить', cls: 'primary', onClick: async ({ body }) => {
          clearErrors(body); const v = readForm(body);
          if (v.title.trim().length < 2) { showFieldError(body, 'title', 'Укажите задачу'); return false; }
          try { await patch(`/api/tasks/${t.id}`, v); } catch (e) { if (e.field && showFieldError(body, e.field, e.message)) return false; throw e; }
          toast('Задача обновлена', 'ok'); reload();
        } }],
        onMount: ({ body }) => bindClearOnInput(body),
      });
    },
    rm: async (b) => { if (await confirmDialog('Удалить задачу?', { okLabel: 'Удалить', danger: true })) { await del(`/api/tasks/${b.dataset.id}`); reload(); } },
    decide: (b) => {
      const approve = b.dataset.s === 'approved';
      modal({
        title: approve ? 'Одобрить заявку' : 'Отклонить заявку',
        html: `<form class="form" novalidate>${field({ name: 'comment', label: 'Комментарий сотруднику (необязательно)', area: true, rows: 3, maxlength: 300 })}</form>`,
        buttons: [{ label: 'Отмена', cls: 'ghost' }, { label: approve ? 'Одобрить' : 'Отклонить', cls: approve ? 'primary' : 'danger', onClick: async ({ body }) => { await post(`/api/dept/requests/${b.dataset.id}/decide`, { status: b.dataset.s, comment: readForm(body).comment }); toast('Решение отправлено', 'ok'); reload(); } }],
      });
    },
  });
}

// ---------------------------------------------------------------------------------------------
function reports(el, d) {
  const rows = d.members;
  const avg = (k) => (rows.length ? Math.round(rows.reduce((a, s) => a + (s.pct[k] ?? 0), 0) / rows.length) : 0);
  el.innerHTML = `<div class="row between mb12 wrap"><h3>Сводный отчёт по подготовке</h3><button class="btn primary sm" data-act="csv" ${rows.length ? '' : 'disabled'}>${icon('download', 16)} Скачать CSV</button></div>
    <div class="grid2 mb12" style="grid-template-columns:repeat(2,1fr)"><div class="card stat"><div class="k">Средний показатель</div><div class="v">${avg('professional')}<small>%</small></div></div><div class="card stat"><div class="k">Сотрудников в отчёте</div><div class="v">${rows.length}</div></div></div>
    <div class="card scroll-x readiness-table" role="region" aria-label="Показатели подготовки сотрудников" tabindex="0"><table class="tbl"><thead><tr><th scope="col">Сотрудник</th><th scope="col">Звание</th><th scope="col">Спорт</th><th scope="col">Тесты</th><th scope="col">Стрельба</th><th scope="col">Собеседование</th><th scope="col">Служебные</th><th scope="col">Уровень</th></tr></thead><tbody>
      ${rows.length ? rows.map(s => `<tr class="clickable" data-act="open" data-id="${s.user.id}"><th scope="row"><a href="#/u/${s.user.id}">${esc(s.user.full_name)}</a>${s.user.role === 'leader' ? '<div class="tiny muted">Руководитель</div>' : ''}<div class="tiny muted">${esc(s.user.department || '')}</div></th><td class="muted">${esc(s.user.rank)}</td>${['sport', 'tests', 'shooting', 'interview', 'service'].map(k => `<td class="${s.pct[k] == null ? 'dim' : ''}">${s.pct[k] ?? '—'}${s.pct[k] == null ? '' : '%'}</td>`).join('')}<td>${decimal.format(s.level)}</td></tr>`).join('') : `<tr><td colspan="8">${empty('users', 'Нет данных')}</td></tr>`}</tbody></table></div>`;
  actions(el, {
    open: (r, event) => { if (!event.target.closest('a')) go(`#/u/${r.dataset.id}`); },
    csv: () => {
      const head = ['ФИО', 'Звание', 'Должность', 'Спорт %', 'Тесты %', 'Стрельба %', 'Собеседование %', 'Служебные %', 'Проф. навыки %', 'Уровень (из 10)'];
      const lines = [head, ...rows.map(s => [s.user.full_name, s.user.rank, s.user.position, s.pct.sport, s.pct.tests, s.pct.shooting, s.pct.interview ?? '', s.pct.service ?? '', s.pct.professional, s.level.toFixed(1)])]
        .map(r => r.map(c => `"${String(c ?? '').replace(/"/g, '""')}"`).join(';')).join('\r\n');
      const blob = new Blob(['﻿' + lines], { type: 'text/csv;charset=utf-8' });
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `report-${today()}.csv`; a.click(); URL.revokeObjectURL(a.href);
      toast('Отчёт сохранён', 'ok');
    },
  });
}

// ---- Готовность подразделения ---------------------------------------------------------------------------------
const CELL = { valid: 'ok', soon: 'warn', expired: 'bad', none: 'none' };
async function readiness(el, alive) {
  const r = await get('/api/dept/readiness');
  if (!alive()) return;
  const t = r.totals;
  if (!t.people) { el.innerHTML = `<div class="card">${empty('users', 'В вашем подчинении пока нет подтверждённых сотрудников')}</div>`; return; }
  const attn = r.people.filter(p => p.reasons.length).slice(0, 10);
  const cell = (n) => `<td class="rd-cell ${CELL[n.state]}" title="${esc(n.title)}: ${n.state === 'none' ? 'нет результата' : esc(n.display) + ' · ' + esc(n.grade || '')}">${n.state === 'none' ? '—' : n.pct + '%'}</td>`;
  el.innerHTML = `<div class="work-panel-head"><h2>Готовность сотрудников</h2></div>
    <div class="work-summary-metrics readiness-metrics mb12">
      <div class="card stat"><div class="muted small">Готовы</div><div class="v">${t.ready}<small> из ${t.people}</small></div>${progress(t.ready_pct, pctColor(t.ready_pct))}</div>
      <div class="card stat"><div class="muted small">Нормативы действуют</div><div class="v">${t.norms_valid_pct}%</div><div class="tiny muted">устарело: ${t.norms_expired} · нет: ${t.norms_missing} · скоро: ${t.norms_soon}</div></div>
      <div class="card stat"><div class="muted small">Документы</div><div class="v ${t.docs_expired ? 'c-red' : ''}">${t.docs_expired}<small> просрочено</small></div><div class="tiny muted">истекают за 30 дней: ${t.docs_soon}</div></div>
      <div class="card stat"><div class="muted small">Средний балл «Спорт»</div><div class="v">${t.sport_avg}%</div></div></div>
    <p class="work-readiness-note muted small mb12"><strong>Критерии готовности.</strong> Нормативы сданы не ниже «удовлетворительно» и действуют ${r.valid_days} дн. Просроченных документов нет. Ожидающие зачёта результаты в расчёт не входят.</p>
    ${r.departments.length > 1 ? `<div class="sect-title"><span>По подразделениям</span></div><div class="card"><div class="col gap14">${r.departments.map(d => `<div><div class="row between small mb8"><span>${esc(d.department)} <span class="muted">(${d.ready} из ${d.total})</span></span><b>${d.ready_pct}%</b></div>${progress(d.ready_pct, pctColor(d.ready_pct))}</div>`).join('')}</div></div>` : ''}
    <div class="sect-title"><span>Требуют внимания</span><span class="muted tiny">${attn.length ? `показано ${attn.length} из ${r.people.filter(p => p.reasons.length).length}` : ''}</span></div>
    ${attn.length ? `<div class="desk-2">${attn.map(p => `<div class="card" style="margin-bottom:12px"><a class="row" href="#/fitcard/${p.user.id}" style="color:inherit">${avatar(p.user, 'lg')}<div class="grow" style="min-width:0"><b>${esc(p.user.full_name)}</b><div class="small muted ellipsis">${esc(p.user.rank || '')}${p.user.department ? ' · ' + esc(p.user.department) : ''}</div></div>${icon('chevron-right', 18)}</a>
        <ul class="work-reasons small muted">${p.reasons.slice(0, 5).map(x => `<li>${esc(x.text)}</li>`).join('')}${p.reasons.length > 5 ? `<li>Ещё ${p.reasons.length - 5}</li>` : ''}</ul>
        <div class="row mt12" style="gap:8px"><button class="btn sm grow" data-act="remind" data-id="${p.user.id}">${icon('bell', 16)} Напомнить</button><a class="btn sm ghost" href="#/messages/${p.user.id}" aria-label="Написать сотруднику">${icon('message-square', 16)}</a></div></div>`).join('')}</div>`
      : `<div class="card">${empty('circle-check', 'Замечаний нет — все подчинённые готовы')}</div>`}
    <div class="row between mt16 mb12 wrap"><div class="sect-title" style="margin:0"><span>Карта готовности</span></div><button class="btn sm" data-act="csv">${icon('download', 14)} Выгрузить CSV</button></div>
    <div class="card scroll-x readiness-table" tabindex="0" role="region" aria-label="Карта готовности сотрудников"><table class="tbl rd-tbl"><thead><tr><th scope="col">Сотрудник</th>${r.columns.map(c => `<th scope="col">${esc(c.title)}</th>`).join('')}<th scope="col">Документы</th><th scope="col">Тесты</th><th scope="col">Итог</th></tr></thead><tbody>
      ${r.people.map(p => `<tr class="clickable" data-act="open" data-id="${p.user.id}"><th scope="row"><a href="#/fitcard/${p.user.id}">${esc(p.user.full_name)}</a>${p.user.role === 'leader' ? '<div class="tiny muted">Руководитель</div>' : ''}<div class="tiny muted">${esc(p.user.department || '')}</div></th>${p.norms.map(cell).join('')}
        <td class="rd-cell ${p.docs.expired ? 'bad' : p.docs.soon ? 'warn' : p.docs.total ? 'ok' : 'none'}">${p.docs.total ? (p.docs.expired ? `Просрочено: ${p.docs.expired}` : p.docs.soon ? `Истекают: ${p.docs.soon}` : 'Действуют') : '—'}</td><td class="rd-cell ${p.tests_pct == null ? 'none' : p.tests_pct >= 70 ? 'ok' : 'warn'}">${p.tests_pct == null ? '—' : p.tests_pct + '%'}</td>
        <td class="rd-cell ${p.ready ? 'ok' : 'bad'}">${p.ready ? 'Готов' : 'Нет'}</td></tr>`).join('')}</tbody></table></div>
    <p class="tiny muted mt8">Цвет: зелёный — результат действует, жёлтый — скоро истекает, красный — устарел или ниже порога, серый — нет результата. Строка открывает физическую карту сотрудника.</p>`;
  actions(el, {
    open: (b, event) => { if (!event.target.closest('a')) location.hash = `#/fitcard/${b.dataset.id}`; },
    remind: async (b) => { const x = await post('/api/dept/readiness/remind', { user_id: Number(b.dataset.id) }); toast(x.sent ? 'Напоминание отправлено' : x.message, x.sent ? 'ok' : 'info'); },
    csv: () => {
      const head = ['ФИО', 'Звание', 'Подразделение', 'Готов', ...r.columns.map(c => c.title), 'Документов просрочено', 'Документов истекает', 'Тесты %', 'Замечания'];
      const state = { valid: 'действует', soon: 'скоро истекает', expired: 'устарел', none: 'нет' };
      const lines = [head, ...r.people.map(p => [p.user.full_name, p.user.rank, p.user.department, p.ready ? 'да' : 'нет', ...p.norms.map(n => (n.state === 'none' ? 'нет' : `${n.display} (${n.grade}; ${state[n.state]})`)), p.docs.expired, p.docs.soon, p.tests_pct ?? '', p.reasons.map(x => x.text).join('; ')])]
        .map(row => row.map(c => `"${String(c ?? '').replace(/"/g, '""')}"`).join(';')).join('\r\n');
      const blob = new Blob(['﻿' + lines], { type: 'text/csv;charset=utf-8' });
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `readiness-${today()}.csv`; a.click(); URL.revokeObjectURL(a.href);
      toast('Отчёт сохранён', 'ok');
    },
  });
}

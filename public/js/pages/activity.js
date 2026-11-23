import { toolCard } from '../work-tools.js';
import { get, post, patch, del } from '../api.js';
import { state, loadMeta, go } from '../state.js';
import {
  icon, esc, pageHeader, progress, empty, actions, modal, field, readForm, clearErrors, showFieldError, bindClearOnInput, toast, confirmDialog,
  fmtDate, timeAgo, today, pctColor, skeleton, avatar,
} from '../ui.js';
import { openDocForm, docRowHTML, changeDocumentSharing } from '../components.js';

const ALL_TABS = [['tasks', 'Задачи'], ['kpi', 'KPI'], ['services', 'Сервисы'], ['docs', 'Документы']];
const PRIO = { low: ['Низкий', ''], normal: ['Обычный', 'blue'], high: ['Высокий', 'red'] };
const STATUS = { new: 'Новая', progress: 'В работе', done: 'Выполнена' };

export async function render(ctx) {
  const { root, params, alive } = ctx;
  const staff = ['employee', 'leader'].includes(state.me.role);
  const TABS = staff ? ALL_TABS : ALL_TABS.filter(t => t[0] === 'docs'); // у кандидата и пенсионера нет служебных задач, KPI и сервисов
  const tab = TABS.some(t => t[0] === params.tab) ? params.tab : TABS[0][0];
  root.innerHTML = `<div class="page">${pageHeader({ title: 'Деятельность', sub: staff ? 'Задачи, показатели и сервисы' : 'Загруженные документы', right: `<a class="iconbtn" href="#/calendar" aria-label="Календарь">${icon('calendar-days', 20)}</a>` })}
    ${TABS.length > 1 ? `<div class="seg mb12">${TABS.map(([k, l]) => `<button class="${k === tab ? 'on' : ''}" data-act="go" data-t="${k}">${l}</button>`).join('')}</div>` : ''}<div id="tab">${skeleton(3)}</div></div>`;
  const el = root.querySelector('#tab');
  actions(root, { go: (b) => go(`#/activity/${b.dataset.t}`) });
  if (tab === 'tasks') await tasksTab(el, alive);
  else if (tab === 'kpi') await kpiTab(el, alive);
  else if (tab === 'services') await servicesTab(el, alive);
  else await mountDocs(el);
}

// ---------------------------------------------------------------------------------------------
async function tasksTab(el, alive) {
  let data;
  const load = async () => { data = await get('/api/tasks'); if (alive()) draw(); };
  const taskHTML = (t) => `<div class="card task ${t.status === 'done' ? 'done' : ''}" style="margin-bottom:10px">
    <button class="tcheck" data-act="toggle" data-id="${t.id}" aria-label="Отметить выполненной">${icon('check', 16)}</button>
    <button class="grow" data-act="open" data-id="${t.id}" style="background:none;border:0;color:inherit;text-align:left;padding:0">
      <div class="ttl">${esc(t.title)}</div>
      <div class="row wrap mt8" style="gap:6px">${t.due ? `<span class="chip ${t.overdue ? 'red' : ''}">${icon('calendar', 12)} ${fmtDate(t.due, false)}${t.overdue ? ' · просрочена' : ''}</span>` : ''}
        <span class="chip ${PRIO[t.priority][1]}">${PRIO[t.priority][0]}</span>${t.status === 'progress' ? '<span class="chip gold">В работе</span>' : ''}${t.assigned ? `<span class="chip purple">${icon('user', 12)} от ${esc(t.creator?.full_name.split(' ').slice(0, 2).join(' ') || 'руководителя')}</span>` : ''}</div></button></div>`;
  const draw = () => {
    const open = data.mine.filter(t => t.status !== 'done'), done = data.mine.filter(t => t.status === 'done');
    el.innerHTML = `<div class="row between mb12"><span class="muted">Открытых: ${open.length} · выполнено: ${done.length}</span><button class="btn primary sm" data-act="add">${icon('plus', 16)} Задача</button></div>
      ${open.length ? open.map(taskHTML).join('') : `<div class="card">${empty('circle-check', 'Открытых задач нет. Отличная работа!')}</div>`}
      ${done.length ? `<div class="sect-title"><span>Выполненные</span></div>${done.slice(0, 8).map(taskHTML).join('')}` : ''}`;
  };
  const form = (t) => {
    modal({
      title: t ? 'Задача' : 'Новая задача',
      html: `<form class="form" novalidate>${field({ name: 'title', label: 'Название', value: t?.title || '', maxlength: 160, disabled: t && t.assigned })}
        ${field({ name: 'description', label: 'Описание', area: true, value: t?.description || '', rows: 3, maxlength: 1000, disabled: t && t.assigned })}
        <div class="grid2">${field({ name: 'due', label: 'Срок', type: 'date', value: t?.due || '', disabled: t && t.assigned })}${field({ name: 'priority', label: 'Приоритет', options: [{ value: 'low', label: 'Низкий' }, { value: 'normal', label: 'Обычный' }, { value: 'high', label: 'Высокий' }], value: t?.priority || 'normal', disabled: t && t.assigned })}</div>
        ${t ? field({ name: 'status', label: 'Статус', options: [{ value: 'new', label: 'Новая' }, { value: 'progress', label: 'В работе' }, { value: 'done', label: 'Выполнена' }], value: t.status }) : ''}</form>`,
      buttons: [
        ...(t && !t.assigned ? [{ label: icon('trash-2', 16), cls: 'danger', onClick: async () => { await del(`/api/tasks/${t.id}`); load(); } }] : []),
        { label: 'Отмена', cls: 'ghost' },
        { label: 'Сохранить', cls: 'primary', onClick: async ({ body }) => {
          clearErrors(body); const v = readForm(body);
          if (!v.title.trim() || v.title.trim().length < 2) { showFieldError(body, 'title', 'Укажите название'); return false; }
          try { if (t) await patch(`/api/tasks/${t.id}`, v); else await post('/api/tasks', v); } catch (e) { if (e.field && showFieldError(body, e.field, e.message)) return false; throw e; }
          toast('Сохранено', 'ok'); load();
        } },
      ],
      onMount: ({ body }) => bindClearOnInput(body),
    });
  };
  actions(el, {
    add: () => form(null),
    open: (b) => form(data.mine.find(t => t.id === Number(b.dataset.id))),
    toggle: async (b) => { const t = data.mine.find(x => x.id === Number(b.dataset.id)); await patch(`/api/tasks/${t.id}`, { status: t.status === 'done' ? 'new' : 'done' }); load(); },
  });
  await load();
}

// ---------------------------------------------------------------------------------------------
async function kpiTab(el, alive) {
  const [{ skills: s }, t] = await Promise.all([get('/api/skills'), get('/api/tasks')]);
  if (!alive()) return;
  const open = t.mine.filter(x => x.status !== 'done').length, overdue = t.mine.filter(x => x.overdue).length, done = t.mine.length - open;
  const item = (label, ic, pct, href, color, hint = '') => `<a class="card link" href="${href}"><div class="row"><span class="tic" style="width:44px;height:44px;border-radius:13px;display:grid;place-items:center;background:rgba(255,255,255,.07);flex:none">${icon(ic, 24)}</span><div class="grow"><div style="font-weight:600">${label}</div>${hint ? `<div class="muted tiny">${hint}</div>` : ''}</div><b style="font-size:22px">${pct == null ? '—' : pct + '%'}</b></div><div class="mt12">${progress(pct ?? 0, color)}</div></a>`;
  el.innerHTML = `<div class="card level mb12"><div class="grow"><div class="row between mb8"><span class="muted">Уровень профессионализма</span><span style="font-size:28px;font-weight:700">${s.level.toFixed(1)}<small class="muted" style="font-size:14px"> / 10</small></span></div>${progress(Math.round(s.level * 10), '', true)}</div></div>
    <div class="grid3 mb12" style="grid-template-columns:repeat(3,1fr)"><div class="card stat"><div class="k">Открыто</div><div class="v">${open}</div></div><div class="card stat"><div class="k">Выполнено</div><div class="v">${done}</div></div><div class="card stat"><div class="k">Просрочено</div><div class="v" style="${overdue ? 'color:var(--red)' : ''}">${overdue}</div></div></div>
    <div class="desk-2" style="gap:12px">${item('Спорт', 'footprints', s.sport.pct, '#/prep/sport', 'green', `Сдано ${s.sport.passed} из ${s.sport.total}`)}${item('Тесты', 'brain', s.tests.pct, '#/prep/tests', '', `Пройдено ${s.tests.passed} из ${s.tests.total}`)}
      ${item('Стрельба', 'crosshair', s.shooting.pct, '#/prep/shooting', 'gold')}${item('Собеседование', 'user-round', s.interview.pct, '#/skills', 'purple', s.interview.grade || 'Ожидает оценки')}
      ${item('Служебные показатели', 'list-checks', s.service.pct, '#/activity/tasks', '', `Задач выполнено: ${s.service.tasks.done} из ${s.service.tasks.total}`)}${item('Доп. навыки', 'graduation-cap', s.extra.pct, '#/skills', 'gold')}</div>`;
}

// ---------------------------------------------------------------------------------------------
async function servicesTab(el, alive) {
  const meta = await loadMeta();
  let reqs = [];
  const load = async () => { reqs = (await get('/api/requests')).requests; if (alive()) draw(); };
  const chip = (s) => ({ pending: '<span class="chip gold">На рассмотрении</span>', approved: '<span class="chip green">Одобрено</span>', rejected: '<span class="chip red">Отклонено</span>' }[s]);
  const draw = () => {
    el.innerHTML = `${['employee', 'leader'].includes(state.me.role) && !state.me.verified ? `<div class="alert info mb12">${icon('shield-check', 18)}<span>Служебные заявки откроются после подтверждения статуса кадровой службой.</span></div>` : ''}<div class="tiles" style="margin-top:0">${meta.request_types.map(t => `<button class="tile" data-act="new" data-t="${t.id}"><span class="tic">${icon(t.icon, 26)}</span><span>${esc(t.title)}</span></button>`).join('')}</div>
      <div class="sect-title"><span>Мои заявки</span></div>
      <div class="card tight">${reqs.length ? reqs.map(r => `<div class="li" style="align-items:flex-start"><div class="grow"><div style="font-weight:600">${esc(r.title)}</div><div class="small muted mt8" style="white-space:pre-wrap">${esc(r.text)}</div>${r.comment ? `<div class="small mt8">Комментарий: ${esc(r.comment)}</div>` : ''}<div class="tiny dim mt8">${timeAgo(r.created_at)}</div></div><div class="right">${chip(r.status)}${r.status === 'pending' ? `<br><button class="linkbtn tiny" data-act="cancel" data-id="${r.id}">Отозвать</button>` : ''}</div></div>`).join('') : empty('file-text', 'Заявок пока нет')}</div>`;
  };
  actions(el, {
    new: (b) => {
      const type = meta.request_types.find(t => t.id === b.dataset.t);
      modal({
        title: type.title,
        html: `<form class="form" novalidate>${field({ name: 'text', label: 'Текст заявки', area: true, rows: 5, placeholder: 'Опишите, что вам нужно: период, основание, детали', maxlength: 1000 })}<p class="muted small">Заявка будет отправлена руководителю подразделения. Вы получите уведомление о решении.</p></form>`,
        buttons: [{ label: 'Отмена', cls: 'ghost' }, { label: 'Отправить', cls: 'primary', onClick: async ({ body }) => {
          clearErrors(body); const v = readForm(body);
          if (v.text.trim().length < 5) { showFieldError(body, 'text', 'Опишите заявку подробнее (минимум 5 символов)'); return false; }
          await post('/api/requests', { type: type.id, text: v.text }); toast('Заявка отправлена', 'ok'); load();
        } }],
        onMount: ({ body }) => bindClearOnInput(body),
      });
    },
    cancel: async (b) => { if (await confirmDialog('Отозвать заявку?', { okLabel: 'Отозвать', danger: true })) { await del(`/api/requests/${b.dataset.id}`); load(); } },
  });
  await load();
}

// ---------------------------------------------------------------------------------------------
export async function mountDocs(el, fromProfile = false) {
  let docs = [];
  let reviewPending = false;
  const load = async () => {
    const data = await get('/api/documents');
    docs = data.documents;
    reviewPending = data.review_pending;
    draw();
  };
  const draw = () => {
    el.innerHTML = `<div class="row between wrap mb12"><span class="muted">Документов: ${docs.length}</span><button class="btn primary sm" data-act="add">${icon('plus', 16)} Добавить</button></div>
      <div class="card tight">${docs.length ? docs.map(d => docRowHTML(d, reviewPending)).join('') : empty('file-plus', 'Загрузите сканы удостоверения, диплома или приказов.')}</div>
      <p class="muted small mt12">${icon('lock', 12)} ${reviewPending ? 'Кадровая служба видит только документы, которые вы передали на текущую проверку статуса.' : 'Файлы видны только вам. При подаче заявки на статус можно передать выбранный документ кадровой службе.'}</p>
      <section class="workflow-section"><h2>Подготовка сканов</h2><div class="workflow-grid">${['pack', 'compare', 'redact'].map(id => toolCard(id, `#/activity/docs/${id}${fromProfile ? '?from=profile' : ''}`)).join('')}</div></section>`;
  };
  actions(el, {
    add: () => openDocForm({ onSaved: load, reviewPending }),
    'share-doc': (b) => changeDocumentSharing(b, load),
    'del-doc': async (b) => { if (await confirmDialog('Удалить документ и загруженный файл?', { okLabel: 'Удалить', danger: true })) { await del(`/api/documents/${b.dataset.id}`); load(); } },
  });
  await load();
}

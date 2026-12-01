import { toolCard } from '../work-tools.js';
import { get, post, patch, del } from '../api.js';
import { state, loadMeta } from '../state.js';
import {
  icon, esc, pageHeader, progress, empty, actions, modal, field, readForm, clearErrors, showFieldError, bindClearOnInput, toast, confirmDialog,
  fmtDate, timeAgo, today, pctColor, skeleton, avatar,
} from '../ui.js';
import { openDocForm, docRowHTML, changeDocumentSharing } from '../components.js';

const ALL_TABS = [['tasks', 'Задачи'], ['kpi', 'KPI'], ['services', 'Сервисы'], ['docs', 'Документы']];
const PRIO = { low: 'Низкий', normal: 'Обычный', high: 'Высокий' };
const decimal = new Intl.NumberFormat('ru-RU', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const STATUS = { new: 'Новая', progress: 'В работе', done: 'Выполнена' };

export async function render(ctx) {
  const { root, params, alive } = ctx;
  const staff = ['employee', 'leader'].includes(state.me.role);
  const TABS = staff ? ALL_TABS : ALL_TABS.filter(t => t[0] === 'docs'); // у кандидата и пенсионера нет служебных задач, KPI и сервисов
  const tab = TABS.some(t => t[0] === params.tab) ? params.tab : TABS[0][0];
  root.innerHTML = `<div class="page work-page">${pageHeader({ title: staff ? 'Деятельность' : 'Документы', sub: staff ? 'Задачи, показатели, заявки и документы' : 'Загруженные документы', right: staff ? `<a class="btn" href="#/calendar">${icon('calendar-days', 18)} Календарь</a>` : '' })}
    <div class="work-layout ${staff ? '' : 'work-layout-single'}">
      ${staff ? `<nav class="work-nav" aria-label="Деятельность">${TABS.map(([k, l], i) => `<a href="#/activity/${k}" ${k === tab ? 'aria-current="page"' : ''}>${icon(['list-checks', 'trending-up', 'layers', 'file-text'][i], 18)}<span>${l}</span></a>`).join('')}</nav>` : ''}
      <div id="tab" class="work-pane">${skeleton(3)}</div>
    </div></div>`;
  const el = root.querySelector('#tab');
  if (tab === 'tasks') await tasksTab(el, alive);
  else if (tab === 'kpi') await kpiTab(el, alive);
  else if (tab === 'services') await servicesTab(el, alive);
  else await mountDocs(el);
}

// ---------------------------------------------------------------------------------------------
async function tasksTab(el, alive) {
  let data;
  const load = async () => { data = await get('/api/tasks'); if (alive()) draw(); };
  const taskHTML = (t) => {
    const done = t.status === 'done';
    const meta = [
      t.due && `<span class="${t.overdue ? 'work-urgent' : ''}">${t.overdue ? 'Просрочена · ' : 'До '}${fmtDate(t.due, false)}</span>`,
      t.priority && `<span class="${t.priority === 'high' ? 'work-urgent' : ''}">${PRIO[t.priority]} приоритет</span>`,
      t.status === 'progress' && '<span>В работе</span>',
      t.assigned && `<span>От ${esc(t.creator?.full_name.split(' ').slice(0, 2).join(' ') || 'руководителя')}</span>`,
    ].filter(Boolean).join('<span class="work-meta-separator" aria-hidden="true">·</span>');
    return `<div class="task work-task ${done ? 'done' : ''}">
      <button type="button" class="tcheck" data-act="toggle" data-id="${t.id}" aria-pressed="${done}" aria-label="Отметка о выполнении задачи «${esc(t.title)}»">${icon('check', 16)}</button>
      <button type="button" class="grow work-task-open" data-act="open" data-id="${t.id}">
        <span class="ttl">${esc(t.title)}</span>${meta ? `<span class="work-meta">${meta}</span>` : ''}
      </button></div>`;
  };
  const draw = () => {
    const open = data.mine.filter(t => t.status !== 'done'), done = data.mine.filter(t => t.status === 'done');
    el.innerHTML = `<div class="work-panel-head"><h2>Мои задачи</h2><button class="btn primary" data-act="add">${icon('plus', 16)} Новая задача</button></div>
      <div class="work-columns work-task-board">
        <section class="work-frame"><h3 class="work-frame-head">Открытые задачи <span class="work-count">${open.length}</span></h3>${open.length ? open.map(taskHTML).join('') : empty('circle-check', 'Открытых задач нет')}</section>
        <section class="work-frame"><h3 class="work-frame-head">Выполненные <span class="work-count">${done.length}</span></h3>${done.length ? done.slice(0, 8).map(taskHTML).join('') : empty('circle-check', 'Выполненных задач пока нет')}</section>
      </div>`;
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
    toggle: async (b) => {
      const t = data.mine.find(x => x.id === Number(b.dataset.id));
      await patch(`/api/tasks/${t.id}`, { status: t.status === 'done' ? 'new' : 'done' });
      await load();
      el.querySelector(`[data-act="toggle"][data-id="${t.id}"]`)?.focus({ preventScroll: true });
    },
  });
  await load();
}

// ---------------------------------------------------------------------------------------------
async function kpiTab(el, alive) {
  const [{ skills: s }, t] = await Promise.all([get('/api/skills'), get('/api/tasks')]);
  if (!alive()) return;
  const open = t.mine.filter(x => x.status !== 'done').length, overdue = t.mine.filter(x => x.overdue).length, done = t.mine.length - open;
  const item = (label, pct, href, hint = '') => `<a class="li work-kpi-row" href="${href}"><span class="grow"><strong>${label}</strong>${hint ? `<span class="muted small">${esc(hint)}</span>` : ''}</span><span class="work-kpi-value">${pct == null ? '—' : pct + '%'}</span>${icon('chevron-right', 16)}</a>`;
  el.innerHTML = `<div class="work-panel-head"><h2>Мои показатели</h2></div>
    <div class="work-summary-metrics work-personal-metrics mb16"><div class="card stat"><div class="k">Уровень профессионализма</div><div class="v">${decimal.format(s.level)}<small> / 10</small></div></div><div class="card stat"><div class="k">Задач открыто</div><div class="v">${open}</div></div><div class="card stat"><div class="k">Задач выполнено</div><div class="v">${done}</div></div><div class="card stat"><div class="k">Задач просрочено</div><div class="v ${overdue ? 'work-urgent' : ''}">${overdue}</div></div></div>
    <section class="work-frame"><h3 class="work-frame-head">Результаты по разделам</h3>${item('Спорт', s.sport.pct, '#/prep/sport', `Сдано ${s.sport.passed} из ${s.sport.total}`)}${item('Тесты', s.tests.pct, '#/prep/tests', `Пройдено ${s.tests.passed} из ${s.tests.total}`)}
      ${item('Стрельба', s.shooting.pct, '#/prep/shooting')}${item('Собеседование', s.interview.pct, '#/skills', s.interview.grade || 'Ожидает оценки')}
      ${item('Служебные показатели', s.service.pct, '#/activity/tasks', `Задач выполнено: ${s.service.tasks.done} из ${s.service.tasks.total}`)}${item('Дополнительные навыки', s.extra.pct, '#/skills')}</section>`;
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
    el.innerHTML = `<div class="work-panel-head"><h2>Мои файлы <span class="work-number">${docs.length}</span></h2><button class="btn primary" data-act="add">${icon('plus', 16)} Добавить</button></div>
      <div class="work-columns work-columns-main">
        <div class="work-frame">
          ${docs.length ? docs.map(d => docRowHTML(d, reviewPending)).join('') : empty('file-plus', 'Загрузите сканы удостоверения, диплома или приказов.')}
          <p class="work-footnote">${icon('lock', 14)} <span>${reviewPending ? 'Кадровая служба видит только документы, которые вы передали на текущую проверку статуса.' : 'Файлы видны только вам. При подаче заявки на статус можно передать выбранный документ кадровой службе.'}</span></p>
        </div>
        <section class="work-frame work-scan"><h3 class="work-frame-head work-title-icon">${icon('file-text', 18)} Подготовка сканов</h3><div class="workflow-grid">${['pack', 'compare', 'redact'].map(id => toolCard(id, `#/activity/docs/${id}${fromProfile ? '?from=profile' : ''}`)).join('')}</div></section>
      </div>`;
  };
  actions(el, {
    add: () => openDocForm({ onSaved: load, reviewPending }),
    'share-doc': (b) => changeDocumentSharing(b, load),
    'del-doc': async (b) => { if (await confirmDialog('Удалить документ и загруженный файл?', { okLabel: 'Удалить', danger: true })) { await del(`/api/documents/${b.dataset.id}`); load(); } },
  });
  await load();
}

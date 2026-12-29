import { toolCard } from '../work-tools.js';
import { get, post, patch, del } from '../api.js';
import { state, loadMeta } from '../state.js';
import { icon, esc, pageHeader, progress, empty, actions, modal, field, readForm, clearErrors, showFieldError, bindClearOnInput, toast, confirmDialog, fmtDate, timeAgo, skeleton, picTabs, picTile, dateTile, pause, plural, glyph } from '../ui.js';
import { openDocForm, docRowHTML, changeDocumentSharing } from '../components.js';

const ALL_TABS = [['tasks', 'Задачи', 'tasks'], ['kpi', 'Показатели', 'chart'], ['services', 'Заявки', 'certificate'], ['docs', 'Документы', 'folder']];
const REQUEST_ART = { certificate: 'certificate', leave: 'calendar', sick: 'medkit', report: 'mail', reference: 'idcard' };
const PRIO = { low: 'Низкий', normal: 'Обычный', high: 'Высокий' };
const decimal = new Intl.NumberFormat('ru-RU', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const STATUS = { new: 'Новая', progress: 'В работе', done: 'Выполнена' };

/** Что спросить в заявке каждого вида. Ответы складываются в её текст, руководитель читает его целиком. */
const list = options => options.map(value => ({ value, label: value }));
const REQUEST_FIELDS = {
  certificate: [{ name: 'kind', label: 'Какая справка нужна', options: list(['С места службы', 'О доходах', 'О стаже службы']), value: 'С места службы' }, { name: 'place', label: 'Куда предоставить', placeholder: 'Например, в банк', maxlength: 120, required: true }, { name: 'copies', label: 'Экземпляров', type: 'number', min: 1, max: 10, value: 1, inputmode: 'numeric' }],
  leave: [{ name: 'kind', label: 'Вид отпуска', options: list(['Ежегодный оплачиваемый', 'Без сохранения заработной платы', 'Учебный', 'По семейным обстоятельствам']), value: 'Ежегодный оплачиваемый' }, { name: 'from', label: 'С', type: 'date', required: true }, { name: 'to', label: 'По', type: 'date', required: true }],
  sick: [{ name: 'from', label: 'С', type: 'date', required: true }, { name: 'to', label: 'По, если известно', type: 'date' }, { name: 'place', label: 'Медицинская организация', maxlength: 120 }],
  report: [{ name: 'subject', label: 'Тема рапорта', maxlength: 120, required: true, placeholder: 'Например, о смене графика' }],
  reference: [{ name: 'place', label: 'Куда нужна характеристика', maxlength: 120, required: true }],
};
const NEEDS_TEXT = ['report']; // без текста рапорт не имеет смысла, в остальных заявках комментарий по желанию
const day = iso => fmtDate(iso);
const daysBetween = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / 86400000) + 1;

function requestText(type, v) {
  const lines = (REQUEST_FIELDS[type] ?? []).filter(f => !['from', 'to'].includes(f.name) && v[f.name]).map(f => `${f.label}: ${v[f.name]}`);
  if (v.from) lines.push(v.to ? `Период: ${day(v.from)} – ${day(v.to)}, ${daysBetween(v.from, v.to)} ${plural(daysBetween(v.from, v.to), 'день', 'дня', 'дней')}` : `Начало: ${day(v.from)}`);
  if (v.text.trim()) lines.push(v.text.trim());
  return lines.join('\n');
}

export async function render(ctx) {
  const { root, params, alive } = ctx;
  const staff = ['employee', 'leader'].includes(state.me.role);
  const TABS = staff ? ALL_TABS : ALL_TABS.filter(t => t[0] === 'docs'); // у кандидата и пенсионера нет служебных задач, KPI и сервисов
  const tab = TABS.some(t => t[0] === params.tab) ? params.tab : TABS[0][0];
  root.innerHTML = `<div class="page work-page">${pageHeader({ title: staff ? 'Деятельность' : 'Документы', sub: staff ? 'Задачи, показатели, заявки и документы' : 'Загруженные документы', picture: staff ? '' : 'folder', right: staff ? `<a class="btn" href="#/calendar">${icon('calendar-days', 18)} Календарь</a>` : '' })}
    ${staff ? picTabs(TABS.map(([key, label, picture]) => [`#/activity/${key}`, label, picture, key === tab]), 'Деятельность') : ''}
    <div id="tab">${skeleton(3)}</div></div>`;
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
      t.due && (done ? `<span>До ${fmtDate(t.due, false)}</span>` : t.overdue && '<span class="work-urgent">Просрочена</span>'),
      t.priority && `<span class="${t.priority === 'high' ? 'work-urgent' : ''}">${PRIO[t.priority]} приоритет</span>`,
      t.status === 'progress' && '<span>В работе</span>',
      t.assigned && `<span>От ${esc(t.creator?.full_name.split(' ').slice(0, 2).join(' ') || 'руководителя')}</span>`,
    ].filter(Boolean).join('<span class="work-meta-separator" aria-hidden="true">·</span>');
    return `<div class="task work-task ${done ? 'done' : ''}">
      <button type="button" class="tcheck" data-act="toggle" data-id="${t.id}" aria-pressed="${done}" aria-label="Отметка о выполнении задачи «${esc(t.title)}»">${icon('check', 16)}</button>
      <button type="button" class="grow work-task-open" data-act="open" data-id="${t.id}">
        <span class="ttl">${esc(t.title)}</span>${meta ? `<span class="work-meta">${meta}</span>` : ''}
      </button>${t.due && !done ? dateTile(t.due, t.overdue) : ''}</div>`;
  };
  const draw = () => {
    const open = data.mine.filter(t => t.status !== 'done'), done = data.mine.filter(t => t.status === 'done');
    el.innerHTML = `<div class="work-panel-head"><h2>Мои задачи</h2><button class="btn primary" data-act="add">${icon('plus', 16)} Новая задача</button></div>
      <div class="as-board">
        <section class="as-lane"><h3>${glyph('tasks')} Открытые <span class="as-count">${open.length}</span></h3>${open.length ? open.map(taskHTML).join('') : empty('circle-check', 'Открытых задач нет')}</section>
        <section class="as-lane is-done"><h3>${glyph('badge')} Выполненные <span class="as-count">${done.length}</span></h3>${done.length ? done.slice(0, 8).map(taskHTML).join('') : empty('circle-check', 'Выполненных задач пока нет')}</section>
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
      const t = data.mine.find(x => x.id === Number(b.dataset.id)), closing = t.status !== 'done';
      if (closing) b.closest('.work-task').classList.add('done', 'just-done');
      await Promise.all([patch(`/api/tasks/${t.id}`, { status: closing ? 'done' : 'new' }), closing ? pause(760) : null]);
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
  const item = (title, pct, href, picture, text = '') => picTile({ href, picture, title, text, pct });
  el.innerHTML = `<div class="work-panel-head"><h2>Мои показатели</h2></div>
    <div class="as-stats"><div class="as-stat as-fill-sky"><strong>${decimal.format(s.level)}</strong><span>Уровень профессионализма из 10</span></div>
      <div class="as-stat as-fill-sun"><strong>${open}</strong><span>Задач открыто</span></div>
      <div class="as-stat as-fill-pale"><strong>${done}</strong><span>Задач выполнено</span></div>
      <div class="as-stat as-fill-alert"><strong>${overdue}</strong><span>Задач просрочено</span></div></div>
    <h3 class="as-h2">Результаты по разделам</h3>
    <div class="as-pics">${item('Спорт', s.sport.pct, '#/prep/sport', 'dumbbell', `Сдано ${s.sport.passed} из ${s.sport.total}`)}${item('Тесты', s.tests.pct, '#/prep/tests', 'test', `Пройдено ${s.tests.passed} из ${s.tests.total}`)}
      ${item('Стрельба', s.shooting.pct, '#/prep/shooting', 'target')}${item('Собеседование', s.interview.pct, '#/skills', 'chat', s.interview.grade || 'Ожидает оценки')}
      ${item('Служебные показатели', s.service.pct, '#/activity/tasks', 'tasks', `Задач выполнено: ${s.service.tasks.done} из ${s.service.tasks.total}`)}${item('Дополнительные навыки', s.extra.pct, '#/skills', 'chart')}</div>`;
}

// ---------------------------------------------------------------------------------------------
async function servicesTab(el, alive) {
  const meta = await loadMeta();
  let reqs = [];
  const load = async () => { reqs = (await get('/api/requests')).requests; if (alive()) draw(); };
  const chip = (s) => ({ pending: '<span class="chip gold">На рассмотрении</span>', approved: '<span class="chip green">Одобрено</span>', rejected: '<span class="chip red">Отклонено</span>' }[s]);
  const draw = () => {
    el.innerHTML = `${['employee', 'leader'].includes(state.me.role) && !state.me.verified ? `<div class="alert info mb12">${icon('shield-check', 18)}<span>Служебные заявки откроются после подтверждения статуса кадровой службой.</span></div>` : ''}<div class="as-tiles" data-count="${meta.request_types.length}">${meta.request_types.map(t => `<button type="button" class="as-tile" data-act="new" data-t="${t.id}">${glyph(REQUEST_ART[t.id] ?? 'certificate')}<span>${esc(t.title)}</span></button>`).join('')}</div>
      <div class="sect-title"><span>Мои заявки</span></div>
      <div class="card tight">${reqs.length ? reqs.map(r => `<div class="li" style="align-items:flex-start"><div class="grow"><div style="font-weight:600">${esc(r.title)}</div><div class="small muted mt8" style="white-space:pre-wrap">${esc(r.text)}</div>${r.comment ? `<div class="small mt8">Комментарий: ${esc(r.comment)}</div>` : ''}<div class="tiny dim mt8">${timeAgo(r.created_at)}</div></div><div class="right">${chip(r.status)}${r.status === 'pending' ? `<br><button class="linkbtn tiny" data-act="cancel" data-id="${r.id}">Отозвать</button>` : ''}</div></div>`).join('') : empty('file-text', 'Заявок пока нет')}</div>`;
  };
  actions(el, {
    new: (b) => {
      const type = meta.request_types.find(t => t.id === b.dataset.t), own = REQUEST_FIELDS[type.id] ?? [], dates = own.filter(f => f.type === 'date'), needText = NEEDS_TEXT.includes(type.id) || !own.length;
      modal({
        title: type.title,
        html: `<form class="form" novalidate>${dates.length ? own.filter(f => !dates.includes(f)).map(field).join('') + `<div class="grid2">${dates.map(field).join('')}</div>` : own.map(field).join('')}${field({ name: 'text', label: needText ? 'Текст рапорта' : 'Комментарий, если нужен', area: true, rows: needText ? 5 : 3, maxlength: 700 })}<p class="muted small">Заявка уйдёт руководителю подразделения. О решении придёт уведомление.</p></form>`,
        buttons: [{ label: 'Отмена', cls: 'ghost' }, { label: 'Отправить', cls: 'primary', onClick: async ({ body }) => {
          clearErrors(body); const v = readForm(body);
          const missing = own.find(f => f.required && !String(v[f.name] ?? '').trim());
          if (missing) { showFieldError(body, missing.name, 'Заполните это поле'); return false; }
          if (v.from && v.to && v.to < v.from) { showFieldError(body, 'to', 'Дата окончания раньше начала'); return false; }
          if (needText && v.text.trim().length < 5) { showFieldError(body, 'text', 'Напишите подробнее: не меньше 5 символов'); return false; }
          await post('/api/requests', { type: type.id, text: requestText(type.id, v) }); toast('Заявка отправлена', 'ok'); load();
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
        <section class="work-frame work-scan"><h3 class="work-frame-head work-title-icon">Подготовка сканов</h3><div class="workflow-grid">${['pack', 'compare', 'redact'].map(id => toolCard(id, `#/activity/docs/${id}${fromProfile ? '?from=profile' : ''}`)).join('')}</div></section>
      </div>`;
  };
  actions(el, {
    add: () => openDocForm({ onSaved: load, reviewPending }),
    'share-doc': (b) => changeDocumentSharing(b, load),
    'del-doc': async (b) => { if (await confirmDialog('Удалить документ и загруженный файл?', { okLabel: 'Удалить', danger: true })) { await del(`/api/documents/${b.dataset.id}`); load(); } },
  });
  await load();
}

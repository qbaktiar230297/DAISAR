import { get, post, put, patch as patchReq, del as delReq } from '../api.js';
import { state, go } from '../state.js';
import { icon, esc, avatar, pageHeader, empty, actions, modal, field, readForm, toast, fmtDate, debounce, ROLE_RU, skeleton, confirmDialog, withLoading, glyph } from '../ui.js';

const ADMIN_TABS = [
  ['pending', 'Заявки', 'badge'],
  ['users', 'Пользователи', 'people'],
  ['deps', 'Подразделения', 'building'],
  ['norms', 'Нормативы', 'timer'],
  ['audit', 'Журнал', 'test'],
];
let tab = 'pending';

export async function render({ root, alive }) {
  if (!state.me.is_admin) return go('#/');
  const label = ADMIN_TABS.find(([key]) => key === tab)[1];
  root.innerHTML = `<div class="page work-page">${pageHeader({ title: 'Кадровая служба', sub: 'Подтверждение статусов и управление доступом' })}
    <nav class="as-tabs" aria-label="Кадровая служба">${ADMIN_TABS.map(([key, name, picture]) => `<button type="button" data-act="tab" data-t="${key}" aria-current="${key === tab ? 'true' : 'false'}">${glyph(picture)}<span>${name}</span></button>`).join('')}</nav>
    <section aria-labelledby="admin-pane-title">
      <h2 class="as-h2" id="admin-pane-title">${label}</h2>
      <div id="tb">${skeleton(3)}</div>
    </section></div>`;
  const el = root.querySelector('#tb');
  actions(root, { tab: (b) => {
    if (tab === b.dataset.t) return;
    tab = b.dataset.t;
    render({ root, alive });
    root.querySelector('[data-act="tab"][aria-current="true"]')?.focus();
  } });
  if (tab === 'pending') await pending(el, alive); else if (tab === 'norms') await norms(el, alive); else if (tab === 'deps') await deps(el, alive); else if (tab === 'audit') await auditTab(el, alive); else await users(el, alive);
}

const docsHTML = (docs) => (docs.length
  ? `<ul class="work-doc-links">${docs.map(d => `<li><a href="${esc(d.url)}" target="_blank" rel="noopener">${icon('paperclip', 16)} ${esc(d.title)}</a></li>`).join('')}</ul>`
  : '<div class="tiny dim mt8">Заявитель ещё не передал документы для проверки</div>');

async function pending(el, alive) {
  const { items } = await get('/api/admin/pending');
  if (!alive()) return;
  const reload = () => pending(el, alive);
  el.innerHTML = items.length ? `<div class="col">${items.map(it => `<article class="card admin-request">
    <div class="admin-request-head">${avatar(it.user)}<div><h3>${esc(it.user.full_name)}</h3>
      <p class="small muted">${it.pending_role ? `Текущий статус: ${ROLE_RU[it.current_role]} · Запрошен: ` : 'Регистрация: '}${ROLE_RU[it.requested_role]}</p></div></div>
    <dl class="admin-request-details">
      <div><dt>ИИН</dt><dd>${esc(it.iin || '—')}</dd></div><div><dt>Телефон</dt><dd>${esc(it.phone || '—')}</dd></div><div><dt>Электронная почта</dt><dd>${esc(it.email || '—')}</dd></div>
      <div><dt>Звание</dt><dd>${esc(it.user.rank || '—')}</dd></div><div><dt>Должность</dt><dd>${esc(it.user.position || '—')}</dd></div><div><dt>Подразделение</dt><dd>${esc(it.user.department || '—')}</dd></div>
    </dl>
    ${it.note ? `<div class="small mt8">Комментарий: ${esc(it.note)}</div>` : ''}${docsHTML(it.documents)}
    ${it.verified_at ? `<div class="tiny muted mt8">Последнее решение: ${fmtDate(it.verified_at)}${it.verified_by ? ` · ${esc(it.verified_by)}` : ''}</div>` : ''}
    <div class="tiny dim mt8">Заявка от ${fmtDate(it.created_at)}</div>
    <div class="row wrap mt12"><button class="btn primary sm" data-act="decide" data-id="${it.user.id}" data-ok="1">Подтвердить</button><button class="btn sm" data-act="decide" data-id="${it.user.id}" data-ok="0">Отклонить</button><a class="btn sm ghost" href="#/u/${it.user.id}">Профиль</a></div></article>`).join('')}</div>`
    : `<div class="card">${empty('check-check', 'Заявок на подтверждение нет')}</div>`;
  actions(el, {
    decide: (b) => {
      const ok = b.dataset.ok === '1';
      modal({
        title: ok ? 'Подтвердить статус' : 'Отклонить заявку',
        html: `<form class="form" novalidate>${field({ name: 'comment', label: ok ? 'Комментарий пользователю (необязательно)' : 'Причина отклонения (обязательно)', area: true, rows: 3, maxlength: 300, required: !ok })}</form>`,
        buttons: [{ label: 'Отмена', cls: 'ghost' }, { label: ok ? 'Подтвердить' : 'Отклонить', cls: ok ? 'primary' : 'danger', onClick: async ({ body }) => {
          await post(`/api/admin/verify/${b.dataset.id}`, { approve: ok, comment: readForm(body).comment }); toast('Решение сохранено', 'ok'); reload();
        } }],
      });
    },
  });
}

async function users(el, alive) {
  let depList = [];
  try { depList = (await get('/api/departments')).departments; } catch { /* */ }
  el.innerHTML = `<div class="fgroup mb12"><label for="q">Поиск пользователей</label><div class="inp">${icon('search', 16)}<input type="search" id="q" placeholder="ФИО, логин, ИИН или подразделение" autocomplete="off"></div></div><div id="ul">${skeleton(3, 70)}</div>`;
  const list = el.querySelector('#ul');
  const load = async (q = '') => {
    const { items } = await get(`/api/admin/users?q=${encodeURIComponent(q)}`);
    if (!alive()) return;
    list.innerHTML = items.length ? items.map(it => `<div class="card tight" style="margin-bottom:10px"><div class="row">${avatar(it.user)}<div class="grow" style="min-width:0"><a href="#/u/${it.user.id}" style="color:inherit"><b class="ellipsis" style="display:block">${esc(it.user.full_name)}</b></a>
      <div class="tiny muted ellipsis">@${esc(it.user.login)} · ИИН ${esc(it.iin || '—')}</div></div>
      <div class="inp sel" style="min-height:38px;width:150px"><select data-uid="${it.user.id}" aria-label="Статус" ${it.user.id === state.me.id ? 'disabled' : ''}>${Object.entries(ROLE_RU).map(([k, l]) => `<option value="${k}" ${k === it.current_role ? 'selected' : ''}>${l}</option>`).join('')}</select></div></div>
      <div class="row wrap mt8" style="gap:6px">${it.blocked ? '<span class="chip red">Заблокирован</span>' : ''}${it.is_admin ? '<span class="chip gold">Кадры</span>' : ''}${['employee', 'leader'].includes(it.current_role) ? (it.verified ? '<span class="chip green">Подтверждён</span>' : '<span class="chip red">Не подтверждён</span>') : ''}${it.requested_role && it.verified ? `<span class="chip gold">Запрос: ${ROLE_RU[it.requested_role]}</span>` : ''}</div>
      ${depList.length && (['employee', 'leader'].includes(it.current_role) || it.requested_role) ? `<div class="inp sel mt8" style="min-height:38px"><select data-dept="${it.user.id}" aria-label="Подразделение"><option value="">— подразделение —</option>${depList.map(d => `<option ${d === it.department ? 'selected' : ''}>${esc(d)}</option>`).join('')}</select></div>` : (it.department ? `<div class="tiny muted mt8">${esc(it.department)}</div>` : '')}
      ${it.user.id !== state.me.id ? `<div class="row mt8"><button class="btn sm ${it.blocked ? '' : 'danger'}" data-act="block" data-id="${it.user.id}" data-b="${it.blocked ? 0 : 1}">${icon(it.blocked ? 'check' : 'lock', 14)} ${it.blocked ? 'Разблокировать' : 'Заблокировать'}</button>${it.two_factor ? `<button class="btn sm" data-act="second-reset" data-id="${it.user.id}">${icon('smartphone', 14)} Сбросить код входа</button>` : ''}</div>` : ''}</div>`).join('') : empty('users', 'Никого не найдено');
  };
  el.querySelector('#q').addEventListener('input', debounce((e) => load(e.target.value.trim()), 250));
  list.addEventListener('change', async (e) => {
    const ds = e.target.closest('[data-dept]');
    if (ds) { if (!ds.value) return; try { await post(`/api/admin/users/${ds.dataset.dept}/department`, { department: ds.value }); toast('Подразделение изменено', 'ok'); } catch (err) { toast(err.message, 'err'); } load(el.querySelector('#q').value.trim()); return; }
    const sel = e.target.closest('[data-uid]'); if (!sel) return;
    try { await post(`/api/admin/users/${sel.dataset.uid}/role`, { role: sel.value }); toast('Статус обновлён', 'ok'); load(el.querySelector('#q').value.trim()); }
    catch (err) { toast(err.message, 'err'); load(el.querySelector('#q').value.trim()); }
  });
  list.addEventListener('click', async (e) => {
    const lost = e.target.closest('[data-act=second-reset]');
    if (lost) { if (await confirmDialog('Человек потерял телефон и резервные коды? После сброса он войдёт по одному паролю и подключит код заново.', { okLabel: 'Сбросить' })) { await post(`/api/admin/users/${lost.dataset.id}/2fa`); toast('Код входа сброшен', 'ok'); lost.remove(); } return; }
    const b = e.target.closest('[data-act=block]'); if (!b) return;
    const block = b.dataset.b === '1';
    modal({
      title: block ? 'Заблокировать аккаунт' : 'Разблокировать аккаунт',
      html: `<p class="muted small mb12">${block ? 'Пользователь не сможет войти, все его сеансы будут завершены. Данные сохранятся.' : 'Пользователь снова сможет войти.'}</p>${block ? `<form class="form" novalidate>${field({ name: 'reason', label: 'Причина (для журнала)', area: true, rows: 2, maxlength: 300 })}</form>` : ''}`,
      buttons: [{ label: 'Отмена', cls: 'ghost' }, { label: block ? 'Заблокировать' : 'Разблокировать', cls: block ? 'danger' : 'primary', onClick: async ({ body }) => {
        await post(`/api/admin/users/${b.dataset.id}/block`, { blocked: block, reason: block ? readForm(body).reason : '' }); toast(block ? 'Аккаунт заблокирован' : 'Аккаунт разблокирован', 'ok'); load(el.querySelector('#q').value.trim());
      } }],
    });
  });
  load();
}

// ---- Нормативы и пороги оценок --------------------------------------------------------------------------------
const mmss = (v) => `${Math.floor(v / 60)}:${String(Math.round(v % 60)).padStart(2, '0')}`;

async function norms(el, alive) {
  const d = await get('/api/admin/norms');
  if (!alive()) return;
  const unitHint = (e) => (e.input === 'mmss' ? 'в секундах' : e.unit);
  el.innerHTML = `<div class="alert info mb12">${icon('info', 18)}<span>Укажите значения из <b>действующих</b> приказов МВД РК. Оценка линейная: значение «0%» даёт 0 баллов, значение «100%» — максимум. Изменения применяются ко всем результатам, в том числе уже сохранённым.</span></div>
    <form id="nf" class="form" novalidate>
      <div class="card"><h3>Нормативы</h3>${d.exercises.map(e => `<div class="mt12" data-field="${e.id}"><div class="row between"><b>${esc(e.title)}</b><span class="tiny muted">${e.lowerBetter ? 'чем меньше, тем лучше' : 'чем больше, тем лучше'} · ${unitHint(e)}</span></div>
        <div class="grid2 mt8"><div class="fgroup"><label for="norm-${e.id}-best">100% (отлично)</label><div class="inp"><input id="norm-${e.id}-best" name="${e.id}__best" type="number" step="0.1" min="0" value="${e.best}" inputmode="decimal"></div></div>
        <div class="fgroup"><label for="norm-${e.id}-worst">0% (не сдан)</label><div class="inp"><input id="norm-${e.id}-worst" name="${e.id}__worst" type="number" step="0.1" min="0" value="${e.worst}" inputmode="decimal"></div></div></div>
        ${e.input === 'mmss' ? `<div class="tiny dim mt8" data-prev="${e.id}">100% = ${mmss(e.best)}, 0% = ${mmss(e.worst)}</div>` : ''}<div class="ferr hidden"></div></div>`).join('')}</div>
      <div class="card mt12" data-field="thresholds"><h3>Пороги оценок, %</h3><div class="grid3 mt8">
        <div class="fgroup"><label for="threshold-excellent">Отлично от</label><div class="inp"><input id="threshold-excellent" name="excellent" type="number" min="1" max="100" value="${d.thresholds.excellent}"></div></div>
        <div class="fgroup"><label for="threshold-good">Хорошо от</label><div class="inp"><input id="threshold-good" name="good" type="number" min="1" max="100" value="${d.thresholds.good}"></div></div>
        <div class="fgroup"><label for="threshold-sat">Удовлетворительно от</label><div class="inp"><input id="threshold-sat" name="sat" type="number" min="1" max="100" value="${d.thresholds.sat}"></div></div></div><div class="ferr hidden"></div></div>
      <div class="row mt12"><button class="btn ghost grow" type="button" data-act="reset">Сбросить на учебные</button><button class="btn primary grow" type="submit">Сохранить</button></div>
    </form>`;
  const form = el.querySelector('#nf');
  form.addEventListener('input', (e) => {
    const m = e.target.name?.match(/^(.+)__(best|worst)$/); if (!m) return;
    const prev = el.querySelector(`[data-prev="${m[1]}"]`);
    if (prev) prev.textContent = `100% = ${mmss(Number(form[`${m[1]}__best`].value) || 0)}, 0% = ${mmss(Number(form[`${m[1]}__worst`].value) || 0)}`;
    form.querySelectorAll('.ferr').forEach(x => x.classList.add('hidden'));
  });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const v = readForm(form), norms = {};
    for (const x of d.exercises) norms[x.id] = { best: Number(v[`${x.id}__best`]), worst: Number(v[`${x.id}__worst`]) };
    await withLoading(form.querySelector('button[type=submit]'), async () => {
      try { await put('/api/admin/norms', { norms, thresholds: { excellent: Number(v.excellent), good: Number(v.good), sat: Number(v.sat) } }); toast('Нормативы сохранены', 'ok'); }
      catch (err) {
        const g = err.field && form.querySelector(`[data-field="${err.field}"]`);
        if (g) { const er = g.querySelector('.ferr'); er.textContent = err.message; er.classList.remove('hidden'); g.scrollIntoView({ block: 'center', behavior: 'smooth' }); } else toast(err.message, 'err');
      }
    });
  });
  actions(el, { reset: async () => { if (await confirmDialog('Вернуть учебные значения нормативов и порогов?', { okLabel: 'Сбросить' })) { await post('/api/admin/norms/reset'); toast('Значения сброшены', 'ok'); norms(el, alive); } } });
}

// ---- Подразделения ----------------------------------------------------------------------------------------------
async function deps(el, alive) {
  const { items } = await get('/api/admin/departments');
  if (!alive()) return;
  el.innerHTML = `<div class="row between wrap mb12"><span class="small muted">Подразделений: ${items.length}</span><button class="btn primary sm" data-act="new">${icon('plus', 16)} Добавить подразделение</button></div>
    ${items.length ? `<div class="work-frame work-register" role="list" aria-label="Подразделения">${items.map(d => `<div class="work-register-row department-entry" role="listitem">
      <div class="registry-identity"><h3>${esc(d.name)}</h3><p>${d.leaders.length ? 'Руководитель: ' + esc(d.leaders.join(', ')) : 'Руководитель не назначен'}</p><p>${d.parent ? 'Подчиняется: ' + esc(d.parent) : 'Верхний уровень'}${d.children.length ? ` · нижестоящих: ${d.children.length}` : ''}</p></div>
      <dl class="registry-values" aria-label="Численность"><div><dt>Штат по плану</dt><dd>${d.staff_plan}</dd></div><div><dt>Сотрудников</dt><dd>${d.employees}</dd></div></dl>
      <div class="registry-actions"><button class="btn sm ghost" data-act="edit" data-id="${d.id}" aria-label="Изменить подразделение ${esc(d.name)}">${icon('pencil', 16)} Изменить</button><button class="btn sm icon danger" data-act="rm" data-id="${d.id}" aria-label="Удалить подразделение ${esc(d.name)}">${icon('trash-2', 16)}</button></div>
    </div>`).join('')}</div>` : `<div class="work-frame">${empty('building-2', 'Подразделений пока нет. Добавьте их, чтобы сотрудники могли выбрать подразделение при регистрации.')}</div>`}`;
  const form = (d) => modal({
    title: d ? 'Изменить подразделение' : 'Новое подразделение',
    html: `<form class="form" novalidate>${field({ name: 'name', label: 'Название', value: d?.name || '', maxlength: 160 })}${field({ name: 'staff_plan', label: 'Штатная численность', type: 'number', value: d?.staff_plan ?? 0, min: 0, inputmode: 'numeric' })}${field({ name: 'parent_id', label: 'Подчиняется (вышестоящее подразделение)', options: items.filter(x => !d || x.id !== d.id).map(x => ({ value: x.id, label: x.name })), placeholder: 'Верхний уровень', value: d?.parent_id ?? '' })}<p class="tiny dim">Руководитель видит всех сотрудников своего подразделения и всех нижестоящих, а также их руководителей.</p>${d ? '<p class="tiny dim">При переименовании название обновится у всех сотрудников и в аналитике.</p>' : ''}</form>`,
    buttons: [{ label: 'Отмена', cls: 'ghost' }, { label: 'Сохранить', cls: 'primary', onClick: async ({ body }) => {
      const v = readForm(body);
      try { if (d) await patchReq(`/api/admin/departments/${d.id}`, v); else await post('/api/admin/departments', v); }
      catch (e) { if (e.field) { const g = body.querySelector(`[data-field="${e.field}"]`); g?.querySelector('.inp')?.classList.add('err'); const er = g?.querySelector('.ferr'); if (er) { er.textContent = e.message; er.classList.remove('hidden'); } return false; } throw e; }
      toast('Сохранено', 'ok'); deps(el, alive);
    } }],
  });
  actions(el, {
    new: () => form(null),
    edit: (b) => form(items.find(x => x.id === Number(b.dataset.id))),
    rm: async (b) => { if (await confirmDialog('Удалить подразделение?', { okLabel: 'Удалить', danger: true })) { try { await delReq(`/api/admin/departments/${b.dataset.id}`); toast('Удалено', 'ok'); deps(el, alive); } catch (e) { toast(e.message, 'err'); } } },
  });
}

// ---- Журнал действий ----------------------------------------------------------------------------------------------
const ACTIONS = {
  setup: 'Первичная настройка',
  'document.share': 'Документ передан кадровой службе',
  'document.access': 'Кадровая служба открыла файл',
  'document.revoke': 'Доступ к документу отозван',
  'verify.request': 'Подана заявка на статус',
  'verify.withdraw': 'Заявка на статус отозвана',
  'verify.approve': 'Статус подтверждён',
  'verify.reject': 'Статус отклонён',
  'user.role': 'Смена статуса',
  'user.department': 'Смена подразделения',
  'user.block': 'Блокировка',
  'user.unblock': 'Разблокировка',
  'user.2fa_reset': 'Сброс кода входа',
  'profile.update': 'Данные профиля изменены',
  'privacy.update': 'Настройки приватности изменены',
  'request.approve': 'Служебная заявка одобрена',
  'request.reject': 'Служебная заявка отклонена',
  'interview.evaluate': 'Собеседование оценено',
  'credit.approve': 'Результат зачтён',
  'credit.reject': 'Результат отклонён',
  'vacancy.application': 'Статус отклика на вакансию изменён',
  'norms.update': 'Нормативы изменены',
  'norms.reset': 'Нормативы сброшены',
  'department.create': 'Подразделение создано',
  'department.update': 'Подразделение изменено',
  'department.delete': 'Подразделение удалено',
  'announcement.create': 'Объявление опубликовано',
  'announcement.delete': 'Объявление удалено',
};
async function auditTab(el, alive) {
  el.innerHTML = `<form class="card tight mb12">
    <div class="grid2">${field({ name: 'q', label: 'Кто выполнил действие или кого оно касается', type: 'search', placeholder: 'Введите имя или фамилию', maxlength: 80 })}
      ${field({ name: 'action', label: 'Действие', placeholder: 'Все действия', options: Object.entries(ACTIONS).map(([value, label]) => ({ value, label })) })}</div>
    <button class="btn sm mt8" type="submit">${icon('search', 15)} Показать</button>
  </form><div class="card tight" data-audit-items>${skeleton(3)}</div>
  <button class="btn sm mt12 hidden" type="button" data-audit-more>Загрузить ещё</button>`;
  const form = el.querySelector('form');
  const list = el.querySelector('[data-audit-items]');
  const more = el.querySelector('[data-audit-more]');
  let filters = new URLSearchParams();
  let nextBefore = null;
  let request = 0;
  const time = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'short', timeStyle: 'medium' });
  const load = async (append = false) => {
    const current = ++request;
    const query = new URLSearchParams(filters);
    if (append) query.set('before', String(nextBefore));
    else list.innerHTML = skeleton(3);
    more.disabled = true;
    if (!append) more.classList.add('hidden');
    try {
      const { items, next_before } = await get(`/api/admin/audit?${query}`);
      if (!alive() || !el.isConnected || current !== request) return;
      const rows = items.map(a => `<div class="li" style="align-items:flex-start">
        <span class="role-badge" style="width:36px;height:36px">${icon('scroll-text', 16)}</span>
        <div class="grow" style="min-width:0;overflow-wrap:anywhere"><b>${esc(ACTIONS[a.action] || a.action)}</b>
          <div class="small muted">${esc(a.target)}${a.target_user_id ? ` · ID ${a.target_user_id}` : ''}</div>
          ${a.detail ? `<div class="small muted">${esc(a.detail)}</div>` : ''}
          <div class="tiny dim">${esc(a.actor_name)}${a.actor_id ? ` · ID ${a.actor_id}` : ''} · ${esc(time.format(new Date(a.created_at)))}</div>
        </div></div>`).join('');
      if (append) list.insertAdjacentHTML('beforeend', rows);
      else list.innerHTML = rows || empty('scroll-text', 'Записей по выбранным условиям нет');
      nextBefore = next_before;
      more.classList.toggle('hidden', !nextBefore);
    } catch (err) {
      if (!alive() || !el.isConnected || current !== request) return;
      if (!append) list.innerHTML = `<div class="small muted">${esc(err.message)}</div>`;
      else toast(err.message, 'err');
    } finally {
      if (current === request) more.disabled = false;
    }
  };
  form.addEventListener('submit', e => {
    e.preventDefault();
    filters = new URLSearchParams(new FormData(form));
    load();
  });
  more.addEventListener('click', () => { if (nextBefore) load(true); });
  await load();
}

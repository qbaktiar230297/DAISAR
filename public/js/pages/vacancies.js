// Вакансии: открытый список с поиском и фильтрами, карточка, отклики и размещение.
// Список и карточки видны без входа; отклик и размещение — после входа.
import { get, post, patch, del } from '../api.js';
import { state } from '../state.js';
import { icon, esc, pageHeader, actions, modal, toast, empty, field, readForm, clearErrors, showFieldError, confirmDialog, fmtDate, timeAgo, plural, debounce, avatar, art } from '../ui.js';

const nf = new Intl.NumberFormat('ru-RU');
export const salaryText = (v) => {
  const a = v.salary_from, b = v.salary_to;
  if (a && b) return a === b ? `${nf.format(a)} ₸` : `${nf.format(a)} – ${nf.format(b)} ₸`;
  if (a) return `от ${nf.format(a)} ₸`;
  if (b) return `до ${nf.format(b)} ₸`;
  return 'Зарплата не указана';
};
const lines = (t) => String(t || '').split('\n').map(x => x.trim()).filter(Boolean);
const ul = (t) => { const l = lines(t); return l.length ? `<ul class="vac-ul">${l.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''; };
/** Снимок по категории вакансии. */
const LOOK = { it: 'lock', ops: 'cuffs', investigation: 'loupe', patrol: 'employee', legal: 'gavel', hr: 'people', edu: 'course', medical: 'medkit', finance: 'chart', logistics: 'box', other: 'briefcase' };
const look = v => LOOK[v.category] ?? LOOK.other;
const APP_CLASS = { new: '', viewed: 'blue', invited: 'green', rejected: 'red' };
const vacancyMeta = (v) => [v.city, v.employment_label, v.experience_label, v.category_label]
  .filter(Boolean).map(value => `<span>${esc(value)}</span>`).join('<span class="work-meta-separator" aria-hidden="true">·</span>');

/** Оболочка для гостей (без входа): верхняя полоса с кнопкой «Войти». Для вошедших — обычная страница внутри приложения. */
function shell(ctx, inner, wide = true) {
  if (!ctx.anon) return `<div class="page work-page vacancy-page ${wide ? 'wide' : ''}">${inner}</div>`;
  return `<div class="as-gate as-public"><div class="as-gate-in"><header class="as-gate-top"><a class="as-brand" href="#/start" aria-label="DAISAR, на главную"><img src="/img/brand.webp" alt="" width="42" height="42"><span>DAISAR</span></a>
    <span class="as-gate-links"><a class="btn" href="#/start">Выбрать статус</a><a class="btn primary" href="#/login" data-return>Войти</a></span></header>
    <main class="page work-page vacancy-page ${wide ? 'wide' : ''}">${inner}</main></div></div>`;
}
const rememberReturn = (root) => root.querySelectorAll('[data-return]').forEach(a => a.addEventListener('click', () => { try { sessionStorage.setItem('arlan_return', location.hash.slice(1)); } catch { /* */ } }));

// =====================================================================================
// Список
// =====================================================================================
export async function list(ctx) {
  const { root, alive } = ctx;
  const st = { q: '', city: '', organization: '', category: '', employment: '', experience: '', salary_min: '', sort: 'new' };
  let meta = null, facets = null, total = 0, items = [], canPost = false, loading = false;

  const sel = (name, label, opts, value) => `<div class="fgroup"><label for="vf-${name}">${label}</label><div class="inp sel"><select id="vf-${name}" data-f="${name}"><option value="">Любой</option>${opts.map(([v, l]) => `<option value="${esc(v)}" ${String(v) === String(value) ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></div></div>`;
  const card = (v) => `<a class="as-vac" href="#/vacancies/${v.id}">
    <span class="as-vac-top"><span class="as-vac-pay">${salaryText(v)}</span>${art(look(v))}</span>
    <strong>${esc(v.title)}</strong><span class="as-vac-org">${esc(v.organization)}${v.department ? `, ${esc(v.department.charAt(0).toLowerCase() + v.department.slice(1))}` : ''}</span>
    <span class="as-study-meta">${[v.city, v.employment_label, v.experience_label].filter(Boolean).map(x => `<span>${esc(x)}</span>`).join('')}</span>
    <span class="as-vac-foot">${timeAgo(v.created_at)}${v.applied ? '<b>Вы откликнулись</b>' : ''}${v.mine ? '<b>Ваша вакансия</b>' : ''}</span></a>`;

  const q = () => { const p = new URLSearchParams(); for (const [k, v] of Object.entries(st)) if (v) p.set(k, v); return p; };
  async function load(append = false) {
    if (loading) return; loading = true;
    const p = q(); p.set('limit', '20'); p.set('offset', append ? String(items.length) : '0');
    try {
      const r = await get(`/api/vacancies?${p}`);
      if (!alive()) return;
      meta = r.meta; facets = r.facets; total = r.total; canPost = r.can_post; items = append ? items.concat(r.items) : r.items;
      paint();
    } catch (e) { toast(e.message, 'err'); } finally { loading = false; }
  }

  function paint() {
    const f = root.querySelector('#filters');
    if (f && !f.dataset.ready) {
      f.dataset.ready = '1';
      f.innerHTML = sel('category', 'Категория', facets.categories.map(c => [c.value, `${c.label} (${c.n})`]), st.category) + sel('city', 'Город', facets.cities.map(c => [c.value, `${c.value} (${c.n})`]), st.city)
        + sel('organization', 'Организация', facets.organizations.map(c => [c.value, `${c.value} (${c.n})`]), st.organization)
        + sel('employment', 'Тип занятости', Object.entries(meta.employment), st.employment) + sel('experience', 'Опыт работы', Object.entries(meta.experience), st.experience)
        + `<div class="fgroup"><label for="vf-salary-min">Зарплата от, ₸</label><div class="inp"><input id="vf-salary-min" data-f="salary_min" type="number" inputmode="numeric" min="0" step="50000" placeholder="например, 400000" value="${esc(st.salary_min)}"></div></div>`
        + `<button class="btn ghost block" data-act="reset">Сбросить фильтры</button>`;
    }
    const active = ['city', 'organization', 'category', 'employment', 'experience', 'salary_min'].filter(k => st[k]).length;
    root.querySelectorAll('[data-filter-count]').forEach(el => { el.textContent = active ? String(active) : ''; });
    const narrowed = ['q', 'city', 'organization', 'category', 'employment', 'experience', 'salary_min'].some(key => st[key]);
    root.querySelector('#count').textContent = total ? `${total} ${plural(total, 'вакансия', 'вакансии', 'вакансий')}` : narrowed ? 'Вакансий не найдено' : 'Открытых вакансий пока нет';
    root.querySelector('#results').innerHTML = items.length ? items.map(card).join('') + (items.length < total ? `<button class="btn ghost block" data-act="more">Показать ещё (${total - items.length})</button>` : '')
      : `<div class="card">${narrowed ? empty('briefcase', 'По вашему запросу вакансий нет. Измените поиск или сбросьте фильтры.', '<button class="btn primary mt12" data-act="reset">Сбросить фильтры</button>') : empty('briefcase', 'Новые вакансии появятся здесь, как только их опубликует кадровая служба.')}</div>`;
    root.querySelector('#postBtn')?.classList.toggle('hidden', !canPost);
  }

  root.innerHTML = shell(ctx, `<div class="vac-search-stage">${pageHeader({ title: 'Вакансии', sub: 'Работа в органах внутренних дел и подведомственных организациях',
    right: ctx.anon ? '' : `<a class="btn sm" href="#/vacancies/mine">Мои отклики</a><a class="btn sm primary hidden" id="postBtn" href="#/vacancies/new">Разместить</a>` })}
    <div class="vac-search"><div class="fgroup vac-search-field"><label for="q">Поиск вакансий</label><div class="inp">${icon('search', 16)}<input type="search" id="q" placeholder="Должность, организация, город" autocomplete="off"></div></div>
      <div class="fgroup vac-sort-field"><label for="sort">Сортировка</label><select id="sort" class="vac-sort"><option value="new">Сначала новые</option><option value="salary">По зарплате</option></select></div></div></div>
    <div class="vac-layout"><aside class="card vac-filters" id="fbox" aria-label="Фильтры вакансий"><h2 class="vac-filter-title">Фильтры <span class="vac-fn" data-filter-count></span></h2><button type="button" class="lbl vac-ft" data-act="ft" aria-controls="filters" aria-expanded="false">Фильтры <span class="vac-fn" data-filter-count></span>${icon('chevron-down', 16, 'vac-chev')}</button><div id="filters"></div></aside>
      <section class="vac-results" aria-labelledby="count"><h2 class="work-frame-head"><span role="status" id="count">Загрузка…</span></h2><div id="results" class="vac-results-grid"></div></section></div>`);
  rememberReturn(root);

  root.addEventListener('input', debounce((e) => { if (e.target.id === 'q') { st.q = e.target.value.trim(); load(); } else if (e.target.dataset?.f === 'salary_min') { st.salary_min = e.target.value; load(); } }, 300));
  root.addEventListener('change', (e) => { if (e.target.id === 'sort') { st.sort = e.target.value; load(); } else if (e.target.dataset?.f && e.target.tagName === 'SELECT') { st[e.target.dataset.f] = e.target.value; load(); } });
  actions(root, {
    ft: (b) => { const box = root.querySelector('#fbox'); box.classList.toggle('open'); b.setAttribute('aria-expanded', box.classList.contains('open')); },
    more: () => load(true),
    reset: () => { Object.assign(st, { q: '', city: '', organization: '', category: '', employment: '', experience: '', salary_min: '', sort: 'new' }); root.querySelector('#q').value = ''; root.querySelector('#sort').value = 'new'; root.querySelector('#filters').dataset.ready = ''; load(); },
  });
  await load();
}

// =====================================================================================
// Карточка вакансии
// =====================================================================================
export async function detail(ctx) {
  const { root, params, alive } = ctx;
  let r;
  try { r = await get(`/api/vacancies/${params.id}`); } catch (e) {
    root.innerHTML = shell(ctx, `${pageHeader({ title: 'Вакансия', back: '#/vacancies' })}<div class="card">${empty('briefcase', esc(e.message || 'Вакансия не найдена'), '<a class="btn primary mt12" href="#/vacancies">К списку вакансий</a>')}</div>`);
    rememberReturn(root); return;
  }
  if (!alive()) return;
  let v = r.item;
  const section = (t, body) => (body ? `<div class="vac-sec"><h4>${t}</h4>${body}</div>` : '');

  const draw = () => {
    const closedNote = !v.open ? `<div class="alert info mb12">${icon('info', 18)}<span>${v.status === 'closed' ? 'Приём откликов закрыт.' : 'Срок приёма откликов истёк.'}</span></div>` : '';
    const applyBlock = ctx.anon
      ? `<a class="btn primary block" href="#/login" data-return>${icon('log-in', 16)} Войти, чтобы откликнуться</a><div class="tiny muted mt8">Нет аккаунта? Выберите статус и зарегистрируйтесь.</div>`
      : v.mine ? `<div class="muted small">Это ваша вакансия.</div>`
        : v.applied ? `<div class="chip green mb12">${icon('check', 12)} Вы откликнулись</div><button class="btn ghost block" data-act="withdraw">Отозвать отклик</button>`
          : v.open ? `<button class="btn primary block lg" data-act="apply">${icon('send', 16)} Откликнуться</button><div class="tiny muted mt8">Работодатель увидит ваш профиль и контакты.</div>` : '';
    const contacts = [v.contact_name && `<div>${icon('user', 14)} ${esc(v.contact_name)}</div>`, v.contact_phone && `<div>${icon('phone', 14)} <a href="tel:${esc(v.contact_phone.replace(/[^+\d]/g, ''))}">${esc(v.contact_phone)}</a></div>`, v.contact_email && `<div>${icon('mail', 14)} <a href="mailto:${esc(v.contact_email)}">${esc(v.contact_email)}</a></div>`].filter(Boolean).join('');
    root.innerHTML = shell(ctx, `${pageHeader({ title: v.title, sub: `${v.organization}${v.department ? ', ' + v.department : ''}`, back: '#/vacancies', picture: look(v) })}
      <div class="vac-detail" aria-label="О вакансии"><div class="card vac-body">
        ${closedNote}<div class="vac-sal lg">${salaryText(v)}</div>
        <div class="work-meta mb12">${vacancyMeta(v)}${v.positions > 1 ? `<span class="work-meta-separator" aria-hidden="true">·</span><span>Мест: ${v.positions}</span>` : ''}</div>
        ${v.summary ? `<p class="vac-lead">${esc(v.summary)}</p>` : ''}
        ${section('Обязанности', ul(v.duties))}${section('Требования', ul(v.requirements) + (v.education ? `<p class="small muted">Образование: ${esc(v.education)}</p>` : ''))}${section('Условия', ul(v.conditions))}</div>
      <aside class="vac-aside"><div class="card vac-apply-card">${applyBlock}</div>
        <div class="card small"><div class="vac-fact"><span class="muted">Организация</span><b>${esc(v.organization)}</b></div>${v.department ? `<div class="vac-fact"><span class="muted">Подразделение</span><b>${esc(v.department)}</b></div>` : ''}
          <div class="vac-fact"><span class="muted">Опубликовано</span><b>${fmtDate(v.created_at)}</b></div>${v.deadline ? `<div class="vac-fact"><span class="muted">Приём до</span><b>${fmtDate(v.deadline)}</b></div>` : ''}<div class="vac-fact"><span class="muted">Просмотров</span><b>${v.views}</b></div></div>
        ${contacts ? `<div class="card small vac-contacts"><div class="lbl">Контакты</div>${contacts}</div>` : ''}
        ${v.mine ? `<div class="card"><div class="lbl">Управление</div><div class="col gap8 mt8"><a class="btn block" href="#/vacancies/${v.id}/applications">${icon('users', 16)} Отклики (${v.applications ?? 0})</a><a class="btn ghost block" href="#/vacancies/${v.id}/edit">${icon('pencil', 16)} Изменить</a>
          <button class="btn ghost block" data-act="toggle">${v.status === 'open' ? 'Закрыть приём' : 'Открыть снова'}</button><button class="btn danger block" data-act="remove">${icon('trash-2', 16)} Удалить</button></div></div>` : ''}</aside></div>
      ${r.similar.length ? `<div class="sect-title"><span>Похожие вакансии</span></div><div class="desk-2">${r.similar.map(x => `<a class="card link" href="#/vacancies/${x.id}"><b>${esc(x.title)}</b><div class="muted small">${esc(x.organization)}${x.city ? ' · ' + esc(x.city) : ''}</div><div class="vac-sal mt8">${salaryText(x)}</div></a>`).join('')}</div>` : ''}`);
    rememberReturn(root);
  };
  draw();

  actions(root, {
    apply: () => modal({
      title: `Отклик: ${v.title}`,
      html: `<form class="form" novalidate>${field({ name: 'message', label: 'Сопроводительное сообщение (необязательно)', area: true, rows: 5, maxlength: 1500, placeholder: 'Коротко о себе и почему вам подходит эта работа' })}
        <p class="tiny muted">${icon('info', 12)} Работодатель увидит ваш профиль (ФИО, статус, образование) и контакты: телефон и e-mail из профиля.</p></form>`,
      buttons: [{ label: 'Отмена', cls: 'ghost' }, { label: 'Отправить отклик', cls: 'primary', onClick: async ({ body }) => {
        await post(`/api/vacancies/${v.id}/apply`, { message: readForm(body).message });
        v = { ...v, applied: true }; toast('Отклик отправлен', 'ok'); draw();
      } }],
    }),
    withdraw: async () => { if (!(await confirmDialog('Работодатель больше не увидит ваш отклик.', { title: 'Отозвать отклик?', okLabel: 'Отозвать' }))) return; await del(`/api/vacancies/${v.id}/apply`); v = { ...v, applied: false }; toast('Отклик отозван', 'ok'); draw(); },
    toggle: async () => { const res = await patch(`/api/vacancies/${v.id}`, { status: v.status === 'open' ? 'closed' : 'open' }); v = { ...v, ...res.item }; toast(v.status === 'open' ? 'Вакансия открыта' : 'Приём закрыт', 'ok'); draw(); },
    remove: async () => { if (!(await confirmDialog('Вакансия и все отклики будут удалены.', { title: 'Удалить вакансию?', okLabel: 'Удалить', danger: true }))) return; await del(`/api/vacancies/${v.id}`); toast('Вакансия удалена', 'ok'); location.hash = '#/vacancies/mine'; },
  });
}

// =====================================================================================
// Размещение и редактирование
// =====================================================================================
export async function form({ root, params, alive }) {
  const meta = await get('/api/vacancies/meta');
  if (!alive()) return;
  if (!meta.can_post) { root.innerHTML = `<div class="page">${pageHeader({ title: 'Размещение вакансии', back: '#/vacancies' })}<div class="card">${empty('shield-check', 'Размещать вакансии могут кадровая служба и подтверждённые руководители.', '<a class="btn primary mt12" href="#/vacancies">К вакансиям</a>')}</div></div>`; return; }
  let v = null;
  if (params.id) { try { v = (await get(`/api/vacancies/${params.id}`)).item; } catch { location.hash = '#/vacancies/mine'; return; } if (!v.mine) { location.hash = `#/vacancies/${params.id}`; return; } }
  const opt = (o) => Object.entries(o).map(([value, label]) => ({ value, label }));
  const val = (k, d = '') => v?.[k] ?? d;
  root.innerHTML = `<div class="page wide work-page vacancy-page">${pageHeader({ title: v ? 'Изменить вакансию' : 'Новая вакансия', sub: 'Вакансию увидят все посетители', back: v ? `#/vacancies/${v.id}` : '#/vacancies/mine' })}
    <form class="card vac-form" novalidate id="vf">
      <div class="vf-grid">${field({ name: 'title', label: 'Должность', value: val('title'), maxlength: 140, icon: 'briefcase' })}${field({ name: 'organization', label: 'Организация', value: val('organization', meta.org), maxlength: 160, icon: 'building-2' })}
        ${field({ name: 'department', label: 'Подразделение', value: val('department', v ? '' : meta.department), maxlength: 160 })}${field({ name: 'city', label: 'Город', value: val('city'), maxlength: 80, icon: 'map-pin' })}
        ${field({ name: 'category', label: 'Категория', options: opt(meta.categories), value: val('category', 'other'), placeholder: 'Категория' })}${field({ name: 'employment', label: 'Тип занятости', options: opt(meta.employment), value: val('employment', 'full') })}
        ${field({ name: 'experience', label: 'Опыт работы', options: opt(meta.experience), value: val('experience', 'none') })}${field({ name: 'positions', label: 'Количество мест', type: 'number', value: val('positions', 1), min: 1, inputmode: 'numeric' })}
        ${field({ name: 'salary_from', label: 'Зарплата от, ₸', type: 'number', value: val('salary_from', ''), min: 0, inputmode: 'numeric' })}${field({ name: 'salary_to', label: 'Зарплата до, ₸', type: 'number', value: val('salary_to', ''), min: 0, inputmode: 'numeric' })}
        ${field({ name: 'education', label: 'Образование', value: val('education'), maxlength: 160 })}${field({ name: 'deadline', label: 'Приём откликов до', type: 'date', value: val('deadline', '') })}</div>
      ${field({ name: 'summary', label: 'Кратко о вакансии', area: true, rows: 2, maxlength: 400, value: val('summary') })}
      ${field({ name: 'duties', label: 'Обязанности (каждая с новой строки)', area: true, rows: 5, maxlength: 4000, value: val('duties') })}
      ${field({ name: 'requirements', label: 'Требования (каждое с новой строки)', area: true, rows: 5, maxlength: 4000, value: val('requirements') })}
      ${field({ name: 'conditions', label: 'Условия (каждое с новой строки)', area: true, rows: 4, maxlength: 4000, value: val('conditions') })}
      <div class="lbl mt12">Контакты для кандидатов</div>
      <div class="vf-grid">${field({ name: 'contact_name', label: 'Контактное лицо', value: val('contact_name'), maxlength: 120 })}${field({ name: 'contact_phone', label: 'Телефон', value: val('contact_phone'), maxlength: 40, icon: 'phone' })}${field({ name: 'contact_email', label: 'E-mail', value: val('contact_email'), maxlength: 120, icon: 'mail' })}</div>
      <div class="row mt16" style="gap:10px"><button class="btn primary grow" type="submit">${v ? 'Сохранить' : 'Опубликовать'}</button><a class="btn ghost" href="${v ? `#/vacancies/${v.id}` : '#/vacancies/mine'}">Отмена</a></div></form></div>`;
  const f = root.querySelector('#vf');
  f.addEventListener('submit', async (e) => {
    e.preventDefault(); clearErrors(f);
    const body = readForm(f);
    const btn = f.querySelector('button[type=submit]'); btn.disabled = true;
    try {
      const r = v ? await patch(`/api/vacancies/${v.id}`, body) : await post('/api/vacancies', body);
      toast(v ? 'Сохранено' : 'Вакансия опубликована', 'ok'); location.hash = `#/vacancies/${r.item.id}`;
    } catch (err) { if (!(err.field && showFieldError(f, err.field, err.message))) toast(err.message, 'err'); btn.disabled = false; }
  });
}

// =====================================================================================
// Мои отклики и мои вакансии
// =====================================================================================
export async function mine({ root, alive, query }) {
  const [apps, posted] = await Promise.all([get('/api/vacancies/my/applications'), get('/api/vacancies/my/posted')]);
  if (!alive()) return;
  let tab = query?.tab === 'posted' && posted.can_post ? 'posted' : 'apps';
  const draw = () => {
    const body = tab === 'apps'
      ? (apps.items.length ? `<div class="col">${apps.items.map(a => `<a class="card link row" href="#/vacancies/${a.vacancy_id}">${art('briefcase', 'as-row-pic')}<div class="grow" style="min-width:0"><b class="ellipsis" style="display:block">${esc(a.title)}</b><div class="muted small ellipsis">${esc(a.organization)}${a.city ? ' · ' + esc(a.city) : ''}</div><div class="tiny muted">Отклик от ${fmtDate(a.created_at)}${a.vacancy_open ? '' : ' · вакансия закрыта'}</div></div><span class="chip ${APP_CLASS[a.status]}">${esc(a.status_label)}</span></a>`).join('')}</div>`
        : `<div class="card">${empty('file-check', 'Откликов пока нет. Найдите подходящую вакансию.', '<a class="btn primary mt12" href="#/vacancies">Смотреть вакансии</a>')}</div>`)
      : (posted.items.length ? `<div class="col">${posted.items.map(x => `<div class="card"><a class="row" href="#/vacancies/${x.id}" style="color:inherit">${art(look(x), 'as-row-pic')}<div class="grow" style="min-width:0"><b class="ellipsis" style="display:block">${esc(x.title)}</b><div class="muted small ellipsis">${esc(x.organization)}${x.city ? ' · ' + esc(x.city) : ''}</div></div><span class="chip ${x.open ? 'green' : ''}">${x.open ? 'Открыта' : 'Закрыта'}</span></a>
        <div class="row mt12" style="gap:8px"><a class="btn sm grow" href="#/vacancies/${x.id}/applications">${icon('users', 14)} Отклики: ${x.applications ?? 0}</a><a class="btn sm ghost" href="#/vacancies/${x.id}/edit">${icon('pencil', 14)}</a><span class="tiny muted" style="align-self:center">${x.views} просм.</span></div></div>`).join('')}</div>`
        : `<div class="card">${empty('briefcase', 'Вы пока не размещали вакансий.', '<a class="btn primary mt12" href="#/vacancies/new">Разместить вакансию</a>')}</div>`);
    root.innerHTML = `<div class="page wide work-page vacancy-page">${pageHeader({ title: 'Мои вакансии и отклики', back: '#/vacancies', right: posted.can_post ? `<a class="btn sm primary" href="#/vacancies/new">${icon('plus', 16)} Разместить</a>` : '' })}
      ${posted.can_post ? `<div class="seg mb12"><button class="${tab === 'apps' ? 'on' : ''}" data-act="tab" data-t="apps">Мои отклики (${apps.items.length})</button><button class="${tab === 'posted' ? 'on' : ''}" data-act="tab" data-t="posted">Мои вакансии (${posted.items.length})</button></div>` : ''}${body}</div>`;
  };
  draw();
  actions(root, { tab: (b) => { tab = b.dataset.t; draw(); } });
}

export async function applications({ root, params, alive }) {
  let r;
  try { r = await get(`/api/vacancies/${params.id}/applications`); } catch (e) { root.innerHTML = `<div class="page">${pageHeader({ title: 'Отклики', back: '#/vacancies/mine' })}<div class="card">${empty('shield-check', esc(e.message))}</div></div>`; return; }
  if (!alive()) return;
  const draw = () => {
    root.innerHTML = `<div class="page wide work-page vacancy-page">${pageHeader({ title: 'Отклики', sub: r.vacancy.title, back: `#/vacancies/${r.vacancy.id}` })}
      ${r.items.length ? `<div class="col">${r.items.map(a => `<div class="card"><div class="row" style="align-items:flex-start"><a href="#/u/${a.user.id}" style="color:inherit" class="row grow">${avatar(a.user, 'lg')}<div class="grow" style="min-width:0"><b>${esc(a.user.full_name)}</b><div class="small muted">${esc(a.user.rank || '')}${a.user.position ? ' · ' + esc(a.user.position) : ''}</div>
        <div class="tiny muted">${[a.user.education, a.user.specialty].filter(Boolean).map(esc).join(', ')}</div></div></a><span class="chip ${APP_CLASS[a.status]}">${esc(a.status_label)}</span></div>
        ${a.message ? `<p class="mt12 vac-msg">${esc(a.message)}</p>` : ''}
        <div class="small mt12 vac-contacts">${a.user.phone ? `<span>${icon('phone', 13)} ${esc(a.user.phone)}</span>` : ''}${a.user.email ? `<span>${icon('mail', 13)} ${esc(a.user.email)}</span>` : ''}<span class="muted">${timeAgo(a.created_at)}</span></div>
        <div class="row mt12" style="gap:8px"><button class="btn sm grow ${a.status === 'invited' ? 'primary' : ''}" data-act="st" data-id="${a.id}" data-s="invited">${icon('check', 14)} Пригласить</button><button class="btn sm ghost" data-act="st" data-id="${a.id}" data-s="viewed">Просмотрен</button><button class="btn sm danger" data-act="st" data-id="${a.id}" data-s="rejected">Отклонить</button><a class="btn sm ghost" href="#/messages/${a.user.id}">${icon('message-square', 14)}</a></div></div>`).join('')}</div>`
        : `<div class="card">${empty('users', 'Откликов пока нет')}</div>`}</div>`;
  };
  draw();
  actions(root, { st: async (b) => { await patch(`/api/vacancies/applications/${b.dataset.id}`, { status: b.dataset.s }); const a = r.items.find(x => x.id === Number(b.dataset.id)); a.status = b.dataset.s; a.status_label = { new: 'Новый', viewed: 'Просмотрен', invited: 'Приглашён', rejected: 'Отклонён' }[b.dataset.s]; toast('Статус обновлён', 'ok'); draw(); } });
}

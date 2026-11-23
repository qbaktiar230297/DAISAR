import { get, post, del, uploadRaw } from '../api.js';
import { state } from '../state.js';
import { toolCard } from '../work-tools.js';
import {
  icon, esc, avatar, pageHeader, empty, actions, modal, field, readForm, clearErrors, showFieldError, bindClearOnInput, toast, confirmDialog, uploadZone,
  fmtDate, timeAgo, today, withLoading, AWARD_ONE, AWARD_ICON,
} from '../ui.js';
import { awardThumb, openAwardViewer } from '../components.js';

const TABS = [['/community', 'Лента'], ['/news', 'Объявления'], ['/events', 'Мероприятия'], ['/info', 'Полезное'], ['/archive', 'Архив']];
const tabs = (cur) => `<div class="seg mb12">${TABS.map(([h, l]) => `<button class="${h === cur ? 'on' : ''}" data-act="go" data-h="${h}">${l}</button>`).join('')}</div>`;
const goTab = (b) => { location.hash = '#' + b.dataset.h; };

// ---------------------------------------------------------------------------------------------
export async function posts({ root, alive }) {
  const { posts: list } = await get('/api/posts');
  if (!alive()) return;
  root.innerHTML = `<div class="page">${pageHeader({ title: 'Сообщество', sub: 'Делитесь опытом и новостями', right: `<button class="btn primary sm" data-act="new">${icon('plus', 16)} Пост</button>` })}${tabs('/community')}
    <section class="workflow-section workflow-inline"><h2>Подготовка материалов</h2><div class="workflow-grid">${toolCard('blur')}</div></section>
    <div class="col">${list.length ? list.map(p => `<article class="card post">
      <div class="row"><a href="#/u/${p.author.id}">${avatar(p.author)}</a><a class="grow" href="#/u/${p.author.id}" style="color:inherit"><b>${esc(p.author.full_name)}</b><div class="tiny muted">${esc(p.author.rank || '')} · ${timeAgo(p.created_at)}</div></a>${p.can_delete ? `<button class="btn sm icon ghost" data-act="rm" data-id="${p.id}" aria-label="Удалить">${icon('trash-2', 16)}</button>` : ''}</div>
      <p class="mt12" style="white-space:pre-wrap;overflow-wrap:anywhere">${esc(p.body)}</p>${p.image_url ? `<img class="pimg" src="${esc(p.image_url)}" alt="" loading="lazy">` : ''}
      <div class="row mt12"><button class="btn sm ${p.liked ? 'primary' : ''}" data-act="like" data-id="${p.id}">${icon('thumbs-up', 16)} <span>${p.likes}</span></button><button class="btn sm" data-act="comments" data-id="${p.id}">${icon('message-circle', 16)} <span data-cc="${p.id}">${p.comments}</span></button></div><div class="cbox hidden mt12" id="cb${p.id}"></div></article>`).join('') : `<div class="card">${empty('message-circle', 'Здесь пока тихо. Напишите первую публикацию!')}</div>`}</div></div>`;
  let zone;
  actions(root, {
    go: goTab,
    new: () => modal({
      title: 'Новая публикация',
      html: `<form class="form" novalidate>${field({ name: 'body', placeholder: 'Что нового?', area: true, rows: 5, maxlength: 1500 })}<div data-zone></div></form>`,
      buttons: [{ label: 'Отмена', cls: 'ghost' }, { label: 'Опубликовать', cls: 'primary', onClick: async ({ body }) => {
        clearErrors(body); const v = readForm(body);
        if (v.body.trim().length < 2) { showFieldError(body, 'body', 'Напишите текст'); return false; }
        const payload = { body: v.body };
        if (zone.getFile()) payload.file_id = (await uploadRaw(zone.getFile(), 'post')).id;
        await post('/api/posts', payload); toast('Опубликовано', 'ok'); posts({ root, alive });
      } }],
      onMount: ({ body }) => { bindClearOnInput(body); zone = uploadZone(body.querySelector('[data-zone]'), { accept: 'image/*', label: 'Добавить фото', hint: 'необязательно' }); },
    }),
    comments: async (b) => {
      const box = root.querySelector(`#cb${b.dataset.id}`);
      if (!box.classList.contains('hidden')) { box.classList.add('hidden'); return; }
      box.classList.remove('hidden'); box.innerHTML = '<div class="skel" style="height:44px"></div>';
      await drawComments(box, b.dataset.id, root);
    },
    like: async (b) => { const r = await post(`/api/posts/${b.dataset.id}/like`); b.classList.toggle('primary', r.liked); b.querySelector('span').textContent = r.likes; },
    rm: async (b) => { if (await confirmDialog('Удалить публикацию?', { okLabel: 'Удалить', danger: true })) { await del(`/api/posts/${b.dataset.id}`); posts({ root, alive }); } },
  });
}

// ---------------------------------------------------------------------------------------------
export async function events({ root, alive }) {
  const { events: list } = await get('/api/events');
  if (!alive()) return;
  const can = ['leader', 'veteran'].includes(state.me.role) || state.me.is_admin;
  root.innerHTML = `<div class="page">${pageHeader({ title: 'Мероприятия', sub: 'Встречи, спартакиады, обучение', right: can ? `<button class="btn primary sm" data-act="new">${icon('plus', 16)}</button>` : '' })}${tabs('/events')}
    <section class="workflow-section workflow-inline"><h2>Проверка площадки</h2><div class="workflow-grid">${toolCard('room')}</div></section>
    <div class="desk-2">${list.length ? list.map(e => { const d = new Date(e.date + 'T00:00:00'); const past = e.date < today(); return `<div class="card" style="margin-bottom:12px;${past ? 'opacity:.6' : ''}"><div class="row" style="align-items:flex-start">
      <div style="width:56px;flex:none;text-align:center;border-radius:14px;padding:8px 0;background:rgba(47,123,255,.16);border:1px solid rgba(47,123,255,.4)"><div style="font-size:22px;font-weight:700;line-height:1">${d.getDate()}</div><div class="tiny muted">${d.toLocaleDateString('ru-RU', { month: 'short' })}</div></div>
      <div class="grow"><b style="line-height:1.3">${esc(e.title)}</b><div class="small muted mt8">${esc(e.description)}</div><div class="tiny muted mt8">${icon('map-pin', 12)} ${esc(e.place)}</div></div>${e.can_delete ? `<button class="btn sm icon ghost" data-act="del" data-id="${e.id}" aria-label="Удалить мероприятие">${icon('trash-2', 16)}</button>` : ''}</div>
      <div class="row between mt12"><span class="tiny muted">${icon('users', 12)} Участников: <b data-n="${e.id}">${e.signups}</b></span><button class="btn sm ${e.joined ? '' : 'primary'}" data-act="join" data-id="${e.id}" ${past ? 'disabled' : ''}>${e.joined ? `${icon('check', 14)} Вы записаны` : 'Записаться'}</button></div>${e.can_delete && e.place ? `<a class="btn sm mt12" href="#/events/occupancy?room=${encodeURIComponent(e.place)}">${icon('users', 16)} Посчитать людей в зале</a>` : ''}</div>`; }).join('') : `<div class="card">${empty('calendar', 'Мероприятий пока нет')}</div>`}</div></div>`;
  actions(root, {
    go: goTab,
    del: async (b) => { if (await confirmDialog('Удалить мероприятие?', { okLabel: 'Удалить', danger: true })) { await del(`/api/events/${b.dataset.id}`); events({ root, alive }); } },
    join: async (b) => { const r = await post(`/api/events/${b.dataset.id}/signup`); b.className = `btn sm ${r.event.joined ? '' : 'primary'}`; b.innerHTML = r.event.joined ? `${icon('check', 14)} Вы записаны` : 'Записаться'; root.querySelector(`[data-n="${b.dataset.id}"]`).textContent = r.event.signups; toast(r.event.joined ? 'Вы записаны на мероприятие' : 'Запись отменена', 'ok'); },
    new: () => modal({
      title: 'Новое мероприятие',
      html: `<form class="form" novalidate>${field({ name: 'title', label: 'Название', maxlength: 160 })}${field({ name: 'date', label: 'Дата', type: 'date', min: today() })}${field({ name: 'place', label: 'Место', maxlength: 160 })}${field({ name: 'description', label: 'Описание', area: true, rows: 3, maxlength: 1000 })}</form>`,
      buttons: [{ label: 'Отмена', cls: 'ghost' }, { label: 'Создать', cls: 'primary', onClick: async ({ body }) => {
        clearErrors(body); const v = readForm(body);
        try { await post('/api/events', v); } catch (e) { if (e.field && showFieldError(body, e.field, e.message)) return false; throw e; }
        toast('Мероприятие создано', 'ok'); events({ root, alive });
      } }],
      onMount: ({ body }) => bindClearOnInput(body),
    }),
  });
}

// ---------------------------------------------------------------------------------------------
export async function info({ root, alive }) {
  const { items } = await get('/api/info');
  if (!alive()) return;
  root.innerHTML = `<div class="page">${pageHeader({ title: 'Полезная информация', sub: 'Для ветеранов и сотрудников' })}${tabs('/info')}
    <div class="desk-2">${items.map(i => `<div class="card" style="margin-bottom:12px"><div class="row"><span class="tic" style="width:48px;height:48px;border-radius:14px;display:grid;place-items:center;background:rgba(245,154,67,.16);color:var(--orange);flex:none">${icon(i.icon, 26)}</span><h3>${esc(i.title)}</h3></div><p class="muted mt12" style="line-height:1.5">${esc(i.text)}</p></div>`).join('')}</div>
    <div class="alert info mt16">${icon('info', 18)}<span>Материалы носят справочный характер. Актуальные условия и перечни уточняйте в уполномоченных органах.</span></div></div>`;
  actions(root, { go: goTab });
}

// ---------------------------------------------------------------------------------------------
export async function archive({ root, alive }) {
  const me = state.me;
  const [{ awards }, prof] = await Promise.all([get('/api/awards'), get(`/api/users/${me.id}`)]);
  if (!alive()) return;
  const p = prof.user.profile;
  const items = [
    ...(p.service_start ? [{ date: p.service_start, title: 'Начало службы', text: p.unit || '', ic: 'flag' }] : []),
    ...awards.map(a => ({ date: a.date || a.created_at.slice(0, 10), title: a.title, text: `${AWARD_ONE[a.type]}${a.issuer ? ' · ' + a.issuer : ''}`, ic: AWARD_ICON[a.type], award: a })),
    ...(p.retire_date ? [{ date: p.retire_date, title: 'Выход в отставку', text: p.prev_service || me.rank, ic: 'flag-triangle-right' }] : []),
  ].sort((a, b) => (a.date < b.date ? 1 : -1));
  root.innerHTML = `<div class="page">${pageHeader({ title: 'Архив достижений', sub: me.full_name })}${tabs('/archive')}
    ${items.length ? `<div class="timeline">${items.map((it, i) => `<div class="tl-item"><div class="tiny" style="color:var(--gold);font-weight:700">${fmtDate(it.date)}</div>
      <button class="card tight mt8" ${it.award ? `data-act="open" data-i="${i}"` : ''} style="width:100%;text-align:left;cursor:${it.award ? 'pointer' : 'default'}"><div class="row">${it.award ? awardThumb(it.award).replace('class="thumb', 'style="width:56px;height:56px;flex:none" class="thumb') : `<span class="tic" style="width:56px;height:56px;border-radius:16px;display:grid;place-items:center;background:rgba(242,184,75,.14);color:var(--gold);flex:none">${icon(it.ic, 26)}</span>`}
        <div class="grow"><b>${esc(it.title)}</b><div class="small muted">${esc(it.text)}</div></div></div></button></div>`).join('')}</div>` : `<div class="card">${empty('scroll-text', 'Архив пуст. Добавьте награды и данные о службе в профиле.')}<div class="center"><a class="btn primary" href="#/awards">Добавить награду</a></div></div>`}</div>`;
  actions(root, { go: goTab, open: (b) => { const it = items[Number(b.dataset.i)]; openAwardViewer(it.award, { canEdit: true, onChange: () => archive({ root, alive }) }); } });
}

async function drawComments(box, postId, root) {
  const { comments } = await get(`/api/posts/${postId}/comments`);
  box.innerHTML = `${comments.map(c => `<div class="row" style="align-items:flex-start;margin-bottom:10px">${avatar(c.author, 'sm')}<div class="grow" style="min-width:0;background:rgba(255,255,255,.05);border-radius:14px;padding:8px 12px"><div class="row between"><b class="small">${esc(c.author.full_name)}</b><span class="tiny dim">${timeAgo(c.created_at)}</span></div><div class="small" style="white-space:pre-wrap;overflow-wrap:anywhere">${esc(c.body)}</div></div>${c.can_delete ? `<button class="btn sm icon ghost" data-cdel="${c.id}" aria-label="Удалить комментарий" style="min-height:28px;width:28px">${icon('x', 14)}</button>` : ''}</div>`).join('') || '<div class="tiny dim mb8">Комментариев пока нет</div>'}
    <form class="row" data-cf><div class="inp grow" style="min-height:40px"><input name="body" placeholder="Комментарий…" maxlength="800" autocomplete="off" aria-label="Комментарий"></div><button class="btn primary sm icon" type="submit" aria-label="Отправить">${icon('send', 16)}</button></form>`;
  const counter = root.querySelector(`[data-cc="${postId}"]`);
  box.querySelector('[data-cf]').addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = e.target.body; const body = input.value.trim(); if (!body) return;
    try { const r = await post(`/api/posts/${postId}/comments`, { body }); counter.textContent = r.count; await drawComments(box, postId, root); } catch (err) { toast(err.message, 'err'); }
  });
  box.querySelectorAll('[data-cdel]').forEach(b => b.addEventListener('click', async () => {
    try { const r = await del(`/api/posts/${postId}/comments/${b.dataset.cdel}`); counter.textContent = r.count; await drawComments(box, postId, root); } catch (err) { toast(err.message, 'err'); }
  }));
}

import { get, post, del, uploadRaw } from '../api.js';
import { state } from '../state.js';
import { communityTabs } from '../nav.js';
import { toolCard } from '../work-tools.js';
import { icon, esc, avatar, pageHeader, empty, actions, modal, field, readForm, clearErrors, showFieldError, bindClearOnInput, toast, confirmDialog, uploadZone, fmtDate, timeAgo, today, AWARD_ONE, art, artFor, dateTile, picTabs, glyph } from '../ui.js';
import { awardThumb, openAwardViewer } from '../components.js';

const tabs = current => picTabs(communityTabs(current, state.me.role), 'Сообщество');

// ---------------------------------------------------------------------------------------------
export async function posts({ root, alive }) {
  const { posts: list } = await get('/api/posts');
  if (!alive()) return;
  root.innerHTML = `<div class="page workspace-secondary community-page">${pageHeader({ title: 'Сообщество', sub: 'Публикации сотрудников и ветеранов', right: `<button class="btn primary sm" data-act="new">${icon('plus', 16)} Публикация</button>` })}${tabs('/community')}
    <div class="as-split as-feed">
    <div class="as-posts">${list.length ? list.map(p => `<article class="as-card as-post">
      <div class="row"><a class="grow community-author registry-identity" href="#/u/${p.author.id}">${avatar(p.author)}<span><strong>${esc(p.author.full_name)}</strong><span>${p.author.rank ? `${esc(p.author.rank)} · ` : ''}${timeAgo(p.created_at)}</span></span></a>${p.can_delete ? `<button class="btn sm icon ghost" data-act="rm" data-id="${p.id}" aria-label="Удалить публикацию">${icon('trash-2', 16)}</button>` : ''}</div>
      <p class="community-post-body">${esc(p.body)}</p>${p.image_url ? `<img class="pimg" src="${esc(p.image_url)}" alt="" loading="lazy">` : ''}
      <div class="registry-actions community-post-actions"><button class="btn sm ghost" data-act="like" data-id="${p.id}" aria-pressed="${Boolean(p.liked)}">${icon('thumbs-up', 16)}<span class="sr">Отметки «Нравится»</span><span data-like-count>${p.likes}</span></button><button class="btn sm ghost" data-act="comments" data-id="${p.id}" aria-controls="cb${p.id}" aria-expanded="false">${icon('message-circle', 16)}<span class="sr">Комментарии</span><span data-cc="${p.id}">${p.comments}</span></button></div><div class="cbox hidden mt12" id="cb${p.id}"></div></article>`).join('') : `<div class="card">${empty('message-circle', 'Публикаций пока нет')}</div>`}</div>
    <aside class="as-side">${toolCard('blur')}</aside>
    </div></div>`;
  let zone;
  actions(root, {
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
      const opening = box.classList.contains('hidden');
      b.setAttribute('aria-expanded', opening);
      if (!opening) { box.classList.add('hidden'); return; }
      box.classList.remove('hidden'); box.innerHTML = '<div class="skel" style="height:44px"></div>';
      await drawComments(box, b.dataset.id, root);
    },
    like: async (b) => { const r = await post(`/api/posts/${b.dataset.id}/like`); b.setAttribute('aria-pressed', Boolean(r.liked)); b.querySelector('[data-like-count]').textContent = r.likes; },
    rm: async (b) => { if (await confirmDialog('Удалить публикацию?', { okLabel: 'Удалить', danger: true })) { await del(`/api/posts/${b.dataset.id}`); posts({ root, alive }); } },
  });
}

// ---------------------------------------------------------------------------------------------
export async function events({ root, alive }) {
  const { events: list } = await get('/api/events');
  if (!alive()) return;
  const can = ['leader', 'veteran'].includes(state.me.role) || state.me.is_admin;
  root.innerHTML = `<div class="page workspace-secondary community-page">${pageHeader({ title: 'Мероприятия', sub: 'Встречи, спартакиады, обучение', right: can ? `<button class="btn primary sm" data-act="new">${icon('plus', 16)} Создать мероприятие</button>` : '' })}${tabs('/events')}
    <div class="as-split as-feed"><div class="as-posts">${list.length ? list.map(e => { const past = e.date < today(); return `<article class="as-card as-event ${past ? 'is-past' : ''}">
      ${dateTile(e.date, false)}
      <div class="registry-identity"><h3>${esc(e.title)}</h3>${e.description ? `<p>${esc(e.description)}</p>` : ''}${e.place ? `<p>${esc(e.place)}</p>` : ''}<p>Участников: <strong data-n="${e.id}">${e.signups}</strong><span data-joined="${e.id}" ${e.joined ? '' : 'hidden'}> · Вы записаны</span>${past ? ' · Запись закрыта' : ''}</p></div>
      <div class="registry-actions"><button class="btn sm ${e.joined ? 'ghost' : ''}" data-act="join" data-id="${e.id}" ${past ? 'disabled' : ''}>${e.joined ? 'Отменить запись' : 'Записаться'}</button>${e.can_delete && e.place ? `<a class="btn sm ghost" href="#/events/occupancy?room=${encodeURIComponent(e.place)}">Посчитать людей в зале</a>` : ''}${e.can_delete ? `<button class="btn sm icon ghost" data-act="del" data-id="${e.id}" aria-label="Удалить мероприятие ${esc(e.title)}">${icon('trash-2', 16)}</button>` : ''}</div>
    </article>`; }).join('') : `<div class="card">${empty('calendar', 'Мероприятий пока нет')}</div>`}</div>
    <aside class="as-side">${toolCard('room')}</aside></div></div>`;
  actions(root, {
    del: async (b) => { if (await confirmDialog('Удалить мероприятие?', { okLabel: 'Удалить', danger: true })) { await del(`/api/events/${b.dataset.id}`); events({ root, alive }); } },
    join: async (b) => { const r = await post(`/api/events/${b.dataset.id}/signup`); b.classList.toggle('ghost', Boolean(r.event.joined)); b.textContent = r.event.joined ? 'Отменить запись' : 'Записаться'; root.querySelector(`[data-n="${b.dataset.id}"]`).textContent = r.event.signups; root.querySelector(`[data-joined="${b.dataset.id}"]`).hidden = !r.event.joined; toast(r.event.joined ? 'Вы записаны на мероприятие' : 'Запись отменена', 'ok'); },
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
  root.innerHTML = `<div class="page workspace-secondary community-page">${pageHeader({ title: 'Полезная информация', sub: 'Для ветеранов и сотрудников' })}${tabs('/info')}
    <div class="as-studies">${items.map(i => `<article class="as-study">${art(artFor(i.icon, 'question'))}<div class="as-study-copy"><strong>${esc(i.title)}</strong><small>${esc(i.text)}</small></div></article>`).join('')}</div>
    <div class="alert info mt16">${icon('info', 18)}<span>Материалы носят справочный характер. Актуальные условия и перечни уточняйте в уполномоченных органах.</span></div></div>`;
  actions(root, {});
}

// ---------------------------------------------------------------------------------------------
export async function archive({ root, alive }) {
  const me = state.me;
  const [{ awards }, prof] = await Promise.all([get('/api/awards'), get(`/api/users/${me.id}`)]);
  if (!alive()) return;
  const p = prof.user.profile;
  const items = [
    ...(p.service_start ? [{ date: p.service_start, title: 'Начало службы', text: p.unit || '', picture: 'badge' }] : []),
    ...awards.map(a => ({ date: a.date || a.created_at.slice(0, 10), title: a.title, text: `${AWARD_ONE[a.type]}${a.issuer ? ' · ' + a.issuer : ''}`, award: a })),
    ...(p.retire_date ? [{ date: p.retire_date, title: 'Выход в отставку', text: p.prev_service || me.rank, picture: 'veteran' }] : []),
  ].sort((a, b) => (a.date < b.date ? 1 : -1));
  root.innerHTML = `<div class="page workspace-secondary community-page">${pageHeader({ title: 'Архив достижений', sub: me.full_name })}${tabs('/archive')}
    ${items.length ? `<div class="timeline">${items.map((it, i) => `<div class="tl-item"><div class="small muted">${fmtDate(it.date)}</div>
      <button class="card tight mt8" ${it.award ? `data-act="open" data-i="${i}"` : ''} style="width:100%;text-align:left;cursor:${it.award ? 'pointer' : 'default'}"><div class="row">${it.award ? awardThumb(it.award) : `<div class="thumb">${glyph(it.picture, 'award-glyph', 40)}</div>`}
        <div class="grow"><b>${esc(it.title)}</b><div class="small muted">${esc(it.text)}</div></div></div></button></div>`).join('')}</div>` : `<div class="card">${empty('scroll-text', 'Архив пуст. Добавьте награды и данные о службе в профиле.')}<div class="center"><a class="btn primary" href="#/awards">Добавить награду</a></div></div>`}</div>`;
  actions(root, { open: (b) => { const it = items[Number(b.dataset.i)]; openAwardViewer(it.award, { canEdit: true, onChange: () => archive({ root, alive }) }); } });
}

async function drawComments(box, postId, root) {
  const { comments } = await get(`/api/posts/${postId}/comments`);
  box.innerHTML = `${comments.map(c => `<div class="row" style="align-items:flex-start;margin-bottom:10px">${avatar(c.author, 'sm')}<div class="grow" style="min-width:0;background:var(--sky-50);border-radius:16px;padding:10px 14px"><div class="row between"><b class="small">${esc(c.author.full_name)}</b><span class="tiny dim">${timeAgo(c.created_at)}</span></div><div class="small" style="white-space:pre-wrap;overflow-wrap:anywhere">${esc(c.body)}</div></div>${c.can_delete ? `<button class="btn sm icon ghost" data-cdel="${c.id}" aria-label="Удалить комментарий" style="min-height:28px;width:28px">${icon('x', 14)}</button>` : ''}</div>`).join('') || '<div class="tiny dim mb8">Комментариев пока нет</div>'}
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

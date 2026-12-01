import { get, post, del } from '../api.js';
import { state } from '../state.js';
import {
  icon, esc, avatar, pageHeader, empty, actions, modal, field, chk, readForm, clearErrors, showFieldError, bindClearOnInput, toast, confirmDialog, timeAgo,
} from '../ui.js';

export const announcementHTML = (a, canDelete) => `<article class="card news ${a.pinned ? 'pinned' : ''}">
  <div class="row" style="align-items:flex-start"><span class="news-ic">${icon(a.pinned ? 'megaphone' : 'newspaper', 22)}</span>
    <div class="grow" style="min-width:0"><div class="row between" style="align-items:flex-start"><b style="line-height:1.3">${esc(a.title)}</b>${canDelete ? `<button class="btn sm icon ghost" data-act="rm" data-id="${a.id}" aria-label="Удалить объявление" style="min-height:30px;width:30px">${icon('trash-2', 15)}</button>` : ''}</div>
      ${a.body ? `<p class="small mt8 muted" style="white-space:pre-wrap;overflow-wrap:anywhere">${esc(a.body)}</p>` : ''}
      <div class="work-meta mt8">${a.pinned ? '<span>Закреплено</span><span class="work-meta-separator" aria-hidden="true">·</span>' : ''}<span>${a.department ? esc(a.department) : 'Для всех'}</span><span class="work-meta-separator" aria-hidden="true">·</span><span>${a.author ? esc(a.author.full_name) + ' · ' : ''}${timeAgo(a.created_at)}</span></div></div></div></article>`;

export async function newsStrip() {
  try {
    const { items } = await get('/api/announcements?limit=3');
    if (!items.length) return '';
    return `<div class="sect-title"><span>Объявления</span><a href="#/news">Все</a></div><div class="col">${items.map(a => announcementHTML(a, false)).join('')}</div>`;
  } catch { return ''; }
}

export async function render({ root, alive }) {
  const { items, can_post } = await get('/api/announcements');
  if (!alive()) return;
  root.innerHTML = `<div class="page workspace-secondary community-page">${pageHeader({ title: 'Объявления', sub: 'Новости и распоряжения', right: can_post ? `<button class="btn primary sm" data-act="new">${icon('plus', 16)} Создать</button>` : '' })}
    <div class="seg mb12"><button data-act="go" data-h="/community">Лента</button><button class="on">Объявления</button><button data-act="go" data-h="/events">Мероприятия</button><button data-act="go" data-h="/info">Полезное</button></div>
    <div class="col">${items.length ? items.map(a => announcementHTML(a, state.me.is_admin || a.author?.id === state.me.id)).join('') : `<div class="card">${empty('megaphone', can_post ? 'Объявлений пока нет. Создайте первое.' : 'Объявлений пока нет')}</div>`}</div></div>`;
  actions(root, {
    go: (b) => { location.hash = '#' + b.dataset.h; },
    rm: async (b) => { if (await confirmDialog('Удалить объявление?', { okLabel: 'Удалить', danger: true })) { await del(`/api/announcements/${b.dataset.id}`); render({ root, alive }); } },
    new: async () => {
      let depts = [];
      if (state.me.is_admin) { try { depts = (await get('/api/departments')).departments; } catch { /* */ } }
      modal({
        title: 'Новое объявление',
        html: `<form class="form" novalidate>${field({ name: 'title', label: 'Заголовок', maxlength: 160 })}${field({ name: 'body', label: 'Текст', area: true, rows: 5, maxlength: 3000 })}
          ${state.me.is_admin ? `${field({ name: 'department', label: 'Кому', options: [{ value: '', label: 'Всем пользователям' }, ...depts.map(d => ({ value: d, label: d }))], value: '' })}${chk('pinned', 'Закрепить вверху', false)}` : `<div class="small muted">Объявление увидят сотрудники вашего подразделения: ${esc(state.me.department)}</div>`}</form>`,
        buttons: [{ label: 'Отмена', cls: 'ghost' }, { label: 'Опубликовать', cls: 'primary', onClick: async ({ body }) => {
          clearErrors(body); const v = readForm(body);
          if (v.title.trim().length < 3) { showFieldError(body, 'title', 'Укажите заголовок'); return false; }
          try { await post('/api/announcements', v); } catch (e) { if (e.field && showFieldError(body, e.field, e.message)) return false; throw e; }
          toast('Объявление опубликовано, сотрудники уведомлены', 'ok'); render({ root, alive });
        } }],
        onMount: ({ body }) => bindClearOnInput(body),
      });
    },
  });
}

import { get, post } from '../api.js';
import { state, go, refreshCounters } from '../state.js';
import { icon, esc, avatar, pageHeader, empty, actions, modal, timeAgo, fmtTime, fmtDate, debounce, toast, ROLE_RU, skeleton, glyph } from '../ui.js';

export async function render({ root, alive }) {
  const { threads } = await get('/api/messages/threads');
  if (!alive()) return;
  root.innerHTML = `<div class="page workspace-secondary message-page">${pageHeader({ title: 'Сообщения', right: `<button class="btn primary sm" data-act="new">${icon('plus', 16)} Написать</button>` })}
    <div class="as-split"><div class="as-threads">${threads.length ? threads.map(t => `<a class="as-row" href="#/messages/${t.peer.id}">${avatar(t.peer, 'lg')}
      <div class="grow" style="min-width:0"><div class="row between"><b class="ellipsis">${esc(t.peer.full_name)}</b><span class="tiny dim nowrap">${timeAgo(t.last.created_at)}</span></div>
      <div class="row between"><span class="ellipsis small ${t.unread ? '' : 'muted'}" style="${t.unread ? 'font-weight:600' : ''}">${t.last.mine ? 'Вы: ' : ''}${esc(t.last.body)}</span>${t.unread ? `<span class="badge-dot">${t.unread}</span>` : ''}</div></div></a>`).join('')
      : empty('message-square', 'Диалогов пока нет', `<button class="btn primary" data-act="new">${icon('plus', 16)} Начать диалог</button>`)}</div>
    <aside class="as-card as-fill-sky as-invite">${glyph('chat', '', 30)}<h2>Напишите коллеге</h2><p>Найдите человека по имени, должности или отделу и начните разговор.</p><button class="btn" data-act="new">Выбрать получателя</button></aside></div></div>`;
  actions(root, { new: () => pickUser() });
}

export function pickUser() {
  const m = modal({
    title: 'Новое сообщение',
    html: `<div class="fgroup mb12"><label for="uq">Поиск получателя</label><div class="inp">${icon('search', 16)}<input type="search" id="uq" placeholder="Имя, логин или должность" autocomplete="off"></div></div><div id="ul">${skeleton(3, 56)}</div>`,
    onMount: ({ body, close }) => {
      const list = body.querySelector('#ul');
      const load = async (q = '') => {
        const { users } = await get(`/api/users?q=${encodeURIComponent(q)}`);
        const rows = users.filter(u => u.id !== state.me.id);
        list.innerHTML = rows.length ? rows.map(u => `<button class="li" data-u="${u.id}" style="width:100%;background:none;border:0;border-bottom:1px solid var(--line);color:inherit;text-align:left">${avatar(u)}<span class="grow"><b style="display:block">${esc(u.full_name)}</b><span class="tiny muted">${ROLE_RU[u.role]}${u.position ? ' · ' + esc(u.position) : ''}</span></span></button>`).join('') : empty('search', 'Никого не найдено');
      };
      body.querySelector('#uq').addEventListener('input', debounce((e) => load(e.target.value), 250));
      list.addEventListener('click', (e) => { const b = e.target.closest('[data-u]'); if (b) { close(); go(`#/messages/${b.dataset.u}`); } });
      load();
    },
  });
}

export async function chat({ root, params, alive }) {
  const peerId = Number(params.id);
  if (peerId === state.me.id) return go('#/messages');
  const r = await get(`/api/messages/with/${peerId}`);
  if (!alive()) return;
  let msgs = r.messages, last = msgs.length ? msgs[msgs.length - 1].id : 0, readUpto = r.read_upto || 0;
  const rc = (id) => { const read = id <= readUpto; return `<span class="rc ${read ? 'read' : ''}" data-rc="${id}" title="${read ? 'Прочитано' : 'Доставлено'}">${icon(read ? 'check-check' : 'check', 13)}</span>`; };
  const bubble = (m, prev, fresh = false) => {
    const newDay = !prev || fmtDate(prev.created_at) !== fmtDate(m.created_at);
    return `${newDay ? `<div class="center tiny dim" style="margin:6px 0">${fmtDate(m.created_at)}</div>` : ''}<div class="bubble ${m.mine ? 'me' : 'they'} ${fresh ? 'is-new' : ''}">${esc(m.body)}<time>${fmtTime(m.created_at)}${m.mine ? rc(m.id) : ''}</time></div>`;
  };
  root.innerHTML = `<div class="page workspace-secondary message-page conversation-page">
    ${pageHeader({ title: r.peer.full_name, sub: ROLE_RU[r.peer.role], back: '#/messages', right: `<a class="btn sm" href="#/u/${r.peer.id}">Профиль</a>` })}
    <div class="chat" id="chat" role="log" aria-label="История сообщений" aria-live="polite" tabindex="0">${msgs.length ? msgs.map((m, i) => bubble(m, msgs[i - 1])).join('') : empty('message-square', 'Сообщений пока нет. Напишите первым.')}</div>
    <form class="conversation-composer" id="cf" autocomplete="off"><label for="message-body" class="small">Сообщение</label><div class="assistant-compose-row"><div class="inp area"><textarea name="body" id="message-body" rows="1" maxlength="2000"></textarea></div><button class="btn primary" type="submit">Отправить</button></div></form></div>`;
  const box = root.querySelector('#chat'), form = root.querySelector('#cf'), ta = form.body;
  const scroll = () => { box.scrollTop = box.scrollHeight; };
  scroll();
  const append = (list) => {
    if (!list.length) return;
    const follow = list.some(m => m.mine) || box.scrollHeight - box.scrollTop - box.clientHeight < 48;
    const wasEmpty = !msgs.length; if (wasEmpty) box.innerHTML = '';
    list.forEach((m) => { box.insertAdjacentHTML('beforeend', bubble(m, msgs[msgs.length - 1], true)); msgs.push(m); last = m.id; });
    if (follow) scroll();
  };
  ta.addEventListener('input', () => { ta.style.height = 'auto'; ta.style.height = Math.min(120, ta.scrollHeight) + 'px'; });
  ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); form.requestSubmit(); } });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const body = ta.value.trim(); if (!body) return;
    ta.value = ''; ta.style.height = 'auto';
    try { const s = await post('/api/messages', { to: peerId, body }); append([s.message]); }
    catch (err) { ta.value = body; toast(err.message, 'err'); }
  });
  const poll = setInterval(async () => {
    if (!alive()) return clearInterval(poll);
    if (document.hidden) return;
    try {
      const n = await get(`/api/messages/with/${peerId}?after=${last}`);
      append(n.messages.filter(m => !m.mine));
      if (n.read_upto > readUpto) {
        readUpto = n.read_upto;
        box.querySelectorAll('[data-rc]').forEach((el) => { if (Number(el.dataset.rc) <= readUpto && !el.classList.contains('read')) { el.classList.add('read'); el.title = 'Прочитано'; el.innerHTML = icon('check-check', 13); } });
      }
      refreshCounters();
    } catch { /* */ }
  }, 5000);
}

import { get } from '../api.js';
import { board } from '../insignia.js';
import { icon, esc, avatar, pageHeader, empty, actions, debounce, ROLE_RU, toneAt } from '../ui.js';

const ROLE_TONE = { candidate: 'sun', employee: 'sky', leader: 'kant', veteran: 'sun' };

export async function render({ root }) {
  let q = '', role = '';
  root.innerHTML = `<div class="page workspace-secondary people-page">${pageHeader({ title: 'Люди', sub: 'Найдите коллегу, ветерана или наставника' })}
    <div class="as-filter">
      <div class="inp"><label class="sr" for="q">Поиск людей</label>${icon('search', 18)}<input type="search" id="q" placeholder="Имя, должность, отдел" autocomplete="off"></div>
      <div class="as-pills" id="rf" role="group" aria-label="Фильтр по ролям"><button type="button" aria-pressed="true" data-act="role" data-r="">Все</button>${Object.entries(ROLE_RU).map(([k, l]) => `<button type="button" aria-pressed="false" data-act="role" data-r="${k}">${l}</button>`).join('')}</div>
    </div>
    <div id="list" class="as-people"></div></div>`;
  const list = root.querySelector('#list');
  const load = async () => {
    const { users } = await get(`/api/users?q=${encodeURIComponent(q)}&role=${role}`);
    list.innerHTML = users.length ? users.map(u => `<a class="as-person" href="#/u/${u.id}"><span class="as-person-face">${avatar(u, 'xl')}${board(u.rank, { small: true })}</span>
      <span class="as-person-text"><strong>${esc(u.full_name)}</strong>${u.rank || u.position ? `<small>${[u.rank, u.position].filter(Boolean).map(esc).join(' · ')}</small>` : ''}</span>
      <span class="as-id-tags"><span class="tone-${ROLE_TONE[u.role] ?? toneAt(0)}">${ROLE_RU[u.role]}</span>${['employee', 'leader'].includes(u.role) && u.verified ? `<span class="is-ok">${icon('badge-check', 15)} Подтверждён</span>` : ''}</span></a>`).join('') : `<div class="card">${empty('users', 'Никого не найдено')}</div>`;
  };
  root.querySelector('#q').addEventListener('input', debounce((e) => { q = e.target.value.trim(); load(); }, 250));
  actions(root, { role: (b) => { role = b.dataset.r; root.querySelectorAll('#rf button').forEach(x => x.setAttribute('aria-pressed', x === b)); load(); } });
  load();
}

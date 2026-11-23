import { get } from '../api.js';
import { icon, esc, avatar, pageHeader, empty, actions, debounce, ROLE_RU } from '../ui.js';

export async function render({ root }) {
  let q = '', role = '';
  root.innerHTML = `<div class="page">${pageHeader({ title: 'Люди', sub: 'Найдите коллегу, ветерана или наставника' })}
    <div class="inp mb12">${icon('search', 18)}<input type="search" id="q" placeholder="Имя, логин, должность или подразделение" autocomplete="off"></div>
    <div class="seg mb12" id="rf"><button class="on" data-act="role" data-r="">Все</button>${Object.entries(ROLE_RU).map(([k, l]) => `<button data-act="role" data-r="${k}">${l}</button>`).join('')}</div>
    <div id="list" class="desk-2"></div></div>`;
  const list = root.querySelector('#list');
  const load = async () => {
    const { users } = await get(`/api/users?q=${encodeURIComponent(q)}&role=${role}`);
    list.innerHTML = users.length ? users.map(u => `<a class="card link row" href="#/u/${u.id}" style="margin-bottom:12px">${avatar(u, 'lg')}<div class="grow" style="min-width:0"><b class="ellipsis" style="display:block">${esc(u.full_name)}</b>
      <div class="small muted ellipsis">${esc(u.rank || ROLE_RU[u.role])}${u.position ? ' · ' + esc(u.position) : ''}</div><span class="chip ${u.role === 'leader' ? 'gold' : u.role === 'veteran' ? 'green' : 'blue'} mt8">${ROLE_RU[u.role]}</span>${['employee', 'leader'].includes(u.role) && u.verified ? ` <span class="chip green mt8">${icon('badge-check', 12)}</span>` : ''}</div>${icon('chevron-right', 20)}</a>`).join('') : `<div class="card" style="grid-column:1/-1">${empty('users', 'Никого не найдено')}</div>`;
  };
  root.querySelector('#q').addEventListener('input', debounce((e) => { q = e.target.value.trim(); load(); }, 250));
  actions(root, { role: (b) => { role = b.dataset.r; root.querySelectorAll('#rf button').forEach(x => x.classList.toggle('on', x === b)); load(); } });
  load();
}

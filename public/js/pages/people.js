import { get } from '../api.js';
import { icon, esc, avatar, pageHeader, empty, actions, debounce, ROLE_RU } from '../ui.js';

export async function render({ root }) {
  let q = '', role = '';
  root.innerHTML = `<div class="page workspace-secondary people-page">${pageHeader({ title: 'Люди', sub: 'Найдите коллегу, ветерана или наставника' })}
    <div class="work-layout">
      <div class="work-side">
        <div class="fgroup"><label for="q">Поиск людей</label><div class="inp">${icon('search', 16)}<input type="search" id="q" placeholder="Имя, должность, отдел" autocomplete="off"></div></div>
        <div class="work-nav" id="rf" role="group" aria-label="Фильтр по ролям"><button type="button" aria-current="true" data-act="role" data-r="">Все</button>${Object.entries(ROLE_RU).map(([k, l]) => `<button type="button" aria-current="false" data-act="role" data-r="${k}">${l}</button>`).join('')}</div>
      </div>
      <div id="list" class="people-results work-frame"></div>
    </div></div>`;
  const list = root.querySelector('#list');
  const load = async () => {
    const { users } = await get(`/api/users?q=${encodeURIComponent(q)}&role=${role}`);
    list.innerHTML = users.length ? users.map(u => `<a class="li people-row" href="#/u/${u.id}">${avatar(u, 'lg')}<div class="grow" style="min-width:0"><b class="ellipsis" style="display:block">${esc(u.full_name)}</b>
      ${u.rank || u.position ? `<div class="small muted">${[u.rank, u.position].filter(Boolean).map(esc).join(' · ')}</div>` : ''}<div class="work-meta mt4"><span>${ROLE_RU[u.role]}</span>${['employee', 'leader'].includes(u.role) && u.verified ? '<span class="work-meta-separator" aria-hidden="true">·</span><span>Подтверждён</span>' : ''}</div></div>${icon('chevron-right', 16)}</a>`).join('') : empty('users', 'Никого не найдено');
  };
  root.querySelector('#q').addEventListener('input', debounce((e) => { q = e.target.value.trim(); load(); }, 250));
  actions(root, { role: (b) => { role = b.dataset.r; root.querySelectorAll('#rf button').forEach(x => x.setAttribute('aria-current', x === b)); load(); } });
  load();
}

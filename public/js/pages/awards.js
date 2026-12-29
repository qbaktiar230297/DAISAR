import { toolCard } from '../work-tools.js';
import { get } from '../api.js';
import { state } from '../state.js';
import { icon, esc, pageHeader, empty, actions, AWARD_RU, AWARD_ICON } from '../ui.js';
import { awardCardHTML, openAwardForm, openAwardViewer } from '../components.js';

export async function render({ root, query, alive }) {
  const uid = query.user ? Number(query.user) : state.me.id;
  const isMe = uid === state.me.id;
  let type = ['medal', 'prize', 'badge', 'certificate'].includes(query.type) ? query.type : '';
  const r = await get(`/api/awards?user=${uid}`);
  if (!alive()) return;
  const all = r.awards;
  const back = isMe ? '#/profile' : `#/u/${uid}`;

  const draw = () => {
    const list = type ? all.filter(a => a.type === type) : all;
    const cnt = (t) => all.filter(a => a.type === t).length;
    root.innerHTML = `<div class="page workspace-secondary awards-page">${pageHeader({ title: isMe ? 'Награды и достижения' : 'Награды', sub: isMe ? '' : r.owner.full_name, back, right: isMe ? `<button class="btn primary sm" data-act="add">${icon('plus', 16)} Добавить</button>` : '' })}
      ${r.hidden ? `<div class="card locked">${icon('lock', 34)}<div>Пользователь скрыл свои награды</div></div>` : `
      <div class="seg" role="tablist"><button class="${!type ? 'on' : ''}" data-act="f" data-t="">Все · ${all.length}</button>${Object.entries(AWARD_RU).map(([k, l]) => `<button class="${type === k ? 'on' : ''}" data-act="f" data-t="${k}">${l} · ${cnt(k)}</button>`).join('')}</div>
      <div class="mt16">${list.length ? `<div class="awards-grid">${list.map(awardCardHTML).join('')}</div>` : `<div class="card">${empty(type ? AWARD_ICON[type] : 'medal', isMe ? 'Здесь пока пусто. Добавьте награду с фото и сканом документа.' : 'Наград пока нет', isMe ? `<button class="btn primary" data-act="add">${icon('plus', 18)} Добавить награду</button>` : '')}</div>`}</div>
      ${isMe ? `<section class="workflow-section"><h2 class="as-h2">Работа с фото наград</h2><div class="as-pics" data-count="2">${toolCard('award')}${toolCard('redact', '#/activity/docs/redact?from=awards')}</div></section>` : ''}`}
    </div>`;
  };
  draw();
  actions(root, {
    f: (el) => { type = el.dataset.t; history.replaceState(null, '', `#/awards?${new URLSearchParams({ ...(type ? { type } : {}), ...(isMe ? {} : { user: uid }) })}`); draw(); },
    add: () => openAwardForm({ type: type || 'medal', onSaved: () => render({ root, query: { type, user: query.user }, alive }) }),
    'open-award': (el) => {
      const a = all.find(x => x.id === Number(el.dataset.id));
      if (a) openAwardViewer(a, { canEdit: isMe, onChange: () => render({ root, query: { type, user: query.user }, alive }) });
    },
  });
}

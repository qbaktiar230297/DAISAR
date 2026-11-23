import { get } from '../api.js';
import { icon, esc, pageHeader, empty, actions } from '../ui.js';

const KIND = {
  task: ['Задача', 'list-checks', 'blue'], plan: ['Цель плана', 'folder-check', 'green'],
  event: ['Мероприятие', 'calendar', 'gold'], doc: ['Документ', 'file-text', 'red'],
};
const MONTHS = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];
const pad = (n) => String(n).padStart(2, '0');
const todayStr = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };

export async function render({ root, query, alive }) {
  const now = new Date();
  let month = /^\d{4}-\d{2}$/.test(query.m || '') ? query.m : `${now.getFullYear()}-${pad(now.getMonth() + 1)}`;
  let selected = query.d || (month === todayStr().slice(0, 7) ? todayStr() : `${month}-01`);

  const load = async () => {
    const { items } = await get(`/api/calendar?month=${month}`);
    if (!alive()) return;
    draw(items);
  };
  const draw = (items) => {
    const [y, m] = month.split('-').map(Number);
    const first = new Date(y, m - 1, 1), days = new Date(y, m, 0).getDate();
    const lead = (first.getDay() + 6) % 7; // понедельник — первый день
    const byDay = {};
    for (const it of items) (byDay[it.date] ||= []).push(it);
    const cells = [];
    for (let i = 0; i < lead; i++) cells.push('<span class="cal-cell pad"></span>');
    for (let d = 1; d <= days; d++) {
      const ds = `${month}-${pad(d)}`, list = byDay[ds] || [];
      const kinds = [...new Set(list.map(i => i.kind))];
      cells.push(`<button class="cal-cell ${ds === todayStr() ? 'today' : ''} ${ds === selected ? 'sel' : ''} ${list.length ? 'has' : ''}" data-act="day" data-d="${ds}" aria-label="${d} ${MONTHS[m - 1]}, событий: ${list.length}">
        <b>${d}</b><span class="dots">${kinds.map(k => `<i class="k-${k}"></i>`).join('')}</span></button>`);
    }
    const dayItems = byDay[selected] || [];
    const selDate = new Date(`${selected}T00:00:00`);
    const itemHTML = (it) => `<a class="li cal-item" href="${esc(it.link)}" style="color:inherit"><span class="cal-ic k-${it.kind}">${icon(KIND[it.kind][1], 18)}</span>
      <span class="grow" style="min-width:0"><span style="display:block;font-weight:600;${it.done ? 'text-decoration:line-through;color:var(--muted)' : ''}" class="ellipsis">${esc(it.title)}</span>
      <span class="tiny muted">${KIND[it.kind][0]}${it.place ? ' · ' + esc(it.place) : ''}${it.kind === 'event' ? (it.joined ? ' · вы записаны' : '') : ''}${it.high ? ' · высокий приоритет' : ''}</span></span>${icon('chevron-right', 16)}</a>`;
    const upcoming = items.filter(i => i.date >= todayStr() && !i.done).slice(0, 8);
    root.innerHTML = `<div class="page">${pageHeader({ title: 'Календарь', sub: 'Задачи, цели, мероприятия и сроки документов', back: '#/activity' })}
      <div class="desk-2">
        <div class="card cal">
          <div class="row between mb12"><button class="iconbtn" data-act="prev" aria-label="Предыдущий месяц">${icon('chevron-left', 20)}</button>
            <div class="center"><b style="font-family:var(--font-display);font-size:18px">${MONTHS[m - 1]} ${y}</b><div><button class="linkbtn tiny" data-act="today">Сегодня</button></div></div>
            <button class="iconbtn" data-act="next" aria-label="Следующий месяц">${icon('chevron-right', 20)}</button></div>
          <div class="cal-grid cal-head">${['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'].map(d => `<span>${d}</span>`).join('')}</div>
          <div class="cal-grid">${cells.join('')}</div>
          <div class="legend mt12 wrap">${Object.entries(KIND).map(([k, v]) => `<span><i class="k-${k}"></i>${v[0]}</span>`).join('')}</div>
        </div>
        <div>
          <div class="sect-title" style="margin-top:0"><span>${selDate.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', weekday: 'long' })}</span></div>
          <div class="card tight">${dayItems.length ? dayItems.map(itemHTML).join('') : empty('calendar', 'На этот день ничего не запланировано')}</div>
          <div class="sect-title"><span>Ближайшее в этом месяце</span></div>
          <div class="card tight">${upcoming.length ? upcoming.map(it => itemHTML({ ...it, title: `${it.date.slice(8)}.${it.date.slice(5, 7)} — ${it.title}` })).join('') : empty('circle-check', 'Ничего срочного')}</div>
        </div>
      </div></div>`;
    actions(root, {
      day: (b) => { selected = b.dataset.d; history.replaceState(null, '', `#/calendar?m=${month}&d=${selected}`); draw(items); },
      prev: () => shift(-1), next: () => shift(1),
      today: () => { month = todayStr().slice(0, 7); selected = todayStr(); load(); },
    });
  };
  const shift = (n) => {
    const [y, m] = month.split('-').map(Number);
    const d = new Date(y, m - 1 + n, 1);
    month = `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; selected = `${month}-01`;
    history.replaceState(null, '', `#/calendar?m=${month}`);
    load();
  };
  await load();
}

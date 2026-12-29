import { get } from '../api.js';
import { icon, esc, pageHeader, empty, actions, dateTile } from '../ui.js';

const KIND = {
  task: ['Задача', 'list-checks', 'blue'], plan: ['Цель плана', 'folder-check', 'green'],
  event: ['Мероприятие', 'calendar', 'gold'], doc: ['Документ', 'file-text', 'red'],
};
const MONTHS = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];
const pad = (n) => String(n).padStart(2, '0');
const dayFormat = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long' });
const todayStr = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };

export async function render({ root, query, alive }) {
  const now = new Date();
  let month = /^\d{4}-\d{2}$/.test(query.m || '') ? query.m : `${now.getFullYear()}-${pad(now.getMonth() + 1)}`;
  let selected = query.d || (month === todayStr().slice(0, 7) ? todayStr() : `${month}-01`);

  const load = async (focusSelector) => {
    const { items } = await get(`/api/calendar?month=${month}`);
    if (!alive()) return;
    draw(items, focusSelector);
  };
  const draw = (items, focusSelector) => {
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
      const current = ds === todayStr();
      cells.push(`<button type="button" class="cal-cell ${current ? 'today' : ''} ${ds === selected ? 'sel' : ''} ${list.length ? 'has' : ''}" data-act="day" data-d="${ds}" ${current ? 'aria-current="date"' : ''} aria-pressed="${ds === selected}" aria-label="${dayFormat.format(new Date(y, m - 1, d))}, событий: ${list.length}">
        <b>${d}</b>${list.slice(0, 2).map(i => `<span class="cal-chip k-${i.kind}" aria-hidden="true">${esc(i.title)}</span>`).join('')}${list.length > 2 ? `<span class="cal-more" aria-hidden="true">ещё ${list.length - 2}</span>` : ''}<span class="dots" aria-hidden="true">${kinds.map(k => `<i class="k-${k}"></i>`).join('')}</span></button>`);
    }
    const dayItems = byDay[selected] || [];
    const selDate = new Date(`${selected}T00:00:00`);
    const dayTitle = Number.isNaN(selDate.getTime()) ? '' : dayFormat.format(selDate);
    const dayWeek = selDate.toLocaleDateString('ru-RU', { weekday: 'long' });
    const itemHTML = (it, showDate = false) => `<a class="li cal-item" href="${esc(it.link)}">${showDate ? dateTile(it.date) : `<span class="agenda-item-icon k-${it.kind}">${icon(KIND[it.kind][1], 20)}</span>`}
      <span class="grow registry-identity"><strong>${esc(it.title)}</strong>
      <span>${KIND[it.kind][0]}${it.place ? ' · ' + esc(it.place) : ''}${it.kind === 'event' && it.joined ? ' · вы записаны' : ''}${it.high ? ' · высокий приоритет' : ''}${it.done ? ' · выполнено' : ''}</span></span>${icon('chevron-right', 16)}</a>`;
    const upcoming = items.filter(i => i.date >= todayStr() && !i.done).slice(0, 8);
    root.innerHTML = `<div class="page workspace-secondary calendar-page">${pageHeader({ title: 'Календарь', sub: 'Задачи, цели, мероприятия и сроки документов', back: '#/activity' })}
      <div class="calendar-workspace">
        <section class="card cal" aria-label="Месячный календарь">
          <div class="cal-toolbar"><h2>${MONTHS[m - 1]} <span>${y}</span></h2>
            <div class="cal-move"><button class="iconbtn" data-act="prev" aria-label="Предыдущий месяц">${icon('chevron-left', 20)}</button>
              <button class="btn sm" data-act="today">Сегодня</button>
              <button class="iconbtn" data-act="next" aria-label="Следующий месяц">${icon('chevron-right', 20)}</button></div></div>
          <div class="cal-grid cal-head">${['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'].map(d => `<span>${d}</span>`).join('')}</div>
          <div class="cal-grid">${cells.join('')}</div>
          <div class="legend mt12 wrap">${Object.entries(KIND).map(([k, v]) => `<span><i class="k-${k}"></i>${v[0]}</span>`).join('')}</div>
        </section>
        <aside class="calendar-agenda" aria-label="Расписание">
          <section class="work-frame agenda-selected" aria-labelledby="agenda-date">
            <header><strong aria-hidden="true">${Number.isNaN(selDate.getTime()) ? '' : selDate.getDate()}</strong><div><h2 id="agenda-date"><span class="sr">${selDate.getDate()} </span>${dayTitle.replace(/^\d+\s/, '')}</h2><span>${dayWeek}</span></div></header>
            ${dayItems.length ? dayItems.map(it => itemHTML(it)).join('') : empty('calendar', 'На этот день ничего не запланировано')}
          </section>
          <div class="sect-title"><span>Ближайшее в этом месяце</span></div>
          <div class="work-frame work-register">${upcoming.length ? upcoming.map(it => itemHTML(it, true)).join('') : empty('calendar', 'Предстоящих записей в этом месяце нет')}</div>
        </aside>
      </div></div>`;
    actions(root, {
      day: (b) => { selected = b.dataset.d; history.replaceState(null, '', `#/calendar?m=${month}&d=${selected}`); draw(items, '[data-act="day"][aria-pressed="true"]'); },
      prev: () => shift(-1), next: () => shift(1),
      today: () => { month = todayStr().slice(0, 7); selected = todayStr(); load('[data-act="today"]'); },
    });
    if (focusSelector) root.querySelector(focusSelector)?.focus({ preventScroll: true });
  };
  const shift = (n) => {
    const [y, m] = month.split('-').map(Number);
    const d = new Date(y, m - 1 + n, 1);
    month = `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; selected = `${month}-01`;
    history.replaceState(null, '', `#/calendar?m=${month}`);
    load(n < 0 ? '[data-act="prev"]' : '[data-act="next"]');
  };
  await load();
}

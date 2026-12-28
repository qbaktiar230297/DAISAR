// Глобальный поиск (Ctrl+K или «/»): разделы приложения, люди, НПА, курсы, свои задачи, награды и заметки.
import { get } from './api.js';
import { state } from './state.js';
import { TOOLS, TOOL_ROLES, TRAINING_ROLES } from './work-tools.js';
import { icon, esc, art, empty, avatar, debounce, keepDialogFocus, ROLE_RU, AWARD_ONE } from './ui.js';

const PAGES = [
  ['Главная', '#/', 'building'], ['Профиль', '#/profile', 'idcard'], ['Редактировать профиль', '#/profile/edit', 'test'], ['Награды и достижения', '#/awards', 'trophy'],
  ['Профессиональные навыки', '#/skills', 'chart'], ['Подготовка', '#/prep', 'dumbbell'], ['Спорт — нормативы', '#/prep/sport', 'medal'],
  ['Тренировки по камере', '#/fitness', 'camera', 'спорт камера ai ии', TRAINING_ROLES],
  ['Личная сверка лица', '#/fitness/face', 'camera', 'камера шаблон', TRAINING_ROLES],
  ...Object.values(TOOLS).map(tool => [tool.title, '#' + tool.path, tool.art, tool.description, TOOL_ROLES]),
  ['Тесты', '#/prep/tests', 'test'], ['Стрельба', '#/prep/shooting', 'target'], ['Курсы', '#/prep/courses', 'course'],
  ['Библиотека НПА', '#/prep/npa', 'law'], ['Вопросы и ответы', '#/prep/faq', 'loupe'], ['Задачи', '#/activity/tasks', 'tasks'],
  ['Мои KPI', '#/activity/kpi', 'chart'], ['Служебные сервисы', '#/activity/services', 'certificate'], ['Мои документы', '#/activity/docs', 'folder'],
  ['Календарь', '#/calendar', 'calendar'], ['Сообщения', '#/messages', 'chat'], ['Уведомления', '#/notifications', 'bell'], ['Люди', '#/people', 'people'],
  ['Сообщество', '#/community', 'people'], ['Объявления', '#/news', 'megaphone'], ['Мероприятия', '#/events', 'calendar'], ['Помощник', '#/assistant', 'question'], ['Вакансии', '#/vacancies', 'briefcase'], ['Мои отклики', '#/vacancies/mine', 'test'],
  ['Личный план', '#/profile/plan', 'tasks'], ['Заметки', '#/profile/notes', 'test'], ['Избранное', '#/profile/favs', 'star'], ['Настройки', '#/settings', 'gear'],
];

let open = false;
export function openSearch() {
  if (open || !state.me || document.querySelector('.overlay, dialog[open]')) return;
  open = true;
  const opener = document.activeElement;
  const pages = [...PAGES.filter(([, , , , roles]) => !roles || roles.includes(state.me.role)), ...(state.me.is_admin ? [['Кадровая служба', '#/admin', 'key']] : []), ...(state.me.role === 'leader' ? [['Сотрудники подразделения', '#/team/staff', 'people'], ['Отчёты', '#/team/reports', 'folder']] : [])];
  const ov = document.createElement('div');
  ov.className = 'overlay search-ov';
  ov.innerHTML = `<div class="search-box" role="dialog" aria-modal="true" aria-label="Поиск" tabindex="-1">
    <div class="inp search-inp">${icon('search', 18)}<input id="gq" placeholder="Люди, разделы, документы" autocomplete="off" aria-label="Поиск"><kbd>Esc</kbd></div>
    <div class="search-res" id="gr"></div></div>`;
  document.body.appendChild(ov);
  document.body.style.overflow = 'hidden';
  const input = ov.querySelector('#gq'), res = ov.querySelector('#gr');
  let links = [], active = 0;
  const close = () => {
    if (!open) return;
    open = false;
    ov.remove();
    if (!document.querySelector('.overlay')) document.body.style.overflow = '';
    document.removeEventListener('keydown', onKey, true);
    if (opener?.isConnected) opener.focus({ preventScroll: true });
  };
  const row = (href, ic, title, sub = '', lead = '') => `<a class="sr-item" href="${esc(href)}">${lead || art(ic, 'sr-pic')}<span class="grow" style="min-width:0"><span class="ellipsis" style="display:block">${title}</span>${sub ? `<span class="tiny muted ellipsis" style="display:block">${sub}</span>` : ''}</span></a>`;
  const group = (title, html) => (html ? `<div class="sr-group">${title}</div>${html}` : '');
  const paint = (html) => { res.innerHTML = html || empty('search', 'Ничего не найдено'); links = [...res.querySelectorAll('.sr-item')]; active = 0; mark(); };
  const mark = () => links.forEach((a, i) => a.classList.toggle('on', i === active));
  const hl = (t, q) => { const s = esc(t); if (!q) return s; const i = t.toLowerCase().indexOf(q.toLowerCase()); return i < 0 ? s : esc(t.slice(0, i)) + '<mark>' + esc(t.slice(i, i + q.length)) + '</mark>' + esc(t.slice(i + q.length)); };
  const run = async () => {
    const q = input.value.trim();
    const term = q.toLowerCase();
    const pg = pages.filter(([title, , , keywords]) => title.toLowerCase().includes(term) || keywords?.includes(term))
      .slice(0, q ? 6 : 8).map(p => row(p[1], p[2], hl(p[0], q))).join('');
    if (q.length < 2) return paint(group(q ? 'Разделы' : 'Быстрый переход', pg));
    paint(group('Разделы', pg) + '<div class="sr-group">Ищем…</div>');
    let r;
    try { r = await get(`/api/search?q=${encodeURIComponent(q)}`); } catch {
      if (input.value.trim() === q) paint(group('Разделы', pg) + '<p class="sr-group" role="status">Поиск по данным недоступен</p>');
      return;
    }
    if (input.value.trim() !== q) return;
    paint(group('Разделы', pg)
      + group('Люди', r.people.map(u => row(`#/u/${u.id}`, '', hl(u.full_name, q), esc([ROLE_RU[u.role], u.rank, u.position].filter(Boolean).join(' · ')), avatar(u, 'sm'))).join(''))
      + group('Вакансии', (r.vacancies || []).map(v => row(`#/vacancies/${v.id}`, 'briefcase', hl(v.title, q), esc([v.organization, v.city].filter(Boolean).join(' · ')))).join(''))
      + group('Задачи', r.tasks.map(t => row('#/activity/tasks', 'tasks', hl(t.title, q), t.due ? `срок ${t.due.split('-').reverse().join('.')}` : '')).join(''))
      + group('Награды', r.awards.map(a => row(`#/awards?type=${a.type}`, 'medal', hl(a.title, q), AWARD_ONE[a.type])).join(''))
      + group('Заметки', r.notes.map(n => row('#/profile/notes', 'test', hl(n.title, q))).join(''))
      + group('НПА', r.npa.map(n => row('#/prep/npa', 'law', hl(n.title, q), esc(n.kind))).join(''))
      + group('Курсы', r.courses.map(c => row(`#/prep/courses/${c.id}`, 'course', hl(c.title, q))).join('')));
  };
  const onKey = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); close(); }
    else if (e.key === 'Tab') keepDialogFocus(e, ov.firstElementChild);
    else if (e.target === input && links.length) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        active = Math.max(0, Math.min(links.length - 1, active + (e.key === 'ArrowDown' ? 1 : -1)));
        mark();
        links[active].scrollIntoView({ block: 'nearest' });
      } else if (e.key === 'Enter') { e.preventDefault(); location.hash = links[active].getAttribute('href'); close(); }
    }
  };
  document.addEventListener('keydown', onKey, true);
  ov.addEventListener('mousedown', (e) => { if (e.target === ov) close(); });
  res.addEventListener('click', (e) => { if (e.target.closest('.sr-item')) close(); });
  input.addEventListener('input', debounce(run, 180));
  run();
  input.focus({ preventScroll: true });
}

export function bindSearchShortcuts() {
  document.addEventListener('keydown', (e) => {
    const typing = /input|textarea|select/i.test(document.activeElement?.tagName || '') || document.activeElement?.isContentEditable;
    if ((e.key === 'k' || e.key === 'K' || e.key === 'л' || e.key === 'Л') && (e.ctrlKey || e.metaKey)) { e.preventDefault(); openSearch(); }
    else if (e.key === '/' && !typing && !document.querySelector('.overlay')) { e.preventDefault(); openSearch(); }
  });
  document.addEventListener('click', (e) => { if (e.target.closest('[data-search]')) { e.preventDefault(); openSearch(); } });
}

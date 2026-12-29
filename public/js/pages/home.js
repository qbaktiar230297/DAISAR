import { get } from '../api.js';
import { state } from '../state.js';
import { icon, esc, art, scan, picTile, progress, ROLE_RU, fmtDate, timeAgo, empty, actions, plural, glyph } from '../ui.js';
import { newsStrip } from './news.js';
import { openEmailVerify } from '../components.js';
import { planCard, workouts } from './training.js';
import { boards, awardImg } from '../insignia.js';

export const roleHeader = (title, sub) => `<div class="phead"><div class="titles"><h1>${esc(title)}</h1><div class="sub">${esc(sub)}</div></div></div>`;

export const photoBox = (me, cls = '') => `<div class="pphoto ${cls}">${me.avatar_url ? `<img src="${esc(me.avatar_url)}" alt="">` : `<span class="ph-icon">${icon('user-round', 64)}</span>`}</div>`;

const TILES = {
  kpi: ['#/activity/kpi', 'chart', 'Мои показатели'],
  courses: ['#/prep/courses', 'course', 'Курсы'],
  docs: ['#/activity/docs', 'folder', 'Документы'],
  services: ['#/activity/services', 'certificate', 'Справки и рапорты'],
  messages: ['#/messages', 'chat', 'Сообщения', 'messages'],
  awards: ['#/awards', 'trophy', 'Награды'],
  vacancies: ['#/vacancies', 'briefcase', 'Вакансии'],
  assistant: ['#/assistant', 'question', 'Помощник'],
  tests: ['#/prep/tests', 'test', 'Тесты'],
  sport: ['#/prep/sport', 'dumbbell', 'Нормативы'],
  replies: ['#/vacancies/mine', 'mail', 'Мои отклики'],
  faq: ['#/prep/faq', 'loupe', 'Вопросы и ответы'],
  fitcard: ['#/fitcard', 'heart', 'Физкарта'],
  info: ['#/info', 'megaphone', 'Полезное'],
  events: ['#/events', 'calendar', 'Встречи'],
  community: ['#/community', 'people', 'Сообщество'],
};

/** Плитка раздела: снимок во всю плитку и подпись. */
export const tile = ([href, picture, label, badge], cls = '') => `<a class="as-tile ${cls}" href="${href}">
  ${art(picture)}<span>${label}</span>${badge ? `<span class="badge-dot hidden" data-badge="${badge}">0</span>` : ''}</a>`;

function shortcutGrid(keys) {
  return `<section class="as-span-12" aria-labelledby="home-shortcuts"><h2 class="as-h2" id="home-shortcuts">Быстрый доступ</h2>
    <div class="as-tiles">${keys.map(key => tile(TILES[key])).join('')}</div></section>`;
}

function panel(title, id, content, { controls = '', cls = '', picture = '' } = {}) {
  return `<section class="as-card ${cls}" aria-labelledby="${id}">
    <header class="as-card-head">${picture ? glyph(picture) : ''}<h2 id="${id}">${title}</h2>${controls}</header>
    ${content}
  </section>`;
}

function dateTile(due, overdue) {
  const [day, month] = fmtDate(due, false).split(' ');
  return `<span class="as-date ${overdue ? 'is-late' : ''}">${day && month ? `<strong>${esc(day)}</strong><span>${esc(month.replace('.', ''))}</span>` : '<span>Без срока</span>'}</span>`;
}

function taskTable(tasks) {
  const open = tasks.filter(task => task.status !== 'done').slice(0, 4);
  return panel('Ближайшие задачи', 'home-tasks',
    open.length ? `<div class="as-rows">${open.map(task => `
      <a href="#/activity/tasks" class="as-row">
        ${dateTile(task.due, task.overdue)}
        <span class="as-row-text">${esc(task.title)}${task.overdue ? '<small class="is-late">Срок прошёл</small>' : task.priority === 'high' ? '<small>Высокий приоритет</small>' : ''}</span>
        ${icon('chevron-right', 18)}
      </a>`).join('')}</div>` : empty('circle-check', 'Все задачи выполнены'),
    { cls: 'as-span-7', picture: 'tasks', controls: '<a class="as-more" href="#/activity/tasks">Все задачи</a>' });
}

/** Одинаковые уведомления — одной строкой с числом. */
function mergeNotices(items) {
  const seen = new Map();
  for (const item of items) { const known = seen.get(item.text); if (known) { known.count++; known.read = known.read && item.read; } else seen.set(item.text, { ...item, count: 1 }); }
  return [...seen.values()];
}

function notificationsPanel(items, cls = 'as-span-7') {
  return panel('Уведомления', 'home-notifications',
    items.length ? `<div class="as-rows">${mergeNotices(items).slice(0, 4).map(item => `
      <a class="as-row" href="${esc(item.link || '#/notifications')}">
        <span class="as-dot ${item.read ? '' : 'is-new'}" aria-hidden="true">${icon(item.read ? 'check' : 'bell', 17)}</span>
        <span class="as-row-text">${item.read ? '' : '<span class="sr">Непрочитанное. </span>'}${esc(item.text)}<small>${timeAgo(item.created_at)}</small></span>${item.count > 1 ? `<span class="as-count">${item.count}<span class="sr"> одинаковых</span></span>` : ''}
        ${icon('chevron-right', 18)}
      </a>`).join('')}</div>` : empty('bell', 'Уведомлений нет'),
    { cls, picture: 'bell', controls: '<a class="as-more" href="#/notifications">Все</a>' });
}

/** Следующее упражнение недельного плана, а когда неделя выполнена — упражнение дня. */
function trainingCard(history, cls = 'as-span-5') {
  const planned = planCard(history, cls);
  if (planned) return planned;
  const [picture, name, href] = [['squat', 'Приседания', 'squats'], ['strength', 'Отжимания', 'pushups'], ['pullup', 'Подтягивания', 'pullups'], ['plank', 'Планка', 'plank']][new Date().getDate() % 4];
  return `<section class="as-card as-photo is-stacked ${cls}" aria-labelledby="home-train">
    <div><h2 id="home-train">${name}</h2><p>План недели выполнен. Если есть силы, вот упражнение дня.</p>
    <a class="btn primary" href="#/fitness/${href}">${icon('camera', 18)} Начать</a></div>
    ${scan(picture)}
  </section>`;
}

function announcements(news) {
  return news ? `<section class="as-span-12 as-news" aria-label="Объявления">${news}</section>` : '';
}

export const verifyNotice = (me) => (['employee', 'leader'].includes(me.role) && !me.verified
  ? `<div class="alert info mb12">${icon('shield-check', 18)}<span class="grow"><b>Статус «${ROLE_RU[me.role]}» ожидает подтверждения кадровой службой.</b><br><span class="small">Пока доступны профиль, обучение и нормативы; служебные сервисы${me.role === 'leader' ? ' и аналитика подразделения' : ''} откроются после подтверждения.</span></span></div>`
  : me.pending_role ? `<div class="alert info mb12">${icon('clock', 18)}<span class="grow">Запрос на статус «${ROLE_RU[me.pending_role]}» ожидает подтверждения кадровой службой.</span></div>` : '');

export const emailNotice = (me) => (state.config.mail && !me.email_verified
  ? `<div class="alert info mb12">${icon('mail', 18)}<span class="grow">Подтвердите e-mail <b>${esc(me.email)}</b>, чтобы можно было восстановить пароль.</span><button class="btn sm" data-act="verify-email">Подтвердить</button></div>` : '');

const SKIES = [[5, 'night', 'Доброй ночи'], [11, 'morning', 'Доброе утро'], [17, 'day', 'Добрый день'], [22, 'evening', 'Добрый вечер'], [25, 'night', 'Доброй ночи']];

/** Приветствие: небо меняется вместе со временем суток. */
export function hero(me, { text = '', links = '' } = {}) {
  const now = new Date(), [, sky, hello] = SKIES.find(([until]) => now.getHours() < until), name = me.first_name || me.full_name.split(' ')[1] || me.full_name;
  const date = now.toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' });
  return `<section class="as-hero" data-sky="${sky}" data-living="mountains" data-crop-narrow="0.70 0.5" aria-labelledby="home-title">
    <img class="as-hero-scene" src="/img/photo/mountains.webp" alt="" width="1920" height="1080" fetchpriority="high"><canvas aria-hidden="true"></canvas>
    <div class="as-hero-copy"><h1 id="home-title">${hello}, ${esc(name)}!</h1>
      <p>${date[0].toUpperCase()}${date.slice(1)}${text ? `. ${text}` : ''}</p>
      <div class="as-hero-links">${links}</div></div>
  </section>`;
}

/** Кадровая служба видит свою очередь сразу после входа. */
async function adminDesk() {
  const [pending, credits] = await Promise.all([get('/api/admin/pending'), get('/api/credits')].map(request => request.catch(() => null)));
  const queue = (list, none) => (!list ? 'Очередь сейчас недоступна' : list.length ? `Ждут решения: ${list.length}` : none);
  return `<section aria-labelledby="home-desk"><h2 class="as-h2" id="home-desk">Кадровая служба</h2><div class="as-pics" data-count="2">
    ${picTile({ href: '#/admin', picture: 'badge', title: 'Подтверждение статусов', text: queue(pending?.items, 'Новых заявок нет') })}
    ${picTile({ href: '#/credits', picture: 'certificate', title: 'Зачёты по нормативам', text: queue(credits?.pending, 'Результатов на проверку нет') })}</div></section>`;
}

function dashboard(ctx, me, top, body) {
  const { root } = ctx;
  root.innerHTML = `<div class="page as-home">
    ${top}
    ${verifyNotice(me)}${emailNotice(me)}${ctx.desk ?? ''}
    <div class="as-bento">${body}</div>
  </div>`;
  actions(root, { 'verify-email': () => openEmailVerify(() => render(ctx)) });
}

const bar = (label, value) => `<div class="as-bar"><dt>${label}</dt><dd>${value == null ? 'нет данных' : `${value}%`}</dd><i aria-hidden="true"><b style="width:${value ?? 0}%"></b></i></div>`;

function employeeView(ctx, me, skills, tasks, notifications, news, history) {
  const level = new Intl.NumberFormat('ru-RU', { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(skills.level);
  const open = tasks.filter(task => task.status !== 'done').length;
  const performance = `<section class="as-card as-fill-sky as-level as-span-5" aria-labelledby="home-professional">
    ${boards(me.rank, { kind: 'parade' })}
    <h2 id="home-professional">Уровень профессионализма</h2>
    <p class="as-big"><strong>${level}</strong> из 10</p>
    <dl>${bar('Профессиональные навыки', skills.professional)}${bar('Служебные показатели', skills.service.pct)}${bar('Дополнительные навыки', skills.extra.pct)}</dl>
    <a class="btn" href="#/skills">Все навыки</a>
  </section>`;
  dashboard(ctx, me, hero(me, {
    text: open ? `В работе ${open} ${plural(open, 'задача', 'задачи', 'задач')}.` : 'Открытых задач нет.',
    links: `<a class="btn primary" href="#/activity/tasks">Мои задачи</a><a class="btn" href="#/calendar">Календарь</a>`,
  }), `${taskTable(tasks)}${performance}
    ${shortcutGrid(['kpi', 'courses', 'docs', 'services', 'messages', 'awards', 'vacancies', 'assistant'])}
    ${trainingCard(history)}${notificationsPanel(notifications)}${announcements(news)}`);
}

function candidateView(ctx, me, readiness, notifications, news, history) {
  const p = readiness.parts;
  const steps = [
    ['Профиль', p.profile, '#/profile/edit', 'idcard'],
    ['Тесты', p.tests, '#/prep/tests', 'test'],
    ['Нормативы', p.sport, '#/prep/sport', 'dumbbell'],
    ['Курсы', p.courses, '#/prep/courses', 'course'],
    ['Документы', p.documents, '#/activity/docs', 'folder'],
  ];
  const next = [...steps].sort((a, b) => a[1] - b[1])[0];
  const completed = next[1] >= 100;
  const summary = `<section class="as-card as-photo as-level as-span-5" aria-labelledby="home-overall-readiness">
    ${art('candidate')}
    <h2 id="home-overall-readiness">Готовность к поступлению</h2>
    <p class="as-big"><strong>${readiness.pct}%</strong></p>
    <p>${completed ? 'Все разделы подготовки заполнены.' : `Следующий шаг: ${next[0].toLowerCase()}.`}</p>
    <a class="btn" href="${completed ? '#/vacancies' : next[2]}">${completed ? 'Открыть вакансии' : 'Продолжить'}</a>
  </section>`;
  const details = panel('Пять шагов подготовки', 'home-readiness',
    `<div class="as-rows">${steps.map(([label, value, href, picture]) => `
      <a href="${href}" class="as-row as-step">
        ${glyph(picture)}<span class="as-row-text">${label}</span><span class="as-step-bar" aria-hidden="true">${progress(value)}</span>
        <strong>${value}%</strong>${icon('chevron-right', 18)}
      </a>`).join('')}</div>`, { cls: 'as-span-7' });
  dashboard(ctx, me, hero(me, {
    text: completed ? 'Подготовка завершена.' : `До поступления осталось пройти ${steps.filter(step => step[1] < 100).length} из 5 разделов.`,
    links: `<a class="btn primary" href="${completed ? '#/vacancies' : next[2]}">${completed ? 'Смотреть вакансии' : 'Продолжить подготовку'}</a><a class="btn" href="#/prep/faq">Как поступить</a>`,
  }), `${details}${summary}
    ${shortcutGrid(['tests', 'courses', 'sport', 'fitcard', 'vacancies', 'replies', 'faq', 'assistant'])}
    ${trainingCard(history)}${notificationsPanel(notifications)}${announcements(news)}`);
}

function veteranView(ctx, me, counts, notifications, news) {
  const total = Object.values(counts).reduce((sum, amount) => sum + amount, 0);
  const community = `<section class="as-card as-photo as-span-7" aria-labelledby="home-community">
    <div><h2 id="home-community">Сообщество ветеранов</h2><p>Публикации, обсуждения и ближайшие встречи.</p>
    <div class="as-hero-links"><a href="#/community" class="btn">В сообщество</a><a href="#/events" class="btn">Мероприятия</a></div></div>
    ${art('veteran')}
  </section>`;
  const awards = `<section class="as-card as-fill-sky as-level as-span-5" aria-labelledby="home-awards">
    ${awardImg('police-20', 'as-corner')}
    <h2 id="home-awards">Награды и достижения</h2>
    <p class="as-big"><strong>${total}</strong> в коллекции</p>
    ${me.profile.service_years ? `<p>Годы службы: ${esc(me.profile.service_years)}</p>` : ''}
    <div class="as-hero-links"><a class="btn" href="#/awards">Все награды</a><a class="btn" href="#/archive">Архив</a></div>
  </section>`;
  dashboard(ctx, me, hero(me, { text: 'Рады видеть вас в кабинете.', links: '<a class="btn primary" href="#/community">Лента сообщества</a><a class="btn" href="#/events">Ближайшие встречи</a>' }),
    `${community}${awards}
    ${shortcutGrid(['awards', 'events', 'info', 'docs', 'messages', 'vacancies', 'community', 'assistant'])}
    ${notificationsPanel(notifications, 'as-span-12')}${announcements(news)}`);
}

export async function render(ctx) {
  const { me } = state;
  if (me.role === 'leader') {
    const team = await import('./team.js');
    if (ctx.alive()) return team.render({ ...ctx, params: { tab: 'summary' }, home: true });
    return;
  }

  if (me.is_admin) { ctx = { ...ctx, desk: await adminDesk() }; if (!ctx.alive()) return; }
  const requests = [get('/api/notifications'), newsStrip()];
  if (me.role === 'employee') {
    const [{ items }, news, { skills }, { mine }, history] = await Promise.all([...requests, get('/api/skills'), get('/api/tasks'), workouts()]);
    if (ctx.alive()) employeeView(ctx, me, skills, mine, items, news, history);
  } else if (me.role === 'candidate') {
    const [{ items }, news, { readiness }, history] = await Promise.all([...requests, get('/api/readiness'), workouts()]);
    if (ctx.alive()) candidateView(ctx, me, readiness, items, news, history);
  } else {
    const [{ items }, news, { awards }] = await Promise.all([...requests, get(`/api/users/${me.id}`)]);
    if (ctx.alive()) veteranView(ctx, me, awards.counts, items, news);
  }
}

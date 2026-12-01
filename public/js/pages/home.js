import { get } from '../api.js';
import { state } from '../state.js';
import { icon, esc, avatar, progress, ROLE_RU, fmtDate, timeAgo, empty, actions } from '../ui.js';
import { newsStrip } from './news.js';
import { openEmailVerify } from '../components.js';

export function roleHeader(title, sub, ic) {
  return `<div class="phead workspace-heading arlan-role-heading">
    <div class="titles"><div class="workspace-kicker">${esc(sub)}</div><h1>${esc(title)}</h1></div>
    <span class="role-badge" aria-hidden="true">${icon(ic, 18)}</span>
  </div>`;
}

export const photoBox = (me, cls = '') => `<div class="pphoto ${cls}">${me.avatar_url ? `<img src="${esc(me.avatar_url)}" alt="">` : `<span class="ph-icon">${icon('user-round', 64)}</span>`}</div>`;

const COMMON_LINKS = {
  docs: ['#/activity/docs', 'file-text', 'Документы'],
  courses: ['#/prep/courses', 'graduation-cap', 'Учебные материалы'],
  awards: ['#/awards', 'medal', 'Награды'],
  vacancies: ['#/vacancies', 'briefcase', 'Вакансии'],
  assistant: ['#/assistant', 'message-circle', 'Помощник'],
};

function shortcutGrid(links) {
  return `<section class="home-section" aria-labelledby="home-shortcuts">
    <header class="home-section-head"><h2 id="home-shortcuts">Быстрый доступ</h2></header>
    <div class="home-shortcuts">${links.map(([href, glyph, label, badge]) => `
      <a class="home-shortcut" href="${href}">
        ${icon(glyph, 18)}<span>${label}</span>
        ${badge ? `<span class="badge-dot hidden" data-badge="${badge}">0</span>` : ''}
        ${icon('chevron-right', 16, 'home-shortcut-arrow')}
      </a>`).join('')}</div>
  </section>`;
}

function panel(title, id, content, controls = '', cls = '') {
  return `<section class="home-panel ${cls}" aria-labelledby="${id}">
    <header class="home-panel-head"><h2 id="${id}">${title}</h2>${controls}</header>
    ${content}
  </section>`;
}

function agendaDate(due) {
  const [day, month] = fmtDate(due, false).split(' ');
  return day && month ? `<strong>${esc(day)}</strong><span>${esc(month)}</span>` : 'Без срока';
}

function taskTable(tasks) {
  const open = tasks.filter(task => task.status !== 'done').slice(0, 4);
  return panel('Ближайшие задачи', 'home-tasks',
    open.length ? `<div class="home-feed-rows">${open.map(task => `
      <a href="#/activity/tasks" class="home-feed-row home-task-row">
        <span class="home-task-date ${task.overdue ? 'is-overdue' : ''}">${agendaDate(task.due)}</span>
        <span>${esc(task.title)}${task.overdue ? '<small>Срок прошёл</small>' : task.priority === 'high' ? '<small>Высокий приоритет</small>' : ''}</span>
        ${icon('chevron-right', 16)}
      </a>`).join('')}</div>` : empty('circle-check', 'Открытых задач нет'),
    `<div class="home-panel-actions"><a href="#/calendar">Календарь</a><a href="#/activity/tasks">Все задачи</a></div>`,
    'home-tasks-panel');
}

function notificationsPanel(items) {
  return panel('Уведомления', 'home-notifications',
    items.length ? `<div class="home-feed-rows">${items.slice(0, 4).map(item => `
      <a class="home-feed-row" href="${esc(item.link || '#/notifications')}">
        <span class="home-feed-dot ${item.read ? '' : 'is-new'}" aria-hidden="true"></span>
        <span>${item.read ? '' : '<span class="sr">Непрочитанное. </span>'}${esc(item.text)}<small>${timeAgo(item.created_at)}</small></span>
        ${icon('chevron-right', 16)}
      </a>`).join('')}</div>` : empty('bell', 'Уведомлений нет'),
    '<a href="#/notifications">Все уведомления</a>', 'home-notifications-panel');
}

function announcements(news) {
  return news ? `<section class="home-announcements" aria-label="Объявления">${news}</section>` : '';
}

export const verifyNotice = (me) => (['employee', 'leader'].includes(me.role) && !me.verified
  ? `<div class="alert info mb12">${icon('shield-check', 18)}<span class="grow"><b>Статус «${ROLE_RU[me.role]}» ожидает подтверждения кадровой службой.</b><br><span class="small">Пока доступны профиль, обучение и нормативы; служебные сервисы${me.role === 'leader' ? ' и аналитика подразделения' : ''} откроются после подтверждения.</span></span></div>`
  : me.pending_role ? `<div class="alert info mb12">${icon('clock', 18)}<span class="grow">Запрос на статус «${ROLE_RU[me.pending_role]}» ожидает подтверждения кадровой службой.</span></div>` : '');

export const emailNotice = (me) => (state.config.mail && !me.email_verified
  ? `<div class="alert info mb12">${icon('mail', 18)}<span class="grow">Подтвердите e-mail <b>${esc(me.email)}</b>, чтобы можно было восстановить пароль.</span><button class="btn sm" data-act="verify-email">Подтвердить</button></div>` : '');

function dashboard(ctx, me, title, body) {
  const { root } = ctx;
  const identity = [me.full_name, me.rank, me.position].filter(Boolean).join(' · ');
  root.innerHTML = `<div class="page home-dashboard">
    <header class="home-head">
      <div><h1>${title}</h1>${identity ? `<p>${esc(identity)}</p>` : ''}</div>
      <a class="home-profile-link" href="#/profile" aria-label="Мой профиль">${avatar(me, 'sm')}<span>Мой профиль</span></a>
    </header>
    ${verifyNotice(me)}${emailNotice(me)}
    ${body}
  </div>`;
  actions(root, { 'verify-email': () => openEmailVerify(() => render(ctx)) });
}

function employeeView(ctx, me, skills, tasks, notifications, news) {
  const level = new Intl.NumberFormat('ru-RU', { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(skills.level);
  const performance = panel('Уровень профессионализма', 'home-professional',
    `<div class="home-score"><strong>${level}</strong><span>из 10</span></div>
    <dl class="home-metric-list">
      <div><dt>Профессиональные навыки</dt><dd>${skills.professional}%</dd></div>
      <div><dt>Служебные показатели</dt><dd>${skills.service.pct == null ? '—' : `${skills.service.pct}%`}</dd></div>
      <div><dt>Дополнительные навыки</dt><dd>${skills.extra.pct}%</dd></div>
    </dl>`, '<a href="#/skills">Все навыки</a>', 'home-performance');
  const shortcuts = shortcutGrid([
    ['#/activity/kpi', 'chart-column', 'Мои KPI'],
    ['#/fitness', 'dumbbell', 'Тренировки'],
    COMMON_LINKS.courses,
    COMMON_LINKS.docs,
    ['#/activity/services', 'badge-check', 'Служебные сервисы'],
    ['#/messages', 'mail', 'Сообщения', 'messages'],
    COMMON_LINKS.awards, COMMON_LINKS.vacancies, COMMON_LINKS.assistant,
  ]);
  const content = `<div class="home-workbench">
    <div class="home-journal">${taskTable(tasks)}${notificationsPanel(notifications)}</div>
    <div class="home-tools">${shortcuts}${performance}${announcements(news)}</div>
  </div>`;
  dashboard(ctx, me, 'Рабочий кабинет', content);
}

function candidateView(ctx, me, readiness, notifications, news) {
  const p = readiness.parts;
  const steps = [
    ['Профиль', p.profile, '#/profile/edit'],
    ['Тесты', p.tests, '#/prep/tests'],
    ['Нормативы', p.sport, '#/prep/sport'],
    ['Курсы', p.courses, '#/prep/courses'],
    ['Документы', p.documents, '#/activity/docs'],
  ];
  const next = [...steps].sort((a, b) => a[1] - b[1])[0];
  const completed = next[1] >= 100;
  const summary = panel('Готовность к поступлению', 'home-overall-readiness',
    `<div class="home-score"><strong>${readiness.pct}%</strong></div>
    <div aria-hidden="true">${progress(readiness.pct, '', true)}</div>
    <div class="home-next-step">
      <span>${completed ? 'Все разделы подготовки заполнены' : 'Следующий шаг'}</span>
      ${completed ? '' : `<strong>${next[0]}</strong>`}
      <a class="btn primary" href="${completed ? '#/vacancies' : next[2]}">${completed ? 'Открыть вакансии' : 'Продолжить подготовку'}</a>
    </div>`, '', 'home-candidate-progress');
  const details = panel('Готовность по разделам', 'home-readiness',
    `<div class="home-readiness-list">${steps.map(([label, value, href]) => `
      <a href="${href}" class="home-readiness-row">
        <span>${label}</span><span class="home-readiness-bar" aria-hidden="true">${progress(value)}</span>
        <strong>${value}%</strong>${icon('chevron-right', 16)}
      </a>`).join('')}</div>`);
  const content = `<div class="home-overview home-overview-candidate">${summary}${details}</div>
    ${shortcutGrid([
      COMMON_LINKS.courses,
      ['#/prep/tests', 'file-check', 'Тесты'],
      ['#/prep/sport', 'dumbbell', 'Нормативы'],
      COMMON_LINKS.vacancies,
      ['#/vacancies/mine', 'file-check', 'Мои отклики'],
      COMMON_LINKS.docs,
      ['#/prep/faq', 'circle-question-mark', 'Вопросы и ответы'],
    ])}
    <div class="home-overview">${notificationsPanel(notifications)}${announcements(news)}</div>`;
  dashboard(ctx, me, 'Кабинет кандидата', content);
}

function veteranView(ctx, me, counts, notifications, news) {
  const total = Object.values(counts).reduce((sum, amount) => sum + amount, 0);
  const community = panel('Сообщество ветеранов', 'home-community',
    `<p class="home-muted">Публикации, обсуждения и ближайшие встречи</p><div class="home-feature-actions">
      <a href="#/community" class="btn primary">В сообщество</a>
      <a href="#/events" class="btn">Мероприятия</a></div>`);
  const awards = panel('Награды и достижения', 'home-awards',
    `<div class="home-score"><strong>${total}</strong><span>в коллекции</span></div>
    ${me.profile.service_years ? `<p class="home-muted">Годы службы · ${esc(me.profile.service_years)}</p>` : ''}
    <a class="home-subtle-link" href="#/archive">Архив достижений ${icon('chevron-right', 16)}</a>`, '<a href="#/awards">Все награды</a>');
  const content = `<div class="home-overview">${community}${awards}</div>
    ${shortcutGrid([
      COMMON_LINKS.awards,
      ['#/info', 'newspaper', 'Полезная информация'],
      COMMON_LINKS.vacancies,
    ])}
    <div class="home-overview">${notificationsPanel(notifications)}${announcements(news)}</div>`;
  dashboard(ctx, me, 'Кабинет ветерана', content);
}

export async function render(ctx) {
  const { me } = state;
  if (me.role === 'leader') {
    const team = await import('./team.js');
    if (ctx.alive()) return team.render({ ...ctx, params: { tab: 'summary' } });
    return;
  }

  const requests = [get('/api/notifications'), newsStrip()];
  if (me.role === 'employee') {
    const [{ items }, news, { skills }, { mine }] = await Promise.all([...requests, get('/api/skills'), get('/api/tasks')]);
    if (ctx.alive()) employeeView(ctx, me, skills, mine, items, news);
  } else if (me.role === 'candidate') {
    const [{ items }, news, { readiness }] = await Promise.all([...requests, get('/api/readiness')]);
    if (ctx.alive()) candidateView(ctx, me, readiness, items, news);
  } else {
    const [{ items }, news, { awards }] = await Promise.all([...requests, get(`/api/users/${me.id}`)]);
    if (ctx.alive()) veteranView(ctx, me, awards.counts, items, news);
  }
}

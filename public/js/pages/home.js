import { get } from '../api.js';
import { state } from '../state.js';
import { icon, esc, avatar, progress, ROLE_RU, fmtDate, timeAgo, empty, actions } from '../ui.js';
import { newsStrip } from './news.js';
import { ring, greeting, awardArt } from '../fx.js';
import { openEmailVerify } from '../components.js';

export function roleHeader(title, sub, ic) {
  return `<div class="phead workspace-heading">
    <span class="role-badge">${icon(ic, 22)}</span>
    <div class="titles"><div class="workspace-kicker">${esc(sub)}</div><h1>${esc(title)}</h1></div>
</div>`;
}

const tile = (href, ic, label, tone = '', badge = '') => `<a class="tile ${tone}" href="${href}"><span class="tic">${icon(ic, 22)}</span><span class="workspace-tile-label">${label}</span><span class="workspace-tile-arrow" aria-hidden="true">${icon('chevron-right', 17)}</span>${badge ? `<span class="badge-dot hidden" data-badge="${badge}">0</span>` : ''}</a>`;

export const photoBox = (me, cls = '') => `<div class="pphoto ${cls}">${me.avatar_url ? `<img src="${esc(me.avatar_url)}" alt="">` : `<span class="ph-icon">${icon('user-round', 64)}</span>`}</div>`;

function personBanner(me, extra = '') {
  const first = me.full_name.split(' ')[1] || me.full_name;
  return `<div class="pcard workspace-hero">${photoBox(me)}<div class="ptext"><div class="tiny greet">${esc(greeting(first))}</div><h2>${esc(me.full_name)}</h2>
    <div class="sub">${esc(me.rank || ROLE_RU[me.role])}${me.position ? ` <span aria-hidden="true">·</span> ${esc(me.position)}` : ''}</div>${extra}
    <a class="workspace-profile" href="#/profile">Мой профиль ${icon('chevron-right', 16)}</a></div></div>`;
}

const shortcutsTitle = '<h2 class="workspace-section-title">Быстрые действия</h2>';

async function tasksAndNotes(me) {
  const staff = ['employee', 'leader'].includes(me.role);
  const [t, n] = await Promise.all([staff ? get('/api/tasks') : Promise.resolve({ mine: [] }), get('/api/notifications')]);
  const open = t.mine.filter(x => x.status !== 'done').slice(0, 4);
  return `<div class="side-stack workspace-feed">
    ${staff ? `<div><div class="sect-title"><span>Ближайшие задачи</span><span class="row gap6"><a href="#/calendar">${icon('calendar-days', 15)} Календарь</a><a href="#/activity/tasks">Все</a></span></div>
      <div class="card tight">${open.length ? open.map(x => `<a class="li" href="#/activity/tasks" style="color:inherit"><span class="chip ${x.overdue ? 'red' : x.priority === 'high' ? 'gold' : ''}">${x.due ? fmtDate(x.due, false) : '—'}</span><span class="grow ellipsis">${esc(x.title)}</span>${icon('chevron-right', 18)}</a>`).join('') : empty('circle-check', 'Открытых задач нет')}</div></div>` : ''}
    <div><div class="sect-title"><span>Уведомления</span><a href="#/notifications">Все</a></div>
      <div class="card tight">${n.items.length ? n.items.slice(0, 4).map(x => `<a class="li" href="${esc(x.link || '#/notifications')}" style="color:inherit"><span class="grow"><span style="display:block;${x.read ? 'color:var(--muted)' : ''}">${esc(x.text)}</span><span class="tiny dim">${timeAgo(x.created_at)}</span></span>${x.read ? '' : '<span class="badge-dot" style="min-width:10px;height:10px;padding:0"></span>'}</a>`).join('') : empty('bell', 'Уведомлений нет')}</div></div>
  </div>`;
}

export const verifyNotice = (me) => (['employee', 'leader'].includes(me.role) && !me.verified
  ? `<div class="alert info mb12">${icon('shield-check', 20)}<span class="grow"><b>Статус «${ROLE_RU[me.role]}» ожидает подтверждения кадровой службой.</b><br><span class="small">Пока доступны профиль, обучение и нормативы; служебные сервисы${me.role === 'leader' ? ' и аналитика подразделения' : ''} откроются после подтверждения.</span></span></div>`
  : me.pending_role ? `<div class="alert info mb12">${icon('clock', 20)}<span class="grow">Запрос на статус «${ROLE_RU[me.pending_role]}» ожидает подтверждения кадровой службой.</span></div>` : '');

export const emailNotice = (me) => (state.config.mail && !me.email_verified
  ? `<div class="alert info mb12">${icon('mail', 20)}<span class="grow">Подтвердите e-mail <b>${esc(me.email)}</b>, чтобы можно было восстановить пароль.</span><button class="btn sm" data-act="verify-email">Подтвердить</button></div>` : '');

export async function render(ctx) {
  const { root } = ctx, me = state.me;
  const news = await newsStrip();
  setTimeout(() => actions(root, { 'verify-email': () => openEmailVerify(() => render(ctx)) }), 0);
  if (me.role === 'leader') { const t = await import('./team.js'); return t.render({ ...ctx, params: { tab: 'summary' } }); }

  if (me.role === 'employee') {
    const [sk, extra] = await Promise.all([get('/api/skills'), tasksAndNotes(me)]);
    const lvl = sk.skills.level;
    root.innerHTML = `<div class="page workspace-page">${roleHeader('Сотрудник', 'Личный кабинет', 'briefcase')}<div class="home-grid"><div class="hmain">
      ${verifyNotice(me)}${emailNotice(me)}${personBanner(me)}
      <div class="card mt12 level-card"><div class="row between"><span>Уровень профессионализма</span><b class="num">${lvl.toFixed(1)} <small>/ 10</small></b></div>${progress(Math.round(lvl * 10), '', true)}
        <div class="row between tiny muted mt8"><span>Проф. навыки ${sk.skills.professional}%</span><span>Служебные ${sk.skills.service.pct ?? '—'}${sk.skills.service.pct == null ? '' : '%'}</span><span>Доп. ${sk.skills.extra.pct}%</span></div></div>
      ${shortcutsTitle}<div class="tiles">
        ${tile('#/activity/kpi', 'chart-column', 'Мои KPI')}${tile('#/prep/courses', 'graduation-cap', 'Мое обучение', 'cyan')}
        ${tile('#/activity/docs', 'file-text', 'Мои документы', 'purple')}${tile('#/awards', 'medal', 'Мои достижения', 'gold')}
        ${tile('#/activity/services', 'badge-check', 'Служебные сервисы', 'green')}${tile('#/messages', 'mail', 'Сообщения', 'orange', 'messages')}
        ${tile('#/fitness', 'dumbbell', 'Физподготовка', 'green')}${tile('#/vacancies', 'briefcase', 'Вакансии', 'cyan')}${tile('#/assistant', 'bot', 'Помощник', 'purple')}
      </div></div><aside class="hside">${news}${extra}</aside></div></div>`;
    return;
  }

  if (me.role === 'candidate') {
    const [{ readiness: rd }, extra] = await Promise.all([get('/api/readiness'), tasksAndNotes(me)]);
    const parts = [['Профиль', rd.parts.profile, '#/profile/edit'], ['Тесты', rd.parts.tests, '#/prep/tests'], ['Нормативы', rd.parts.sport, '#/prep/sport'], ['Курсы', rd.parts.courses, '#/prep/courses'], ['Документы', rd.parts.documents, '#/activity/docs']];
    const weakest = [...parts].sort((a, b) => a[1] - b[1])[0];
    root.innerHTML = `<div class="page workspace-page">${roleHeader('Кандидат', 'Подготовка к службе', 'clipboard-check')}<div class="home-grid"><div class="hmain">
      ${verifyNotice(me)}${emailNotice(me)}<section class="banner cand candidate-hero" aria-labelledby="candidate-title">
        <div class="candidate-copy">
          <h2 id="candidate-title">Мой путь<br>к службе в МВД</h2>
          <p>Следующий шаг — ${esc(weakest[0].toLowerCase())}</p>
          <a class="btn primary" href="${weakest[2]}">Продолжить ${icon('arrow-right', 18)}</a>
        </div>
        <div class="candidate-gauge" aria-label="Готовность к поступлению: ${rd.pct}%">${ring({ pct: rd.pct, size: 146, stroke: 7, grad: 'gMidnightGauge', value: rd.pct + '%', sub: '' })}<span>Готовность</span></div>
      </section>
      ${shortcutsTitle}<div class="tiles">${tile('#/prep/courses', 'book-open', 'Учебные материалы', 'cyan')}${tile('#/prep/tests', 'file-check', 'Тесты', 'purple')}${tile('#/prep/sport', 'dumbbell', 'Нормативы', 'green')}${tile('#/vacancies', 'briefcase', 'Вакансии', 'gold')}${tile('#/vacancies/mine', 'file-check', 'Мои отклики', 'cyan')}${tile('#/activity/docs', 'file-text', 'Мои документы', 'orange')}${tile('#/prep/faq', 'circle-question-mark', 'Вопросы и ответы', 'orange')}</div>
      </div><aside class="hside">
        <section class="candidate-readiness" aria-labelledby="readiness-title">
          <h2 id="readiness-title" class="sect-title"><span>Готовность по разделам</span></h2>
          <div class="card readiness-card"><div class="col gap14">${parts.map(([n, v, h]) => `<a href="${h}"><div class="row between small mb8"><span>${n}</span><b>${v}%</b></div>${progress(v)}</a>`).join('')}</div></div>
        </section>
        ${news}${extra}</aside></div></div>`;
    return;
  }

  // ветеран
  const [aw, extra] = await Promise.all([get(`/api/users/${me.id}`), tasksAndNotes(me)]);
  const total = Object.values(aw.awards.counts).reduce((a, b) => a + b, 0);
  root.innerHTML = `<div class="page workspace-page">${roleHeader('Пенсионер', 'Профиль и сообщество', 'medal')}<div class="home-grid"><div class="hmain">
    ${verifyNotice(me)}${emailNotice(me)}<div class="pcard workspace-hero">${photoBox(me)}<div class="ptext"><div class="tiny greet">Мой профиль</div><h2>${esc(me.full_name)}</h2><div class="sub">${esc(me.rank || 'Ветеран ОВД')}</div>
      ${me.profile.service_years ? `<div class="sub">Годы службы: ${esc(me.profile.service_years)}</div>` : ''}
      <div class="row wrap mt8"><span class="chip gold">${icon('medal', 14)} Наград: ${total}</span></div></div></div>
    ${shortcutsTitle}<div class="tiles">${tile('#/profile', 'user', 'Мой профиль')}${tile('#/awards', 'medal', 'Мои награды', 'gold')}${tile('#/archive', 'scroll-text', 'Архив достижений', 'purple')}
      ${tile('#/community', 'users', 'Сообщество ветеранов', 'cyan')}${tile('#/events', 'calendar', 'Мероприятия', 'green')}${tile('#/info', 'newspaper', 'Полезная информация', 'orange')}${tile('#/vacancies', 'briefcase', 'Вакансии', 'gold')}</div>
    </div><aside class="hside">${news}${extra}</aside></div></div>`;
}

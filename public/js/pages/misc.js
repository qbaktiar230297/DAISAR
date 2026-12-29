import { get, post, patch } from '../api.js';
import { state, go, refreshCounters } from '../state.js';
import { icon, esc, pageHeader, empty, actions, modal, field, readForm, clearErrors, showFieldError, bindClearOnInput, toast, confirmDialog, toggleRow, timeAgo, fmtDate, ROLE_RU, avatar, cardHead, glyph } from '../ui.js';
import { logout } from '../app.js';
import { openEmailVerify, openPrivacy } from '../components.js';

// ---------------------------------------------------------------------------------------------
/** Значок подсказывает, о чём уведомление: он берётся из раздела, куда оно ведёт. */
const NOTICE_ICON = [['#/settings', 'lock'], ['#/activity/tasks', 'list-checks'], ['#/activity', 'file-text'], ['#/team', 'users-round'], ['#/skills', 'star'], ['#/messages', 'message-square'], ['#/events', 'calendar-days'], ['#/news', 'megaphone'], ['#/vacancies', 'briefcase'], ['#/prep', 'graduation-cap'], ['#/fit', 'dumbbell'], ['#/awards', 'medal'], ['#/admin', 'user-check'], ['#/profile', 'user-round'], ['#/community', 'users']];
const noticeIcon = link => NOTICE_ICON.find(([start]) => String(link || '').startsWith(start))?.[1] ?? 'bell';
/** Дни по порядку; одинаковые уведомления одного дня стоят одной строкой со счётчиком. */
function noticeDays(items) {
  const day = shift => { const date = new Date(); date.setDate(date.getDate() - shift); return date.toDateString(); }, days = [];
  for (const item of [...items].sort((a, b) => b.created_at.localeCompare(a.created_at))) {
    const when = new Date(item.created_at).toDateString(), title = when === day(0) ? 'Сегодня' : when === day(1) ? 'Вчера' : fmtDate(item.created_at);
    if (days.at(-1)?.title !== title) days.push({ title, rows: [] });
    const { rows } = days.at(-1), same = rows.find(row => row.text === item.text && row.link === item.link);
    if (same) { same.ids.push(item.id); same.read = same.read && item.read; } else rows.push({ ...item, ids: [item.id] });
  }
  return days;
}
export async function notifications({ root, alive }) {
  const { items } = await get('/api/notifications');
  if (!alive()) return;
  const unread = items.some(item => !item.read);
  root.innerHTML = `<div class="page workspace-secondary notice-page">${pageHeader({ title: 'Уведомления', sub: items.length ? '' : 'Здесь появятся задачи, оценки и сообщения службы', right: items.length ? `${unread ? '<button class="btn sm" data-act="all">Отметить все прочитанными</button>' : ''}<button class="btn sm icon ghost" data-act="clear" aria-label="Удалить все уведомления">${icon('trash-2', 16)}</button>` : '' })}
    ${items.length ? noticeDays(items).map(day => `<section class="as-notice-day"><h2>${esc(day.title)}</h2><div class="as-notices">${day.rows.map(n => `<a class="as-row notice-row" href="${esc(n.link || '#/notifications')}" data-act="read" data-ids="${n.ids.join(',')}" data-unread="${!n.read}"><span class="as-dot ${n.read ? '' : 'is-new'}" aria-hidden="true">${icon(noticeIcon(n.link), 20)}</span>
      <span class="grow"><span class="notice-text">${esc(n.text)}</span><span class="tiny dim">${n.read ? '' : 'Не прочитано · '}${timeAgo(n.created_at)}</span></span>${n.ids.length > 1 ? `<span class="as-count" aria-label="Одинаковых уведомлений: ${n.ids.length}">${n.ids.length}</span>` : ''}${n.link ? icon('chevron-right', 16) : ''}</a>`).join('')}</div></section>`).join('') : `<div class="card">${empty('bell', 'Новых уведомлений нет')}</div>`}</div>`;
  actions(root, {
    all: async () => { await post('/api/notifications/read'); refreshCounters(); notifications({ root, alive }); },
    clear: async () => { if (await confirmDialog('Удалить все уведомления?', { okLabel: 'Удалить', danger: true })) { await post('/api/notifications/clear'); refreshCounters(); notifications({ root, alive }); } },
    read: async (a) => { Promise.all(a.dataset.ids.split(',').map(id => post('/api/notifications/read', { id: Number(id) }))).then(refreshCounters).catch(() => {}); },
  });
}

// ---------------------------------------------------------------------------------------------
const PRIV = [
  ['awards', 'Награды и достижения', 'Карточки медалей, знаков отличия и других наград с фото'],
  ['award_scans', 'Сканы к наградам', 'Доступны другим пользователям, когда открыты награды'],
  ['education', 'Образование и карьера', 'Специальность, квалификация, опыт работы'],
  ['skills', 'Профессиональные показатели', 'Спорт, тесты, стрельба, собеседование'],
  ['service', 'Данные о службе', 'Звание, должность, подразделение, история службы'],
  ['contacts', 'Контакты', 'Телефон и e-mail'],
  ['biometrics', 'Биометрия', 'Рост, вес, группа крови, разряд'],
  ['medical', 'Медицина', 'Заключение ВВК и здоровье'],
];

export async function settings({ root, query }) {
  const me = state.me;
  const vis = me.visibility;
  root.innerHTML = `<div class="page workspace-secondary settings-page">${pageHeader({ title: 'Настройки', back: '#/profile' })}
    <div class="settings-columns work-columns"><div class="col">
      <section class="card"><div class="row">${avatar(me, 'lg')}<div class="grow"><b>${esc(me.full_name)}</b><div class="small muted">${ROLE_RU[me.role]} · @${esc(me.login)}</div></div></div>
        <div class="row mt12"><a class="btn sm grow" href="#/profile/edit">${icon('pencil', 15)} Редактировать профиль</a><a class="btn sm grow" href="#/u/${me.id}?preview=1">${icon('eye', 15)} Как видят другие</a></div></section>
      ${me.is_admin ? `<a class="card link row" href="#/admin">${glyph('people', 'as-row-pic')}<div class="grow"><b>Кадровая служба</b><div class="small muted">Подтверждение статусов и пользователи</div></div>${icon('chevron-right', 18)}</a>` : ''}
      <section class="card">${cardHead('badge', 'Статус аккаунта')}<div class="work-meta mt8"><span>${ROLE_RU[me.role]}</span>${['employee', 'leader'].includes(me.role) ? `<span class="work-meta-separator" aria-hidden="true">·</span><span>${me.verified ? 'Подтверждён' : 'Ожидает подтверждения'}</span>` : ''}</div>
        ${me.pending_role ? `<div class="alert info mt12">${icon('clock', 18)}<span class="grow">Запрос на статус «${ROLE_RU[me.pending_role]}» ожидает подтверждения кадровой службой.</span></div><button class="btn sm mt12" data-act="cancel-role">Отозвать запрос</button>` : `<button class="btn sm mt12" data-act="role">${icon('user-cog', 16)} Изменить статус</button>`}
        <p class="muted tiny mt8">Статусы «Сотрудник» и «Руководитель» подтверждает кадровая служба. «Кандидат» и «Пенсионер» устанавливаются сразу.</p></section>
      <section class="card">${cardHead('lock', 'Приватность')}<p class="muted small mt8">Выберите, что видят другие пользователи на вашей странице. Изменения сохраняются сразу.</p>
        <form id="pv" class="mt8">${PRIV.map(([k, t, d]) => toggleRow(k, t, d, vis[k])).join('')}</form>
        <p class="tiny muted mt8">Подтверждённые руководители видят служебные показатели своих подчинённых в разделе «Подразделение». Передать отдельный файл кадровой службе можно в <a href="#/profile/docs">«Документах»</a> во время проверки статуса.</p></section>
    </div><div class="col">
      <section class="card">${cardHead('key', 'Безопасность')}<div class="list mt8"><button class="li" data-act="pwd" style="background:none;border:0;border-bottom:1px solid var(--line);color:inherit;text-align:left;width:100%">${icon('key-round', 22)}<span class="grow">Сменить пароль</span>${icon('chevron-right', 18)}</button>
        <button class="li" data-act="second" style="background:none;border:0;border-bottom:1px solid var(--line);color:inherit;text-align:left;width:100%">${icon('smartphone', 22)}<span class="grow">Двухфакторный вход<small class="muted" style="display:block" id="second-state">Код из приложения при каждом входе</small></span>${icon('chevron-right', 18)}</button>
        <button class="li" data-act="logout" style="background:none;border:0;color:inherit;text-align:left;width:100%">${icon('log-out', 22)}<span class="grow">Выйти из аккаунта</span>${icon('chevron-right', 18)}</button></div></section>
      <section class="card" id="session-settings" tabindex="-1" aria-labelledby="sessions-title"><div class="row between wrap"><h2 id="sessions-title">Устройства и сеансы</h2><button class="btn sm" data-act="logout-others">${icon('log-out', 14)} Завершить другие сеансы</button></div><div id="sess" class="mt8"><div class="skel" style="height:56px"></div></div></section>
      <section class="card">${cardHead('folder', 'Мои данные')}<p class="muted small mt8">Скачайте копию всех своих данных в формате JSON: профиль, награды, результаты, задачи, сообщения.</p><a class="btn sm mt12" href="/api/me/export" download>${icon('download', 16)} Скачать мои данные</a></section>
      <section class="card">${cardHead('idcard', 'Аккаунт')}<div class="info-grid mt8"><div><div class="k">Логин</div><div class="v">${esc(me.login)}</div></div><div><div class="k">Статус</div><div class="v">${ROLE_RU[me.role]}</div></div><div><div class="k">E-mail</div><div class="v">${esc(me.email || '—')} ${me.email_verified ? `<span class="chip green" style="padding:1px 7px">${icon('check', 11)}</span>` : (state.config.mail ? '<button class="linkbtn tiny" data-act="verify-email">подтвердить</button>' : '')}</div></div><div><div class="k">Телефон</div><div class="v">${esc(me.phone || '—')}</div></div></div></section>
      <section class="card"><h2>Удаление аккаунта</h2><p class="muted small mt8">Удаление аккаунта безвозвратно удалит профиль, награды, документы и загруженные файлы.</p>
        <button class="btn danger sm mt12" data-act="delete" ${me.is_demo ? 'disabled' : ''}>${icon('trash-2', 15)} Удалить аккаунт</button>${me.is_demo ? '<div class="tiny dim mt8">Демо-аккаунты удалить нельзя</div>' : ''}</section>
      <p class="center tiny dim"><a href="#" data-act="privacy">Политика конфиденциальности</a> · DAISAR</p></div></div></div>`;
  const loadSessions = async () => {
    const box = root.querySelector('#sess'); if (!box) return;
    try {
      const { items } = await get('/api/me/sessions');
      const format = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'short', timeStyle: 'short' });
      box.innerHTML = items.map(s => `<div class="li"><span class="sr-ic">${icon(s.device.mobile ? 'smartphone' : 'monitor', 18)}</span><div class="grow" style="min-width:0"><b class="small">${esc(s.device.label)}</b>${s.current ? ' <span class="chip green" style="padding:1px 8px">текущий сеанс</span>' : ''}
        <div class="tiny muted">Вход ${esc(format.format(new Date(s.created_at)))}${s.ip ? ' · ' + esc(s.ip) : ''}</div>
        <div class="tiny muted">Активность ${timeAgo(s.last_seen)}</div></div>${s.current ? '' : `<button class="btn sm icon ghost" data-act="revoke" data-id="${s.id}" aria-label="Завершить сеанс">${icon('x', 15)}</button>`}</div>`).join('');
    } catch (e) { box.innerHTML = `<div class="small grade-bad">${esc(e.message)}</div>`; }
  };
  loadSessions();
  const showSecond = async () => { try { const r = await get('/api/me/2fa'), line = root.querySelector('#second-state'); if (line) line.textContent = r.enabled ? `Включён, резервных кодов осталось: ${r.recovery_left}` : 'Выключен. Включите, чтобы одного пароля было мало для входа'; } catch { /* раздел работает и без строки состояния */ } };
  showSecond();
  if (query?.section === 'sessions') {
    const section = root.querySelector('#session-settings');
    requestAnimationFrame(() => {
      if (!section.isConnected) return;
      section.focus({ preventScroll: true });
      section.scrollIntoView({ block: 'center' });
    });
  }
  const pv = root.querySelector('#pv');
  pv.addEventListener('change', async (e) => {
    const input = e.target;
    try { const r = await patch('/api/me/visibility', { [input.name]: input.checked }); state.me.visibility = r.visibility; toast(input.checked ? 'Раздел теперь виден другим' : 'Раздел скрыт от других', 'ok'); }
    catch (err) { input.checked = !input.checked; toast(err.message, 'err'); }
  });
  actions(root, {
    logout: () => logout(),
    'logout-others': async () => { if (!(await confirmDialog('Завершить сеансы на всех других устройствах?', { okLabel: 'Завершить' }))) return; const r = await post('/api/me/sessions/revoke-others'); toast(`Завершено сеансов: ${r.closed}`, 'ok'); loadSessions(); },
    'revoke': async (b) => { const r = await post('/api/me/sessions/revoke', { id: b.dataset.id }); toast(r.ok ? 'Сеанс завершён' : 'Сеанс уже завершён', r.ok ? 'ok' : 'info'); loadSessions(); },
    'verify-email': () => openEmailVerify(() => settings({ root })),
    privacy: (el, e) => { e.preventDefault(); openPrivacy(); },
    'cancel-role': async () => { const r = await post('/api/me/role', { cancel: true }); state.me = { ...state.me, ...r.user }; toast('Запрос отозван', 'ok'); settings({ root }); },
    role: () => modal({
      title: 'Изменить статус',
      html: `<form class="form" novalidate>${field({ name: 'role', label: 'Новый статус', options: Object.entries(ROLE_RU).filter(([k]) => k !== me.role).map(([value, label]) => ({ value, label })) })}
        ${field({ name: 'comment', label: 'Комментарий для кадровой службы', area: true, rows: 3, maxlength: 300, hint: 'Для статусов «Сотрудник» и «Руководитель»: должность, подразделение, номер удостоверения' })}</form>`,
      buttons: [{ label: 'Отмена', cls: 'ghost' }, { label: 'Отправить', cls: 'primary', onClick: async ({ body }) => {
        clearErrors(body); const v = readForm(body);
        if (!v.role) { showFieldError(body, 'role', 'Выберите статус'); return false; }
        const staff = ['employee', 'leader'].includes(v.role);
        if (!(await confirmDialog(staff ? `Отправить запрос на статус «${ROLE_RU[v.role]}» кадровой службе?` : `Сменить статус на «${ROLE_RU[v.role]}»? Служебные функции текущего статуса станут недоступны.`, { okLabel: staff ? 'Отправить' : 'Сменить' }))) return false;
        const r = await post('/api/me/role', { role: v.role, comment: v.comment });
        state.me = { ...state.me, ...r.user };
        toast(staff ? 'Запрос отправлен кадровой службе' : 'Статус изменён', 'ok'); go('#/'); location.reload();
      } }],
      onMount: ({ body }) => bindClearOnInput(body),
    }),
    second: () => openSecondFactor(showSecond),
    pwd: () => modal({
      title: 'Смена пароля',
      html: `<form class="form" novalidate>${field({ name: 'current', label: 'Текущий пароль', type: 'password', icon: 'lock', autocomplete: 'current-password' })}${field({ name: 'next', label: 'Новый пароль', type: 'password', icon: 'lock', autocomplete: 'new-password', hint: 'Не менее 8 символов, заглавная и строчная буквы, цифра' })}${field({ name: 'again', label: 'Повторите новый пароль', type: 'password', icon: 'lock', autocomplete: 'new-password' })}</form>`,
      buttons: [{ label: 'Отмена', cls: 'ghost' }, { label: 'Сменить', cls: 'primary', onClick: async ({ body }) => {
        clearErrors(body); const v = readForm(body);
        if (!v.current) { showFieldError(body, 'current', 'Введите текущий пароль'); return false; }
        if (v.next !== v.again) { showFieldError(body, 'again', 'Пароли не совпадают'); return false; }
        try { await post('/api/auth/password', { current: v.current, next: v.next }); } catch (e) { if (e.field && showFieldError(body, e.field, e.message)) return false; throw e; }
        toast('Пароль изменён', 'ok');
      } }],
      onMount: ({ body }) => bindClearOnInput(body),
    }),
    delete: () => modal({
      title: 'Удаление аккаунта',
      html: `<div class="alert err">${icon('triangle-alert', 18)}<span>Это действие необратимо. Введите пароль для подтверждения.</span></div><form class="form mt12" novalidate>${field({ name: 'password', label: 'Пароль', type: 'password', icon: 'lock', autocomplete: 'current-password' })}</form>`,
      buttons: [{ label: 'Отмена', cls: 'ghost' }, { label: 'Удалить навсегда', cls: 'danger', onClick: async ({ body }) => {
        clearErrors(body); const v = readForm(body);
        try { await post('/api/auth/delete', { password: v.password }); } catch (e) { if (e.field && showFieldError(body, e.field, e.message)) return false; throw e; }
        if (globalThis.indexedDB) {
          const { faceKey, deleteFace } = await import('../fitness/face.js');
          await deleteFace(faceKey(me)).catch(() => {});
        }
        state.me = null; document.getElementById('app').innerHTML = ''; toast('Аккаунт удалён', 'ok'); go('#/start');
      } }],
    }),
  });
}

/** Подключение и отключение второго шага входа. */
async function openSecondFactor(done) {
  const now = await get('/api/me/2fa');
  if (now.enabled) {
    modal({ title: 'Двухфакторный вход включён', html: `<p>При входе сайт спрашивает код из приложения. Резервных кодов осталось: ${now.recovery_left}.</p><form class="form mt12" novalidate>${field({ name: 'password', label: 'Пароль', type: 'password', autocomplete: 'current-password' })}${field({ name: 'code', label: 'Код из приложения или резервный', autocomplete: 'one-time-code', maxlength: 14 })}</form>`,
      buttons: [{ label: 'Оставить', cls: 'ghost' }, { label: 'Выключить', cls: 'danger', onClick: async ({ body }) => { await post('/api/me/2fa/disable', readForm(body)); toast('Двухфакторный вход выключен', 'ok'); done(); } }] });
    return;
  }
  const { qrSvg } = await import('../qr.js'), { secret, uri } = await post('/api/me/2fa/setup');
  modal({ title: 'Двухфакторный вход', html: `<div class="second-setup"><div class="qr">${qrSvg(uri, 'QR-код для приложения')}</div><ol><li>Установите на телефон приложение для кодов: Google Authenticator, Microsoft Authenticator или другое.</li><li>Отсканируйте QR-код. С телефона: <a href="${esc(uri)}">открыть в приложении</a> или введите ключ <code>${secret.match(/.{1,4}/g).join(' ')}</code></li><li>Введите шесть цифр из приложения.</li></ol></div><form class="form mt12" novalidate>${field({ name: 'code', label: 'Код из приложения', autocomplete: 'one-time-code', inputmode: 'numeric', maxlength: 6 })}</form>`,
    buttons: [{ label: 'Отмена', cls: 'ghost' }, { label: 'Включить', cls: 'primary', onClick: async ({ body }) => {
      const { recovery } = await post('/api/me/2fa/enable', readForm(body)); done();
      modal({ title: 'Сохраните резервные коды', html: `<p>Каждый код сработает один раз, если телефона не будет под рукой. Больше они не появятся.</p><ul class="second-codes">${recovery.map(code => `<li>${code}</li>`).join('')}</ul>`,
        buttons: [{ label: `${icon('copy', 16)} Скопировать`, cls: '', onClick: async () => { await navigator.clipboard.writeText(recovery.join('\n')); toast('Коды скопированы', 'ok'); return false; } }, { label: 'Я сохранил коды', cls: 'primary' }] });
    } }] });
}

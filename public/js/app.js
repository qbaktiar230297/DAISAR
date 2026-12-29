import { get, post, sessionChangeKey, setUnauthorizedHandler } from './api.js';
import { state, accountKey, go, paintCounters, refreshCounters } from './state.js';
import { enliven, pageTransition } from './motion.js';
import { icon, esc, avatar, ROLE_RU, toast, skeleton, empty } from './ui.js';
import { bindSearchShortcuts } from './search.js';
import { board } from './insignia.js';
import { mountPhoneButton } from './phone.js';
import { TOOLS, TOOL_ROLES, TRAINING_ROLES } from './work-tools.js';

const appEl = document.getElementById('app');
let token = 0;

// ---- Таблица маршрутов (страницы загружаются лениво) ------------------------------------------------
const routes = [];
const add = (pattern, mod, fn, opts = {}) => {
  const keys = [];
  const re = new RegExp('^' + pattern.replace(/:([a-z]+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '/?$');
  routes.push({ pattern, re, keys, mod, fn, opts });
};
for (const tool of Object.values(TOOLS)) add(tool.path, 'work-tools', 'render', { nav: tool.nav, roles: TOOL_ROLES });
const AUTH = { auth: true };
add('/start', 'auth', 'start', AUTH); add('/login', 'auth', 'login', AUTH); add('/register', 'auth', 'register', AUTH); add('/forgot', 'auth', 'forgot', AUTH); add('/setup', 'auth', 'setup', AUTH);
add('/', 'home', 'render', { nav: 'home' });
add('/team/:tab', 'team', 'render', { nav: 'team', roles: ['leader'] });
add('/activity', 'activity', 'render', { nav: 'activity' }); add('/activity/:tab', 'activity', 'render', { nav: 'activity' }); // кандидату и пенсионеру доступны только документы (см. activity.js)
const PREP = { nav: 'prep', roles: TRAINING_ROLES };
add('/prep', 'prep', 'hub', PREP);
add('/fitness', 'training', 'hub', PREP); add('/fitness/history', 'training', 'historyPage', PREP);
add('/fitness/face', 'face', 'render', PREP); add('/fitness/:ex', 'fitness', 'train', PREP);
add('/fitness/practice/:ex', 'fitness', 'train', PREP); // прежние адреса скакалки и выпадов
add('/vision', 'work-tools', 'legacy'); add('/vision/:group', 'work-tools', 'legacy');
add('/prep/sport', 'prep', 'sport', PREP); add('/prep/sport/:ex', 'prep', 'sportRun', PREP);
add('/prep/shooting', 'prep', 'shooting', PREP); add('/shooting/scan', 'shoot', 'scan', PREP);
add('/prep/tests', 'prep', 'tests', PREP); add('/prep/tests/exam', 'practice', 'exam', PREP); add('/prep/tests/practice/:subject', 'practice', 'practice', PREP); add('/prep/tests/:subject', 'prep', 'quiz', PREP);
add('/prep/courses', 'prep', 'courses', PREP); add('/prep/courses/:id', 'prep', 'course', PREP);
add('/prep/npa', 'prep', 'npa', PREP); add('/prep/faq', 'prep', 'faq', PREP);
add('/assistant', 'assistant', 'render', { nav: 'assistant' });
add('/profile', 'profile', 'renderMe', { nav: 'profile' }); add('/profile/edit', 'profile', 'edit', { nav: 'profile' }); add('/profile/:panel', 'profile', 'renderMe', { nav: 'profile' });
add('/u/:id', 'profile', 'renderOther', { nav: 'people' });
add('/awards', 'awards', 'render', { nav: 'profile' });
add('/sources', 'insignia', 'sources', { nav: 'insignia' });
add('/insignia', 'insignia', 'render', { nav: 'insignia' }); add('/insignia/quiz', 'insignia', 'quiz', { nav: 'insignia' }); add('/insignia/:view', 'insignia', 'render', { nav: 'insignia' });
add('/skills', 'skills', 'render', { nav: 'profile' });
add('/people', 'people', 'render', { nav: 'people', roles: ['employee', 'leader', 'veteran'] });
add('/messages', 'messages', 'render', { nav: 'messages' }); add('/messages/:id', 'messages', 'chat', { nav: 'messages' });
add('/notifications', 'misc', 'notifications', { nav: 'notifications' });
const SOC = { nav: 'community', roles: ['employee', 'leader', 'veteran'] };
add('/community', 'community', 'posts', SOC); add('/events', 'community', 'events', SOC); add('/info', 'community', 'info', { nav: 'community', roles: ['veteran', 'employee', 'leader'] });
add('/archive', 'community', 'archive', { nav: 'community', roles: ['veteran'] });
add('/settings', 'misc', 'settings', { nav: 'settings' });
add('/admin', 'admin', 'render', { nav: 'admin' });
add('/news', 'news', 'render', { nav: 'community' });
add('/fitcard', 'fitcard', 'render', { nav: 'fitcard' }); add('/fitcard/:id', 'fitcard', 'render', { nav: 'fitcard' }); add('/credits', 'fitcard', 'credits', { nav: 'credits' });
add('/calendar', 'calendar', 'render', { nav: 'calendar', roles: ['employee', 'leader'] });
const PUB = { nav: 'vacancies', public: true };
add('/vacancies', 'vacancies', 'list', PUB); add('/vacancies/mine', 'vacancies', 'mine', { nav: 'vacancies' }); add('/vacancies/new', 'vacancies', 'form', { nav: 'vacancies' });
add('/vacancies/:id', 'vacancies', 'detail', PUB); add('/vacancies/:id/edit', 'vacancies', 'form', { nav: 'vacancies' }); add('/vacancies/:id/applications', 'vacancies', 'applications', { nav: 'vacancies' });

import { NAV } from './nav.js';

const NAV_GROUPS = [
  { label: 'Кабинет', keys: ['home', 'team', 'activity', 'docs', 'calendar', 'prep', 'fitcard'] },
  { label: 'Служба', keys: ['insignia', 'vacancies', 'equipment', 'credits', 'admin'] },
  { label: 'Общение', keys: ['messages', 'notifications', 'community', 'people', 'assistant'] },
  { label: 'Личное', keys: ['profile', 'settings'] },
];

function profileLabel(user) {
  return `${avatar(user)}<span class="account-copy"><strong>${esc(user.full_name)}</strong><small>${esc(user.rank || ROLE_RU[user.role])}</small></span>${board(user.rank, { small: true, eager: true })}`;
}

function buildShell() {
  const me = state.me;
  document.body.dataset.role = me.role;
  const sections = NAV.filter(n => (n.roles.includes(me.role) || (n.reviewer && me.is_admin)) && (!n.admin || me.is_admin));
  const mainSections = sections.filter(n => n.bottom?.includes(me.role));
  const link = n => `<a class="as-nav" href="${n.href}" data-nav="${n.key}">${icon(n.icon, 21)}<span class="nav-label">${n.label}</span>${n.badge ? `<span class="badge-dot hidden" data-badge="${n.badge}">0</span>` : ''}</a>`;
  const byKey = new Map(sections.map(item => [item.key, item]));
  const groups = hidden => NAV_GROUPS.map(({ label, keys }) => {
    const items = keys.map(key => byKey.get(key)).filter(item => item && !hidden.includes(item.key));
    return items.length ? `<div class="as-group"><div class="as-group-title">${label}</div>${items.map(link).join('')}</div>` : '';
  }).join('');
  const brand = '<span>DAISAR</span>';
  const profile = `<a class="as-me" href="#/profile" data-me aria-label="Мой профиль">${profileLabel(me)}</a>`;
  const foot = `<div class="as-rail-foot"><div data-phone-slot></div><button type="button" class="rail-logout" data-logout>${icon('log-out', 18)}<span>Выйти</span></button></div>`;
  appEl.innerHTML = `<div class="shell as-shell">
    <a class="skip-view" href="#main-content">К содержимому</a>
    <aside class="as-rail"><div class="as-rail-in">
      <a class="as-brand" href="#/" aria-label="DAISAR, главная">${brand}</a>
      <nav aria-label="Разделы кабинета"><i class="as-pill" aria-hidden="true"></i>${groups(['notifications', 'profile'])}</nav>
      ${foot}
    </div></aside>
    <header class="as-top">
      <button type="button" class="as-round mobile-menu" data-menu aria-label="Открыть меню" aria-controls="app-menu" aria-expanded="false">${icon('menu', 22)}</button>
      <a class="as-brand" href="#/" aria-label="DAISAR, главная">${brand}</a>
      <button type="button" class="as-search" data-search aria-label="Поиск">${icon('search', 20)}<span>Найти раздел, человека или документ</span><kbd>Ctrl K</kbd></button>
      <div class="as-top-actions">
        <a class="as-round" href="#/notifications" aria-label="Уведомления">${icon('bell', 21)}<span class="badge-dot hidden" data-badge="notifications">0</span></a>
        ${profile}
      </div>
    </header>
    <main class="main" id="main-content" tabindex="-1">
      <div id="view"></div>
    </main>
    <dialog class="app-menu" id="app-menu" aria-labelledby="app-menu-title">
      <div class="app-menu-heading"><strong class="as-brand" id="app-menu-title">${brand}</strong><button type="button" class="iconbtn" data-menu-close aria-label="Закрыть меню" autofocus>${icon('x', 20)}</button></div>
      ${profile}
      <nav aria-label="Разделы кабинета в меню">${groups([])}</nav>
      ${foot}
    </dialog>
    <nav class="bnav" aria-label="Нижняя навигация">${mainSections.map(n => `<a href="${n.href}" data-nav="${n.key}" aria-label="${esc(n.bottomLabel ? `${n.bottomLabel} — ${n.label}` : n.label)}">${icon(n.icon, 22)}<span>${n.bottomLabel || n.label}</span></a>`).join('')}</nav>
  </div>`;
  const menu = appEl.querySelector('#app-menu');
  const menuButton = appEl.querySelector('[data-menu]');
  const collapseMenuButton = () => menuButton.setAttribute('aria-expanded', 'false');
  const closeMenu = () => {
    menu.close();
    collapseMenuButton();
  };
  menuButton.addEventListener('click', () => {
    menu.showModal();
    menuButton.setAttribute('aria-expanded', 'true');
  });
  menu.addEventListener('close', collapseMenuButton);
  menu.querySelector('[data-menu-close]').addEventListener('click', closeMenu);
  menu.addEventListener('click', event => {
    if (event.target === menu || event.target.closest('a, .phone-btn')) closeMenu();
  });
  appEl.querySelectorAll('[data-logout]').forEach(button => button.addEventListener('click', logout));
  appEl.querySelectorAll('[data-phone-slot]').forEach(slot => mountPhoneButton(slot, 'side-search'));
  appEl.querySelector('.skip-view').addEventListener('click', event => {
    event.preventDefault();
    appEl.querySelector('main').focus();
  });
  paintCounters();
}

function clearSession() {
  token++;
  state.me = null; state.counters = { messages: 0, notifications: 0 };
  delete document.body.dataset.role;
  window.dispatchEvent(new Event('arlan:session-end'));
  appEl.replaceChildren();
}

export async function logout() {
  clearSession();
  try { await post('/api/auth/logout'); } catch { /* */ }
  go('#/start');
}

function setActiveNav(key) {
  document.querySelectorAll('[data-nav]').forEach(a => {
    const active = a.dataset.nav === key;
    a.classList.toggle('on', active);
    if (active) a.setAttribute('aria-current', a.getAttribute('href') === location.hash ? 'page' : 'location');
    else a.removeAttribute('aria-current');
  });
  // подсветка выбранного раздела плавно переезжает на новое место
  const pill = appEl.querySelector('.as-pill'), current = pill?.parentElement.querySelector('.as-nav.on');
  if (pill) { pill.classList.toggle('is-shown', Boolean(current)); if (current) { pill.style.transform = `translateY(${current.offsetTop}px)`; pill.style.height = `${current.offsetHeight}px`; } }
}

export function refreshShellUser() {
  if (!state.me) return;
  for (const m of appEl.querySelectorAll('[data-me]')) m.innerHTML = profileLabel(state.me);
}

const topbar = document.createElement('div'); topbar.id = 'topbar'; document.body.appendChild(topbar);
const loading = (on) => { topbar.className = on ? 'on' : 'done'; if (!on) setTimeout(() => { if (topbar.className === 'done') topbar.className = ''; }, 450); };

async function route() {
  const my = ++token;
  loading(true);
  const hash = (location.hash || '#/').slice(1);
  const [pathRaw, qs] = hash.split('?');
  const path = pathRaw || '/';
  const query = Object.fromEntries(new URLSearchParams(qs || ''));
  const found = routes.find(r => r.re.test(path));
  const target = found || routes.find(r => r.re.test('/'));
  const params = {};
  if (found) { const m = path.match(found.re); found.keys.forEach((k, i) => { params[k] = decodeURIComponent(m[i + 1]); }); }

  // Защита маршрутов
  if (!state.me && state.config.setup_required && path !== '/setup') return go('#/setup');
  if (path === '/setup' && !state.config.setup_required) return go(state.me ? '#/' : '#/start');
  if (!state.me) {
    if (!target.opts.auth && !target.opts.public) { sessionStorage.setItem('arlan_return', hash); return go('#/start'); }
  } else {
    if (!state.me.onboarded && path !== '/register') return go('#/register');
    if (state.me.onboarded && target.opts.auth && path !== '/register') return go('#/');
    if (target.opts.roles && !target.opts.roles.includes(state.me.role)) return go('#/');
  }

  const mod = await import(`./pages/${target.mod}.js`);
  if (my !== token) return;
  window.scrollTo(0, 0);

  const root = document.createElement('div');
  root.dataset.section = target.pattern.split('/')[1] || 'home';
  root.dataset.view = target.mod;
  root.dataset.page = target.pattern.replace(/\/:[a-z]+/g, '') || '/'; // по нему стили выбирают цвет и картинку раздела
  if (target.opts.auth || (target.opts.public && !state.me)) {
    root.className = 'public-view is-entering';
    appEl.replaceChildren(root);
    await mod[target.fn]({ root, params, query, alive: () => my === token, anon: !state.me });
    settle(root); loading(false);
    return;
  }

  if (!document.getElementById('view')) buildShell();
  const docNav = ['candidate', 'veteran'].includes(state.me.role) ? 'docs' : 'activity';
  const show = async () => {
    setActiveNav(path.startsWith('/activity/docs') ? (query.from === 'profile' || query.from === 'awards' ? 'profile' : docNav) : target.opts.nav);
    root.id = 'view'; root.className = 'is-entering';
    document.getElementById('view').replaceWith(root); // новый контейнер на каждую страницу — старые обработчики не накапливаются
    root.innerHTML = `<div class="page">${skeleton(4, 80)}</div>`;
    try {
      await mod[target.fn]({ root, params, query, alive: () => my === token, path });
    } catch (e) {
      if (my !== token) return;
      console.error(e);
      root.innerHTML = `<div class="page"><div class="card">${empty('triangle-alert', esc(e.message || 'Не удалось загрузить страницу'), '<button class="btn primary mt12" data-retry>Повторить</button>')}</div></div>`;
      root.querySelector('[data-retry]').addEventListener('click', route);
    }
  };
  if (document.getElementById('view').childElementCount) await pageTransition(show); else await show();
  if (my !== token) return;
  settle(root); refreshCounters();
  if (my === token) loading(false);
}

/** Появление играет один раз при переходе: внутри страницы перерисовки идут без него. */
function settle(root) { enliven(root); setTimeout(() => root.classList.remove('is-entering'), 900); }

async function boot() {
  setUnauthorizedHandler(() => {
    if (!state.me) return;
    clearSession();
    toast('Сессия истекла. Войдите снова.', 'err');
    go('#/login');
  });
  try { state.config = await get('/api/auth/config'); } catch { /* */ }
  const need = ['fitness', 'vacancies', 'subordination', 'plank', 'fitcard', 'readiness', 'shooting'];
  if (state.config.org !== undefined && need.some(f => !(state.config.features || []).includes(f))) {
    const b = document.createElement('div'); b.id = 'stale'; b.setAttribute('role', 'alert');
    b.innerHTML = `${icon('triangle-alert', 16)} <span>Сервер не подтвердил поддержку всех разделов. Если раздел не открывается, обратитесь к администратору сайта.</span><button aria-label="Закрыть">${icon('x', 14)}</button>`;
    b.querySelector('button').addEventListener('click', () => b.remove()); document.body.appendChild(b);
  }
  try { state.me = (await get('/api/auth/me')).user; } catch { state.me = null; }
  window.addEventListener('hashchange', route);
  matchMedia('(min-width: 1040px)').addEventListener('change', ({ matches }) => {
    if (matches) appEl.querySelector('#app-menu[open]')?.close();
  });
  window.addEventListener('storage', event => {
    if (event.key !== sessionChangeKey || !state.me) return;
    clearSession();
    location.reload();
  });
  window.addEventListener('focus', async () => {
    const owner = accountKey(state.me);
    if (!owner) return;
    try {
      const { user } = await get('/api/auth/me');
      if (accountKey(state.me) === owner && accountKey(user) !== owner) {
        clearSession();
        location.reload();
      }
    } catch (error) {
      if (error.status === 401 && accountKey(state.me) === owner) {
        clearSession();
        go('#/login');
      }
    }
  });
  await route();
  setInterval(() => { if (!document.hidden) refreshCounters(); }, 25000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshCounters(); });
}

if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
}

// глазок в полях пароля
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-eye]'); if (!b) return;
  const input = b.parentElement.querySelector('input'); if (!input) return;
  const show = input.type === 'password'; input.type = show ? 'text' : 'password';
  b.innerHTML = icon(show ? 'eye' : 'eye-off', 18); b.setAttribute('aria-label', show ? 'Скрыть пароль' : 'Показать пароль');
});
// индикатор отсутствия сети
const offline = document.createElement('div'); offline.id = 'offline'; offline.setAttribute('role', 'status');
offline.innerHTML = `${icon('wifi-off', 16)} Нет связи с сервером — изменения не сохранятся`;
document.body.appendChild(offline);
// показываем, только если сервер действительно недоступен (navigator.onLine бывает ложным)
const ping = async () => { try { await fetch('/api/auth/config', { cache: 'no-store' }); offline.classList.remove('show'); return true; } catch { offline.classList.add('show'); return false; } };
let pingTimer = null;
window.addEventListener('arlan:net-down', () => { offline.classList.add('show'); clearInterval(pingTimer); pingTimer = setInterval(async () => { if (await ping()) { clearInterval(pingTimer); refreshCounters(); } }, 5000); });
window.addEventListener('arlan:net-up', () => offline.classList.remove('show'));
window.addEventListener('offline', ping); window.addEventListener('online', () => { ping(); refreshCounters(); });
bindSearchShortcuts();

boot();

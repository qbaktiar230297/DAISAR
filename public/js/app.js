import { get, post, sessionChangeKey, setUnauthorizedHandler } from './api.js';
import { state, accountKey, go, paintCounters, refreshCounters } from './state.js';
import { icon, esc, avatar, ROLE_RU, toast, skeleton } from './ui.js';
import { enhance } from './fx.js';
import { bindSearchShortcuts } from './search.js';
import { mountPhoneButton } from './phone.js';
import { TOOLS, TOOL_ROLES, TRAINING_ROLES } from './work-tools.js';

const appEl = document.getElementById('app');
let token = 0;

// ---- Таблица маршрутов (страницы загружаются лениво) ------------------------------------------------
const routes = [];
const add = (pattern, mod, fn, opts = {}) => {
  const keys = [];
  const re = new RegExp('^' + pattern.replace(/:([a-z]+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '/?$');
  routes.push({ re, keys, mod, fn, opts });
};
for (const tool of Object.values(TOOLS)) add(tool.path, 'work-tools', 'render', { nav: tool.nav, roles: TOOL_ROLES });
const AUTH = { auth: true };
add('/start', 'auth', 'start', AUTH); add('/login', 'auth', 'login', AUTH); add('/register', 'auth', 'register', AUTH); add('/forgot', 'auth', 'forgot', AUTH); add('/setup', 'auth', 'setup', AUTH);
add('/', 'home', 'render', { nav: 'home' });
add('/team/:tab', 'team', 'render', { nav: 'team', roles: ['leader'] });
add('/activity', 'activity', 'render', { nav: 'activity' }); add('/activity/:tab', 'activity', 'render', { nav: 'activity' }); // кандидату и пенсионеру доступны только документы (см. activity.js)
const PREP = { nav: 'prep', roles: TRAINING_ROLES };
add('/prep', 'prep', 'hub', PREP);
add('/fitness', 'fitness', 'hub', PREP); add('/fitness/history', 'fitness', 'historyPage', PREP);
add('/fitness/face', 'face', 'render', PREP); add('/fitness/:ex', 'fitness', 'train', PREP);
add('/vision', 'work-tools', 'legacy'); add('/vision/:group', 'work-tools', 'legacy');
add('/prep/sport', 'prep', 'sport', PREP); add('/prep/sport/:ex', 'prep', 'sportRun', PREP);
add('/prep/shooting', 'prep', 'shooting', PREP); add('/shooting/scan', 'shoot', 'scan', PREP);
add('/prep/tests', 'prep', 'tests', PREP); add('/prep/tests/:subject', 'prep', 'quiz', PREP);
add('/prep/courses', 'prep', 'courses', PREP); add('/prep/courses/:id', 'prep', 'course', PREP);
add('/prep/npa', 'prep', 'npa', PREP); add('/prep/faq', 'prep', 'faq', PREP);
add('/assistant', 'assistant', 'render', { nav: 'assistant' });
add('/profile', 'profile', 'renderMe', { nav: 'profile' }); add('/profile/edit', 'profile', 'edit', { nav: 'profile' }); add('/profile/:panel', 'profile', 'renderMe', { nav: 'profile' });
add('/u/:id', 'profile', 'renderOther', { nav: 'people' });
add('/awards', 'awards', 'render', { nav: 'profile' });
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

function buildShell() {
  const me = state.me;
  document.body.dataset.role = me.role;
  const sections = NAV.filter(n => (n.roles.includes(me.role) || (n.reviewer && me.is_admin)) && (!n.admin || me.is_admin));
  const links = sections.map(n => `<a href="${n.href}" data-nav="${n.key}" aria-label="${esc(n.label)}" title="${esc(n.label)}">${icon(n.icon, 20)}<span>${n.label}</span>${n.badge ? `<span class="badge-dot hidden" data-badge="${n.badge}">0</span>` : ''}</a>`).join('');
  const profile = `<a class="me" href="#/profile" data-me aria-label="Мой профиль">${avatar(me)}<span class="grow ellipsis"><span class="nm ellipsis" style="display:block">${esc(me.full_name)}</span><span class="rl">${ROLE_RU[me.role]}</span></span></a>`;
  const leave = `<button class="btn ghost sm mt8" data-logout aria-label="Выйти">${icon('log-out', 16)} <span>Выйти</span></button>`;
  appEl.innerHTML = `<div class="shell">
    <aside class="sidebar">
      <a class="brand" href="#/" aria-label="ARLAN, главная"><span class="brand-mark">${icon('shield-check', 20)}</span><span>ARLAN<small>${esc(state.config.org || 'Цифровой кабинет')}</small></span></a>
      <nav aria-label="Основная навигация">${links}</nav>
      <div class="sp"></div>
      <div data-phone-slot></div>
      ${profile}${leave}
    </aside>
    <main class="main">
      <header class="app-toolbar">
        <div class="row"><button type="button" class="iconbtn mobile-menu" data-menu aria-label="Открыть меню" aria-controls="app-menu">${icon('menu', 20)}</button>
          <span class="toolbar-section" data-section></span></div>
        <div class="topbar-actions">
          <button type="button" class="toolbar-search" data-search aria-label="Поиск">${icon('search', 18)}<span>Поиск</span><kbd>Ctrl K</kbd></button>
          <a class="iconbtn" href="#/notifications" aria-label="Уведомления">${icon('bell', 20)}<span class="badge-dot hidden" data-badge="notifications">0</span></a>
        </div>
      </header>
      <div id="view"></div>
    </main>
    <dialog class="app-menu" id="app-menu" aria-labelledby="app-menu-title">
      <div class="app-menu-heading"><strong id="app-menu-title">ARLAN</strong><button type="button" class="iconbtn" data-menu-close aria-label="Закрыть меню">${icon('x', 20)}</button></div>
      <nav aria-label="Разделы кабинета">${links}</nav>
      ${profile}<div data-phone-slot></div>${leave}
    </dialog>
    <nav class="bnav" aria-label="Нижняя навигация">${NAV.filter(n => n.bottom?.includes(me.role)).map(n => `<a href="${n.href}" data-nav="${n.key}">${icon(n.icon, 24)}<span>${n.label}</span></a>`).join('')}</nav>
  </div>`;
  const menu = appEl.querySelector('#app-menu');
  appEl.querySelector('[data-menu]').addEventListener('click', () => menu.showModal());
  menu.querySelector('[data-menu-close]').addEventListener('click', () => menu.close());
  menu.addEventListener('click', event => {
    if (event.target === menu || event.target.closest('a, .phone-btn')) menu.close();
  });
  appEl.querySelectorAll('[data-logout]').forEach(button => button.addEventListener('click', logout));
  appEl.querySelectorAll('[data-phone-slot]').forEach(slot => mountPhoneButton(slot, 'side-search'));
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
  const toolbarSection = appEl.querySelector('[data-section]');
  if (toolbarSection) toolbarSection.textContent = NAV.find(item => item.key === key)?.label || 'Кабинет';
  document.querySelectorAll('[data-nav]').forEach(a => {
    const active = a.dataset.nav === key;
    a.classList.toggle('on', active);
    if (active) a.setAttribute('aria-current', a.getAttribute('href') === location.hash ? 'page' : 'location');
    else a.removeAttribute('aria-current');
  });
}

export function refreshShellUser() {
  if (!state.me) return;
  for (const m of appEl.querySelectorAll('[data-me]')) m.innerHTML = `${avatar(state.me)}<span class="grow ellipsis"><span class="nm ellipsis" style="display:block">${esc(state.me.full_name)}</span><span class="rl">${ROLE_RU[state.me.role]}</span></span>`;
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

  if (target.opts.auth || (target.opts.public && !state.me)) {
    document.querySelector('.shell') && (appEl.innerHTML = '');
    const root = document.createElement('div');
    appEl.innerHTML = ''; appEl.appendChild(root);
    await mod[target.fn]({ root, params, query, alive: () => my === token, anon: !state.me });
    loading(false);
    return;
  }

  if (!document.getElementById('view')) buildShell();
  const docNav = ['candidate', 'veteran'].includes(state.me.role) ? 'docs' : 'activity';
  setActiveNav(path.startsWith('/activity/docs') ? (query.from === 'profile' || query.from === 'awards' ? 'profile' : docNav) : target.opts.nav);
  const old = document.getElementById('view');
  const root = document.createElement('div'); root.id = 'view';
  old.replaceWith(root); // новый контейнер на каждую страницу — старые обработчики не накапливаются
  root.innerHTML = `<div class="page">${skeleton(4, 80)}</div>`;
  try {
    await mod[target.fn]({ root, params, query, alive: () => my === token, path });
  } catch (e) {
    if (my !== token) return;
    console.error(e);
    root.innerHTML = `<div class="page"><div class="card empty">${icon('triangle-alert', 40)}<div>${esc(e.message || 'Не удалось загрузить страницу')}</div><button class="btn primary" data-retry>Повторить</button></div></div>`;
    root.querySelector('[data-retry]').addEventListener('click', route);
  }
  refreshCounters();
  if (my === token) loading(false);
}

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
    b.innerHTML = `${icon('triangle-alert', 16)} <span>Сервер работает на старой версии: часть разделов не заработает. Закройте окно сервера и снова запустите <b>start.bat</b>.</span><button aria-label="Закрыть">${icon('x', 14)}</button>`;
    b.querySelector('button').addEventListener('click', () => b.remove()); document.body.appendChild(b);
  }
  try { state.me = (await get('/api/auth/me')).user; } catch { state.me = null; }
  window.addEventListener('hashchange', route);
  matchMedia('(min-width: 760px)').addEventListener('change', ({ matches }) => {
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

// эффекты появления/заполнения для всего, что рисуется в #app
let enhanceQueued = false;
new MutationObserver(() => {
  if (enhanceQueued) return; enhanceQueued = true;
  requestAnimationFrame(() => { enhanceQueued = false; enhance(appEl); });
}).observe(appEl, { childList: true, subtree: true });

boot();

import { get } from './api.js';

export const state = {
  config: { demo: false, setup_required: false, eds: false, mail: false, ai: false, org: '' },
  me: null,
  meta: null,
  counters: { messages: 0, notifications: 0 },
};

export const accountKey = user => user?.created_at ? `${user.id}:${user.created_at}` : null;
export async function confirmAccount(expected) {
  if (!expected || accountKey(state.me) !== expected) return false;
  const { user } = await get('/api/auth/me');
  return accountKey(state.me) === expected && accountKey(user) === expected;
}

export const go = (hash) => { if (location.hash === hash) window.dispatchEvent(new HashChangeEvent('hashchange')); else location.hash = hash; };

export async function loadMeta() {
  if (!state.meta) state.meta = await get('/api/meta');
  return state.meta;
}

export function paintCounters() {
  const { messages, notifications } = state.counters;
  document.querySelectorAll('[data-badge]').forEach((el) => {
    const n = state.counters[el.dataset.badge] || 0;
    el.textContent = n > 99 ? '99+' : String(n);
    el.classList.toggle('hidden', n === 0);
  });
  document.title = (messages + notifications > 0 ? `(${messages + notifications}) ` : '') + 'DAISAR — цифровой кабинет МВД РК';
}

export async function refreshCounters() {
  if (!state.me) return;
  try {
    const before = state.counted ? state.counters.notifications : Infinity;
    state.counters = await get('/api/counters'); state.counted = true; paintCounters();
    if (state.counters.notifications > before) { // пришло новое: колокольчик качнётся один раз
      const bell = document.querySelector('.as-round[href="#/notifications"]');
      bell?.classList.add('is-ringing'); setTimeout(() => bell?.classList.remove('is-ringing'), 1000);
    }
  } catch { /* не критично */ }
}

export const roleHome = { employee: 'Личный кабинет', candidate: 'Подготовка к службе', leader: 'Аналитика подразделения', veteran: 'Профиль и сообщество' };

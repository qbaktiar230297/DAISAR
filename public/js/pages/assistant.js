import { post } from '../api.js';
import { state } from '../state.js';
import { icon, esc, pageHeader, actions, toast } from '../ui.js';
import { mdLite } from '../fx.js';

const SUGG_AI = ['Составь план подготовки на неделю', 'Как лучше подготовиться к бегу на 1000 м?', 'Объясни принцип презумпции невиновности', 'Что такое конфликт интересов?', 'Как работает приватность профиля?', 'Покажи мой прогресс'];
const SUGG = ['Покажи мой прогресс', 'Что мне улучшить?', 'Как сдать норматив?', 'Как добавить награду?', 'Кто видит мои документы?', 'Как сменить пароль?'];
const KEY = 'arlan_assistant';

/** Читает потоковый ответ ИИ (NDJSON). onDelta(text) вызывается для каждого фрагмента. */
async function askAi(message, history, onDelta) {
  const res = await fetch('/api/ai/chat', {
    method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'arlan' },
    body: JSON.stringify({ message, history }),
  });
  if (!res.ok) { let m = 'Не удалось получить ответ ИИ'; try { m = (await res.json()).error || m; } catch { /* */ } const e = new Error(m); e.status = res.status; throw e; }
  const reader = res.body.getReader(), dec = new TextDecoder();
  let buf = '', full = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!line) continue;
      const m = JSON.parse(line);
      if (m.error) throw new Error(m.error);
      if (m.d) { full += m.d; onDelta(full); }
    }
  }
  return full;
}

let aiDownUntil = 0;
export async function render({ root }) {
  const ai = state.config.ai;
  let log = [];
  try { log = JSON.parse(sessionStorage.getItem(`${KEY}_${state.me.id}`) || '[]'); } catch { /* */ }
  if (!log.length) log = [{ who: 'bot', text: ai
    ? 'Здравствуйте! Я ИИ-помощник ARLAN. Помогу разобраться в приложении, подготовиться к тестам и нормативам, составить план тренировок, объясню этику, антикоррупционные правила и основы права. О чём поговорим?'
    : 'Здравствуйте! Я помощник ARLAN. Могу показать ваш прогресс, подсказать, как сдать норматив, добавить награду или настроить приватность. Что вас интересует?', links: [] }];
  const save = () => sessionStorage.setItem(`${KEY}_${state.me.id}`, JSON.stringify(log.slice(-40)));

  root.innerHTML = `<div class="page">${pageHeader({ title: 'Помощник', sub: ai ? 'На базе ИИ' : 'Ответы на вопросы по приложению', right: `<button class="iconbtn" data-act="clear" aria-label="Очистить диалог">${icon('rotate-ccw', 18)}</button>` })}
    <div class="chat assistant-chat" id="chat" aria-live="polite"></div>
    <div class="sugg mb12" id="sugg">${(ai ? SUGG_AI : SUGG).map(s => `<button data-act="ask" data-q="${esc(s)}">${esc(s)}</button>`).join('')}</div>
    ${ai ? `<p class="tiny dim center mb8">${icon('sparkles', 12)} ИИ может ошибаться. Не вводите ИИН, пароли и номера документов.</p>` : ''}
    <form class="composer" id="cf" autocomplete="off"><div class="inp">${icon(ai ? 'sparkles' : 'bot', 18)}<input name="q" placeholder="Задайте вопрос…" maxlength="800" aria-label="Ваш вопрос"></div><button class="btn primary icon" type="submit" aria-label="Отправить">${icon('send', 18)}</button></form></div>`;
  const chat = root.querySelector('#chat'), form = root.querySelector('#cf');
  const bubbleHTML = (m) => (m.who === 'me'
    ? `<div class="bubble me">${esc(m.text)}</div>`
    : `<div class="bubble they ai-md">${mdLite(m.text)}${m.links?.length ? `<div class="row wrap mt8">${m.links.map(l => `<a class="btn sm" href="${esc(l.href)}">${esc(l.label)} ${icon('arrow-right', 14)}</a>`).join('')}</div>` : ''}</div>`);
  const draw = () => { chat.innerHTML = log.map(bubbleHTML).join(''); window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' }); };
  let busy = false;

  const askRules = async (q) => {
    const r = await post('/api/assistant', { q });
    log.push({ who: 'bot', text: r.text, links: r.links });
  };
  const ask = async (q) => {
    q = q.trim(); if (!q || busy) return;
    busy = true; form.q.disabled = true;
    const history = log.slice(-12).map(m => ({ role: m.who === 'me' ? 'user' : 'assistant', content: m.text }));
    log.push({ who: 'me', text: q }); draw();
    try {
      if (ai && Date.now() > aiDownUntil) {
        chat.insertAdjacentHTML('beforeend', '<div class="bubble they ai-md" id="live"><span class="typing"><i></i><i></i><i></i></span></div>');
        const live = chat.querySelector('#live');
        try {
          const full = await askAi(q, history, (t) => { live.innerHTML = mdLite(t) + '<span class="caret"></span>'; window.scrollTo({ top: document.body.scrollHeight }); });
          log.push({ who: 'bot', text: full || 'Не удалось получить ответ. Попробуйте переформулировать вопрос.' });
        } catch (e) {
          // ИИ недоступен (лимит, ключ, сеть): отвечаем встроенным помощником и не дёргаем ИИ ещё несколько минут
          if ([429, 401, 403].includes(e.status)) aiDownUntil = Date.now() + 5 * 60 * 1000;
          toast(e.message, 'err'); chat.querySelector('#live')?.remove(); await askRules(q);
        }
      } else await askRules(q);
    } catch (e) { log.push({ who: 'bot', text: `Не удалось получить ответ: ${e.message}`, links: [] }); }
    busy = false; form.q.disabled = false; form.q.focus();
    save(); draw();
  };
  draw();
  form.addEventListener('submit', (e) => { e.preventDefault(); const q = form.q.value; form.q.value = ''; ask(q); });
  actions(root, {
    ask: (b) => ask(b.dataset.q),
    clear: () => { log = []; sessionStorage.removeItem(`${KEY}_${state.me.id}`); render({ root }); toast('Диалог очищен', 'ok'); },
  });
}

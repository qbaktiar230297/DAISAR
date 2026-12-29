import { post } from '../api.js';
import { state } from '../state.js';
import { icon, esc, pageHeader, actions, toast, glyph } from '../ui.js';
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
  const cacheKey = `${KEY}_${state.me.id}`;
  let log = [];
  try { log = JSON.parse(sessionStorage.getItem(cacheKey) || '[]'); } catch { /* */ }
  const save = () => sessionStorage.setItem(cacheKey, JSON.stringify(log.slice(-40)));

  root.innerHTML = `<div class="page workspace-secondary assistant-page">${pageHeader({ title: 'Помощник', sub: ai ? 'Вопросы о подготовке, нормативах и кабинете DAISAR' : 'Подсказки по подготовке и работе в DAISAR', right: `<button type="button" class="btn sm" data-act="clear">Очистить диалог</button>` })}
    <div class="assistant-layout">
      <section class="work-frame assistant-conversation" aria-label="Диалог с помощником">
        <div class="chat assistant-chat" id="chat" role="log" aria-label="История диалога" aria-live="polite" tabindex="0"></div>
        <form class="assistant-composer" id="cf" autocomplete="off"><label for="aq" class="small">Ваш вопрос</label><div class="assistant-compose-row"><div class="inp"><input id="aq" name="q" placeholder="Например, как сдать норматив" maxlength="800"></div><button class="btn primary" type="submit">Отправить</button></div>
          ${ai ? '<p class="tiny muted">ИИ может ошибаться. Не вводите ИИН, пароли и номера документов.</p>' : ''}</form>
      </section>
      <section class="as-card assistant-suggestions"><h2>Частые вопросы</h2>
        <div class="sugg" id="sugg">${(ai ? SUGG_AI : SUGG).map(s => `<button type="button" data-act="ask" data-q="${esc(s)}">${esc(s)}${icon('arrow-right', 16)}</button>`).join('')}</div>
      </section></div></div>`;
  const chat = root.querySelector('#chat'), form = root.querySelector('#cf');
  const nearEnd = () => chat.scrollHeight - chat.scrollTop - chat.clientHeight < 48;
  const scrollChat = () => { chat.scrollTop = chat.scrollHeight; };
  const bubbleHTML = (m) => (m.who === 'me'
    ? `<div class="bubble me">${esc(m.text)}</div>`
    : `<div class="bubble they ai-md">${mdLite(m.text)}${m.links?.length ? `<div class="row wrap mt8">${m.links.map(l => `<a class="btn sm" href="${esc(l.href)}">${esc(l.label)} ${icon('arrow-right', 14)}</a>`).join('')}</div>` : ''}</div>`);
  const draw = (follow = false) => {
    chat.innerHTML = log.length ? log.map(bubbleHTML).join('') : `<div class="assistant-empty">${glyph('chat', 'empty-art', 34)}<p>Выберите вопрос из списка или напишите свой</p></div>`;
    if (follow) scrollChat();
  };
  let busy = false;

  const askRules = async (q) => {
    const r = await post('/api/assistant', { q });
    log.push({ who: 'bot', text: r.text, links: r.links });
  };
  const ask = async (q) => {
    q = q.trim(); if (!q || busy) return;
    busy = true; form.q.readOnly = true;
    const history = log.slice(-12).map(m => ({ role: m.who === 'me' ? 'user' : 'assistant', content: m.text }));
    log.push({ who: 'me', text: q }); draw(true);
    try {
      if (ai && Date.now() > aiDownUntil) {
        chat.insertAdjacentHTML('beforeend', '<div class="bubble they ai-md" id="live"><span class="muted">Готовлю ответ…</span></div>');
        scrollChat();
        const live = chat.querySelector('#live');
        try {
          const full = await askAi(q, history, (t) => {
            const follow = nearEnd();
            live.innerHTML = mdLite(t);
            if (follow) scrollChat();
          });
          log.push({ who: 'bot', text: full || 'Не удалось получить ответ. Попробуйте переформулировать вопрос.' });
        } catch (e) {
          // ИИ недоступен (лимит, ключ, сеть): отвечаем встроенным помощником и не дёргаем ИИ ещё несколько минут
          if ([429, 401, 403].includes(e.status)) aiDownUntil = Date.now() + 5 * 60 * 1000;
          toast(e.message, 'err'); chat.querySelector('#live')?.remove(); await askRules(q);
        }
      } else await askRules(q);
    } catch (e) { log.push({ who: 'bot', text: `Не удалось получить ответ: ${e.message}`, links: [] }); }
    const follow = nearEnd();
    busy = false; form.q.readOnly = false;
    save(); draw(follow);
  };
  draw();
  form.addEventListener('submit', (e) => { e.preventDefault(); const q = form.q.value; form.q.value = ''; ask(q); });
  actions(root, {
    ask: (b) => ask(b.dataset.q),
    clear: () => {
      if (busy) return;
      log = [];
      sessionStorage.removeItem(cacheKey);
      draw();
      toast('Диалог очищен', 'ok');
    },
  });
}
